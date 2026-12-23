import { existsSync, readdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  applyOps,
  EDIT_ERROR,
  EditError,
  type OpCall,
  type Timeline,
  TimelineError,
  timelineSchema,
  validateTimeline,
} from "clavid-engine";
import { z } from "zod";
import { type Folder, nameSchema, readJson, writeJson } from "./folder";

const HISTORY_STEPS = 50;
const EXTENSION = ".json";
const EDITED_BY_HAND = "Changed outside this server";

const stepSchema = z.object({ label: z.string(), at: z.string(), before: timelineSchema });
type Step = z.infer<typeof stepSchema>;
const historySchema = z.object({
  revision: z.number().int(),
  current: timelineSchema,
  undo: z.array(stepSchema),
  redo: z.array(stepSchema),
});
type History = z.infer<typeof historySchema>;

const savedOf = ({ current, revision }: History): Saved => ({ timeline: current, revision });

export type Saved = { timeline: Timeline; revision: number };

const validated = (input: unknown): Timeline => {
  const checked = validateTimeline(input);
  if (!checked.ok) throw new TimelineError(checked.errors);
  return checked.timeline;
};

const step = (label: string, before: Timeline): Step => ({
  label,
  at: new Date().toISOString(),
  before,
});

/** Saved videos: one readable JSON file each, with an undo history kept apart from it. */
export const createTimelines = (folder: Folder) => {
  const fileOf = (name: string) =>
    path.join(folder.timelines, `${nameSchema.parse(name)}${EXTENSION}`);
  const historyOf = (name: string) =>
    path.join(folder.history, `${nameSchema.parse(name)}${EXTENSION}`);

  const keep = (name: string, history: History): History => {
    writeJson(historyOf(name), history);
    return history;
  };

  /** The video first: if a crash follows, the next read files the difference as a step instead of losing it. */
  const store = (name: string, history: History): History => {
    writeJson(fileOf(name), history.current);
    writeJson(historyOf(name), history);
    return history;
  };

  const storedHistory = (name: string): History | undefined => {
    const file = historyOf(name);
    if (!existsSync(file)) return undefined;
    try {
      return historySchema.parse(readJson(file));
    } catch {
      renameSync(file, `${file}.${Date.now()}.unreadable`);
      return undefined;
    }
  };

  /** The video as it is on disk; a change made outside this server becomes a step with its own revision. */
  const load = (name: string): History | undefined => {
    const document = readJson(fileOf(name));
    if (document === undefined) return undefined;
    const current = validated(document);
    const history = storedHistory(name);
    if (!history) return keep(name, { revision: 1, current, undo: [], redo: [] });
    if (isDeepStrictEqual(history.current, current)) return history;
    return keep(name, {
      revision: history.revision + 1,
      current,
      undo: [...history.undo, step(EDITED_BY_HAND, history.current)].slice(-HISTORY_STEPS),
      redo: [],
    });
  };

  const existing = (name: string): History => {
    const history = load(name);
    if (!history) throw new EditError(EDIT_ERROR.not_found, `no saved video "${name}"`);
    return history;
  };

  const assertRevision = (history: History, expected: number | undefined) => {
    if (expected === undefined || expected === history.revision) return;
    throw new EditError(
      EDIT_ERROR.stale_revision,
      `the video is at revision ${history.revision}, not ${expected}: read it again and plan against the new state`,
    );
  };

  const change = (name: string, history: History, next: Timeline, label: string) =>
    savedOf(
      store(name, {
        revision: history.revision + 1,
        current: next,
        undo: [...history.undo, step(label, history.current)].slice(-HISTORY_STEPS),
        redo: [],
      }),
    );

  const travel = (name: string, from: "undo" | "redo", expected: number | undefined) => {
    const history = existing(name);
    assertRevision(history, expected);
    const last = history[from].at(-1);
    if (!last) throw new EditError(EDIT_ERROR.nothing_to_undo, `nothing to ${from} in "${name}"`);
    const to = from === "undo" ? "redo" : "undo";
    const saved = store(name, {
      ...history,
      revision: history.revision + 1,
      current: last.before,
      [from]: history[from].slice(0, -1),
      [to]: [...history[to], step(last.label, history.current)],
    });
    return { ...savedOf(saved), label: last.label };
  };

  return {
    list: () =>
      readdirSync(folder.timelines)
        .filter((file) => file.endsWith(EXTENSION))
        .filter((file) => nameSchema.safeParse(path.basename(file, EXTENSION)).success)
        .filter((file) => existsSync(path.join(folder.timelines, file)))
        .map((file) => ({
          name: path.basename(file, EXTENSION),
          changedAt: statSync(path.join(folder.timelines, file)).mtime.toISOString(),
        }))
        .sort((a, b) => b.changedAt.localeCompare(a.changedAt)),
    read: (name: string): Saved => savedOf(existing(name)),
    save: (name: string, input: unknown, expected?: number): Saved => {
      const next = validated(input);
      const history = load(name) ?? storedHistory(name);
      if (!history) return savedOf(store(name, { revision: 1, current: next, undo: [], redo: [] }));
      assertRevision(history, expected);
      return change(name, history, next, "Replaced the whole video");
    },
    edit: (name: string, ops: readonly OpCall[], label?: string, expected?: number) => {
      const history = existing(name);
      assertRevision(history, expected);
      const edited = applyOps(history.current, ops);
      const next = validated(edited.timeline);
      const saved = change(name, history, next, label ?? ops.map(({ op }) => op).join(", "));
      return { ...saved, warnings: edited.warnings };
    },
    undo: (name: string, expected?: number) => travel(name, "undo", expected),
    redo: (name: string, expected?: number) => travel(name, "redo", expected),
    history: (name: string) => {
      const { revision, undo } = existing(name);
      return { revision, steps: undo.map(({ label, at }) => ({ label, at })).reverse() };
    },
  };
};
export type Timelines = ReturnType<typeof createTimelines>;
