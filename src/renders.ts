import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  EXPORT_FILE,
  type ExportSettings,
  RenderCancelled,
  type RenderService,
  type Timeline,
} from "clavid-engine";
import type { Folder } from "./folder";

export const RENDER_STATUSES = ["queued", "running", "done", "failed", "cancelled"] as const;
export type RenderStatus = (typeof RENDER_STATUSES)[number];
const [QUEUED, RUNNING, DONE, FAILED, CANCELLED] = RENDER_STATUSES;

export type Render = {
  id: string;
  name: string;
  status: RenderStatus;
  done: number;
  total: number;
  file?: string;
  error?: string;
};
export type RenderRequest = { name: string; timeline: Timeline; settings: ExportSettings };

const ID_LENGTH = 8;

/** Exports one after another: each already uses several browser pages at once. */
export const createRenders = (engine: Pick<RenderService, "render">, folder: Folder) => {
  const renders = new Map<string, Render>();
  const stops = new Map<string, AbortController>();
  let last = Promise.resolve();

  const run = async (render: Render, request: RenderRequest, signal: AbortSignal) => {
    if (signal.aborted) return;
    render.status = RUNNING;
    const { extension } = EXPORT_FILE[request.settings.format];
    const out = path.join(folder.renders, `${render.name}-${render.id}${extension}`);
    try {
      await engine.render(request.timeline, {
        assetRoot: folder.media,
        out,
        settings: request.settings,
        signal,
        onProgress: (done, total) => Object.assign(render, { done, total }),
      });
      render.status = DONE;
      render.file = out;
    } catch (error) {
      const stopped = signal.aborted || error instanceof RenderCancelled;
      render.status = stopped ? CANCELLED : FAILED;
      if (!stopped) render.error = error instanceof Error ? error.message : String(error);
    } finally {
      stops.delete(render.id);
    }
  };

  const find = (id: string): Render => {
    const render = renders.get(id);
    if (!render) throw new Error(`no render "${id}" since this server started`);
    return render;
  };

  return {
    start: (request: RenderRequest): Render => {
      const render: Render = {
        id: randomUUID().slice(0, ID_LENGTH),
        name: request.name,
        status: QUEUED,
        done: 0,
        total: 0,
      };
      const stop = new AbortController();
      renders.set(render.id, render);
      stops.set(render.id, stop);
      last = last.then(() => run(render, request, stop.signal));
      return { ...render };
    },
    get: (id: string): Render => ({ ...find(id) }),
    cancel: (id: string): Render => {
      const render = find(id);
      stops.get(id)?.abort();
      if (render.status === QUEUED) render.status = CANCELLED;
      return { ...render };
    },
    close: async () => {
      for (const stop of stops.values()) stop.abort();
      await last;
    },
  };
};
export type Renders = ReturnType<typeof createRenders>;
