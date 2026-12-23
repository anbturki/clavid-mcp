import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import {
  type MediaTools,
  SAMPLE_MEDIA,
  sampleNameOf,
  type Timeline,
  TimelineError,
} from "clavid-engine";
import type { Folder } from "./folder";

const PROBED = new Set([
  ".mp4",
  ".mov",
  ".webm",
  ".mkv",
  ".mp3",
  ".wav",
  ".m4a",
  ".aac",
  ".ogg",
  ".flac",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
]);
const LISTED = new Set([...PROBED, ".svg", ".srt", ".vtt"]);
const PROBES_AT_ONCE = 4;

const extensionOf = (file: string) => path.extname(file).toLowerCase();

const REMOTE = /^https?:\/\//;

/** The real path of a file in the media folder; undefined when it is missing or leads outside. */
export const mediaFile = (folder: Folder, src: string) => {
  const file = path.resolve(folder.media, src);
  if (!existsSync(file) || !statSync(file).isFile()) return undefined;
  const real = realpathSync(file);
  return real.startsWith(realpathSync(folder.media) + path.sep) ? real : undefined;
};

const isInMedia = (folder: Folder, src: string) => mediaFile(folder, src) !== undefined;

/** Refuses a video whose files are missing, outside the media folder or on the web when that is off. */
export const assertMedia = (folder: Folder, timeline: Timeline, allowRemote: boolean) => {
  const problems = Object.entries(timeline.assets).flatMap(([id, { src }]) => {
    const field = `assets.${id}.src`;
    if (sampleNameOf(src) !== undefined) return [];
    if (REMOTE.test(src))
      return allowRemote
        ? []
        : [{ path: field, message: "web addresses are off: put the file in the media folder" }];
    if (isInMedia(folder, src)) return [];
    return [{ path: field, message: `"${src}" is not in the media folder` }];
  });
  if (problems.length > 0) throw new TimelineError(problems);
};

/** Files a video can use by name, with length and size where they have one. */
export const listMedia = async (folder: Folder, tools: Pick<MediaTools, "probe">) => {
  const files = readdirSync(folder.media, { recursive: true, encoding: "utf8" })
    .filter((file) => LISTED.has(extensionOf(file)) && isInMedia(folder, file))
    .sort();
  const describe = async (file: string) => {
    const src = file.split(path.sep).join("/");
    if (!PROBED.has(extensionOf(file))) return { src };
    try {
      const info = await tools.probe(path.join(folder.media, file));
      return {
        src,
        seconds: info.duration || undefined,
        width: info.width,
        height: info.height,
        hasSound: info.hasAudio,
      };
    } catch {
      return { src, problem: "this file could not be read" };
    }
  };
  const media: Awaited<ReturnType<typeof describe>>[] = [];
  for (let i = 0; i < files.length; i += PROBES_AT_ONCE)
    media.push(...(await Promise.all(files.slice(i, i + PROBES_AT_ONCE).map(describe))));
  return { folder: folder.media, media, samples: SAMPLE_MEDIA.map((name) => `sample:${name}`) };
};
