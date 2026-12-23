import { Database } from "bun:sqlite";

const WAIT_MS = 2_000;
const BUSY = "SQLITE_BUSY";

const isBusy = (error: unknown) =>
  error instanceof Error && "code" in error && String(error.code).startsWith(BUSY);

const lockOn = (file: string) => {
  const lock = new Database(file, { create: true });
  try {
    lock.run(`PRAGMA busy_timeout = ${WAIT_MS}`);
    lock.run("BEGIN IMMEDIATE");
    return lock;
  } catch (error) {
    lock.close();
    if (isBusy(error)) throw new Error("another program is still changing this video");
    throw error;
  }
};

/**
 * Runs `change` while no other program using this folder can: an editor and an agent may work on one video together.
 * The lock is an empty SQLite database, because the system frees it by itself when a program crashes.
 */
export const exclusively = <T>(file: string, change: () => T): T => {
  const lock = lockOn(file);
  try {
    return change();
  } finally {
    lock.close();
  }
};
