import { McpServer } from "@modelcontextprotocol/server";
import {
  CLIP_KIND,
  EDIT_OP_NAMES,
  EditError,
  exportSettingsSchema,
  type MediaTools,
  type RenderService,
  STYLE_OP_NAMES,
  TEMPLATE_OP_NAMES,
  type Timeline,
  TimelineError,
  typedOpCallSchema,
  validateTimeline,
} from "clavid-engine";
import { z } from "zod";
import { version } from "../package.json";
import { type Folder, nameSchema } from "./folder";
import { fullGuide, INSTRUCTIONS } from "./guide";
import { assertMedia, listMedia } from "./media";
import type { Renders } from "./renders";
import type { Timelines } from "./timelines";

const SERVER_NAME = "clavid";
const MAX_EDITS = 200;
const DEFAULT_PICTURE_WIDTH = 960;
const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const CHANGES = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

/** Templates and saved styles need a library, which this server does not have. */
const NEEDS_LIBRARY: readonly string[] = [...TEMPLATE_OP_NAMES, ...STYLE_OP_NAMES];
const [firstEdit, ...otherEdits] = typedOpCallSchema.options.filter(
  (option) => !NEEDS_LIBRARY.includes(option.shape.op.value),
);
const editSchema = z.discriminatedUnion("op", [firstEdit, ...otherEdits]);
const AVAILABLE_EDITS = EDIT_OP_NAMES.filter((op) => !NEEDS_LIBRARY.includes(op));

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type Result = { isError?: boolean; content: Content[] };

const json = (value: unknown): Result => ({
  content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
});

const describeError = (error: unknown) => {
  if (error instanceof EditError)
    return {
      error: error.code,
      message: error.message,
      editIndex: error.opIndex,
      problems: error.problems,
    };
  if (error instanceof TimelineError) return { error: "invalid_video", problems: error.problems };
  return { error: "failed", message: error instanceof Error ? error.message : String(error) };
};

const answer = async (run: () => unknown): Promise<Result> => {
  try {
    return json(await run());
  } catch (error) {
    return { ...json(describeError(error)), isError: true };
  }
};

const summaryOf = (timeline: Timeline, revision: number) => ({
  revision,
  width: timeline.width,
  height: timeline.height,
  fps: timeline.fps,
  durationInFrames: timeline.durationInFrames,
  assets: timeline.assets,
  tracks: timeline.tracks.map((track) => ({
    id: track.id,
    hidden: track.hidden,
    locked: track.locked,
    clips: track.clips.map((clip) => ({
      id: clip.id,
      kind: clip.kind,
      label: clip.label,
      start: clip.start,
      duration: clip.duration,
      elements:
        clip.kind === CLIP_KIND.composition
          ? clip.elements.map(({ id, name }) => ({ id, name }))
          : undefined,
    })),
  })),
});

const name = nameSchema.describe("The video's name: letters, digits, dash and underscore");
const video = z.record(z.string(), z.unknown()).describe("The whole video; read video_guide first");
const expectRevision = z
  .number()
  .int()
  .optional()
  .describe("The revision you planned against; the change is refused if the video moved on");

export type ServerParts = {
  folder: Folder;
  timelines: Timelines;
  renders: Renders;
  engine: Pick<RenderService, "still">;
  media: Pick<MediaTools, "probe">;
  allowRemoteMedia: boolean;
};

