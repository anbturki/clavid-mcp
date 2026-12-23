#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createEngine, createFfmpegMedia } from "clavid-engine";
import { openFolder } from "./folder";
import { createRenders } from "./renders";
import { createServer } from "./server";
import { createTimelines } from "./timelines";

const USAGE = `Usage: clavid-mcp <folder> [--allow-remote-media]

Serves the videos in <folder> to your AI agent over MCP (stdio).
Videos are saved in timelines/, exports go to renders/, and your own files belong in media/.

--allow-remote-media lets a video use pictures, clips and sound from web addresses.
CLAVID_FFMPEG, CLAVID_FFPROBE and CLAVID_CHROMIUM override the binaries used.`;
const USAGE_EXIT_CODE = 2;

const printError = (line: string) => process.stderr.write(`${line}\n`);

const readArguments = () =>
  parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      "allow-remote-media": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

const serve = (root: string, allowRemoteMedia: boolean) => {
  const folder = openFolder(root);
  const { CLAVID_FFMPEG: ffmpeg, CLAVID_FFPROBE: ffprobe, CLAVID_CHROMIUM: chromium } = process.env;
  const engine = createEngine({ ffmpeg, ffprobe, chromium }, { lockNetwork: !allowRemoteMedia });
  const media = createFfmpegMedia({ ffmpeg, ffprobe });
  const renders = createRenders(engine, folder);
  const timelines = createTimelines(folder);
  const parts = { folder, timelines, renders, engine, media, allowRemoteMedia };
  const handle = serveStdio(() => createServer(parts), {
    onerror: (error) => printError(error.message),
  });

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await renders.close();
    await engine.close();
    await handle.close();
    process.exit(0);
  };
  process.stdin.once("end", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
};

const main = () => {
  const { values, positionals } = readArguments();
  const [root] = positionals;
  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  if (!root) {
    printError(USAGE);
    process.exitCode = USAGE_EXIT_CODE;
    return;
  }
  serve(root, values["allow-remote-media"]);
};

try {
  main();
} catch (error) {
  printError(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
