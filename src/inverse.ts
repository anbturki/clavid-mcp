import { deepEqual, type PatchOp } from "clavid-engine/timeline";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const escaped = (key: string | number) => String(key).replace(/~/g, "~0").replace(/\//g, "~1");

const keyChange = (path: string, now: unknown, before: unknown): PatchOp[] => {
  if (before === undefined) return [{ op: "remove", path }];
  if (now === undefined) return [{ op: "add", path, value: before }];
  return inverseOf(now, before, path);
};

/** The smallest settings to put back so `now` becomes `before`; a list whose length changed is put back whole. */
export const inverseOf = (now: unknown, before: unknown, path = ""): PatchOp[] => {
  if (deepEqual(now, before)) return [];
  if (Array.isArray(now) && Array.isArray(before) && now.length === before.length)
    return now.flatMap((item, i) => inverseOf(item, before[i], `${path}/${i}`));
  if (isRecord(now) && isRecord(before)) {
    const keys = new Set([...Object.keys(now), ...Object.keys(before)]);
    return [...keys]
      .filter((key) => now[key] !== undefined || before[key] !== undefined)
      .flatMap((key) => keyChange(`${path}/${escaped(key)}`, now[key], before[key]));
  }
  return [{ op: "replace", path, value: before }];
};
