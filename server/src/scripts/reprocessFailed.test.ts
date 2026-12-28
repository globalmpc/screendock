import "../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { runReprocessFailed, type FailedVideo } from "./reprocessFailed.js";

const FAILED: FailedVideo[] = [
  { id: "v1", userId: "u1", originalKey: "videos/u1/v1/original.webm" },
  { id: "v2", userId: "u2", originalKey: null },
];

function setup(queueResult: string | null = "job") {
  const queued: string[] = [];
  const lines: string[] = [];
  const deps = {
    findFailed: async () => FAILED,
    queue: async (video: FailedVideo) => {
      queued.push(video.id);
      return queueResult;
    },
  };
  return { queued, lines, deps, log: (l: string) => lines.push(l) };
}

test("reprocess: without --yes lists and queues nothing", async () => {
  const s = setup();
  assert.equal(await runReprocessFailed([], s.deps, s.log), 0);
  assert.deepEqual(s.queued, []);
  assert.match(s.lines.join("\n"), /FAILED videos: 2 \(1 with a source file\)/);
  assert.match(s.lines.join("\n"), /Nothing changed/);
});

test("reprocess: --yes queues each video that has a source file", async () => {
  const s = setup();
  assert.equal(await runReprocessFailed(["--yes"], s.deps, s.log), 0);
  assert.deepEqual(s.queued, ["v1"]);
  assert.match(s.lines.join("\n"), /Queued 1 of 1/);
});

test("reprocess: a job the queue refuses is reported (exit 2)", async () => {
  const s = setup(null);
  assert.equal(await runReprocessFailed(["--yes"], s.deps, s.log), 2);
});

test("reprocess: bad arguments → usage, exit 2", async () => {
  const s = setup();
  assert.equal(await runReprocessFailed(["--force"], s.deps, s.log), 2);
  assert.equal(await runReprocessFailed(["--yes", "x"], s.deps, s.log), 2);
  assert.deepEqual(s.queued, []);
});
