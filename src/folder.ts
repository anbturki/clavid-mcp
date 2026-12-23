import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

/** Names a person or an agent gives a video; they become file names, so nothing in one can change folder. */
export const nameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/, "use letters, digits, dash and underscore only");

export type Folder = { timelines: string; media: string; renders: string; history: string };

export const openFolder = (root: string): Folder => {
  const base = path.resolve(root);
  const folder: Folder = {
    timelines: path.join(base, "timelines"),
    media: path.join(base, "media"),
    renders: path.join(base, "renders"),
    history: path.join(base, ".clavid", "history"),
  };
  for (const dir of Object.values(folder)) mkdirSync(dir, { recursive: true });
  return folder;
};

export const readJson = (file: string): unknown => {
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${path.basename(file)} is not valid JSON`, { cause: error });
  }
};

/** Written beside the file and renamed over it, so a crash never leaves half a document. */
export const writeJson = (file: string, value: unknown) => {
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(draft, file);
};