export const createServer = (parts: ServerParts) => {
  const { folder, timelines, renders, engine, media } = parts;
  const readyToRender = (saved: string) => {
    const { timeline } = timelines.read(saved);
    assertMedia(folder, timeline, parts.allowRemoteMedia);
    return timeline;
  };
  const server = new McpServer(
    { name: SERVER_NAME, version },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );

  server.registerTool(
    "video_guide",
    {
      title: "How to build a video",
      description:
        "How to build a video, every element and setting there is, and an example. Read this first.",
      annotations: READ_ONLY,
    },
    async () => ({ content: [{ type: "text", text: fullGuide() }] }),
  );

  server.registerTool(
    "list_videos",
    {
      title: "List saved videos",
      description: "Saved videos, newest first.",
      annotations: READ_ONLY,
    },
    async () => answer(() => timelines.list()),
  );

  server.registerTool(
    "summarize_video",
    {
      title: "Summarize a video",
      description:
        "Its revision, size, tracks, clips and element names: what you need to plan edits.",
      inputSchema: z.object({ name }),
      annotations: READ_ONLY,
    },
    async (input) =>
      answer(() => {
        const { timeline, revision } = timelines.read(input.name);
        return summaryOf(timeline, revision);
      }),
  );

  server.registerTool(
    "read_video",
    {
      title: "Read a whole video",
      description: "Every detail of a saved video, and its revision.",
      inputSchema: z.object({ name }),
      annotations: READ_ONLY,
    },
    async (input) => answer(() => timelines.read(input.name)),
  );

  server.registerTool(
    "check_video",
    {
      title: "Check a video without saving",
      description: "Lists every mistake in a video, with the path of the field to fix.",
      inputSchema: z.object({ video }),
      annotations: READ_ONLY,
    },
    async (input) =>
      answer(() => {
        const checked = validateTimeline(input.video);
        if (!checked.ok) return checked;
        return { ok: true, warnings: checked.warnings };
      }),
  );

  server.registerTool(
    "save_video",
    {
      title: "Save a video",
      description:
        "Creates a video, or replaces one completely as a single undoable step. To change part of a video use edit_video.",
      inputSchema: z.object({ name, video, expectRevision }),
      annotations: CHANGES,
    },
    async (input) =>
      answer(() => {
        const saved = timelines.save(input.name, input.video, input.expectRevision);
        return summaryOf(saved.timeline, saved.revision);
      }),
  );

  server.registerTool(
    "edit_video",
    {
      title: "Edit a video",
      description: `Applies edits in order as one undoable step: all of them or none. Edits: ${AVAILABLE_EDITS.join(", ")}.`,
      inputSchema: z.object({
        name,
        edits: z.array(editSchema).min(1).max(MAX_EDITS),
        label: z.string().max(200).optional().describe("What this step does, in plain words"),
        expectRevision,
      }),
      annotations: CHANGES,
    },
    async (input) =>
      answer(() => {
        const saved = timelines.edit(input.name, input.edits, input.label, input.expectRevision);
        return { revision: saved.revision, warnings: saved.warnings };
      }),
  );

  server.registerTool(
    "undo",
    {
      title: "Undo the last step",
      description: "Takes back the newest change to a video, whoever made it.",
      inputSchema: z.object({ name, expectRevision }),
      annotations: CHANGES,
    },
    async (input) =>
      answer(() => {
        const { revision, label } = timelines.undo(input.name, input.expectRevision);
        return { revision, undone: label };
      }),
  );

  server.registerTool(
    "redo",
    {
      title: "Redo the last undone step",
      description: "Brings back the change that undo took away.",
      inputSchema: z.object({ name, expectRevision }),
      annotations: CHANGES,
    },
    async (input) =>
      answer(() => {
        const { revision, label } = timelines.redo(input.name, input.expectRevision);
        return { revision, redone: label };
      }),
  );

  server.registerTool(
    "list_history",
    {
      title: "A video's history",
      description: "The steps that can be undone, newest first.",
      inputSchema: z.object({ name }),
      annotations: READ_ONLY,
    },
    async (input) => answer(() => timelines.history(input.name)),
  );

  server.registerTool(
    "list_media",
    {
      title: "List media",
      description:
        "The media folder, the pictures, videos, sounds and captions in it, and the built-in samples.",
      annotations: READ_ONLY,
    },
    async () => answer(() => listMedia(folder, media)),
  );

  server.registerTool(
    "render_frame",
    {
      title: "Look at one frame",
      description: "One frame of a saved video as a picture, to check how it looks.",
      inputSchema: z.object({
        name,
        frame: z.number().int().min(0),
        width: z.number().int().min(160).max(1920).default(DEFAULT_PICTURE_WIDTH),
      }),
      annotations: READ_ONLY,
    },
    async (input): Promise<Result> => {
      try {
        const timeline = readyToRender(input.name);
        const picture = await engine.still(timeline, {
          assetRoot: folder.media,
          frame: input.frame,
          scale: input.width / timeline.width,
          format: "jpeg",
        });
        const data = Buffer.from(picture).toString("base64");
        return { content: [{ type: "image", data, mimeType: "image/jpeg" }] };
      } catch (error) {
        return { ...json(describeError(error)), isError: true };
      }
    },
  );

  server.registerTool(
    "start_render",
    {
      title: "Export a video",
      description:
        "Starts an export and returns at once; read get_render until status is done. Without settings it makes the whole video as an MP4.",
      inputSchema: z.object({ name, settings: exportSettingsSchema.optional() }),
      annotations: CHANGES,
    },
    async (input) =>
      answer(() =>
        renders.start({
          name: input.name,
          timeline: readyToRender(input.name),
          settings: input.settings ?? exportSettingsSchema.parse({}),
        }),
      ),
  );

  server.registerTool(
    "get_render",
    {
      title: "Export progress",
      description: "Status and frames done, and the finished file's path.",
      inputSchema: z.object({ id: z.string() }),
      annotations: READ_ONLY,
    },
    async (input) => answer(() => renders.get(input.id)),
  );

  server.registerTool(
    "cancel_render",
    {
      title: "Stop an export",
      description: "Stops a waiting or running export.",
      inputSchema: z.object({ id: z.string() }),
      annotations: CHANGES,
    },
    async (input) => answer(() => renders.cancel(input.id)),
  );

  return server;
};
