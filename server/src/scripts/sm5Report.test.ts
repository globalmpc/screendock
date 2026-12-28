import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatReport,
  parseSince,
  sm5ExitCode,
  sm5Where,
  summarizeGroups,
  workspaceWhere,
} from "./sm5Report.js";

test("parseSince: none → null, valid date → UTC midnight, bad → throws", () => {
  assert.equal(parseSince([]), null);
  assert.equal(
    parseSince(["--since=2026-10-01"])!.toISOString(),
    "2026-10-01T00:00:00.000Z"
  );
  for (const bad of ["--since=", "--since=2026-13-01", "--since=2026-02-30", "--since=yesterday"]) {
    assert.throws(() => parseSince([bad]), /Invalid --since/);
  }
});

test("parseSince: unknown args and a space-separated --since are errors", () => {
  for (const bad of [
    ["--since", "2026-10-01"],
    ["--since=2026-10-01", "--verbose"],
    ["2026-10-01"],
    ["--sinc=2026-10-01"],
  ]) {
    assert.throws(() => parseSince(bad), /Unknown argument/);
  }
});

test("sm5Where: ALLOWED, WORKSPACE, not COMPANY, since optional", () => {
  assert.deepEqual(sm5Where(null), {
    outcome: "ALLOWED",
    visibility: "WORKSPACE",
    viewerKind: { not: "COMPANY" },
  });
  const since = new Date("2026-10-01T00:00:00Z");
  assert.deepEqual(sm5Where(since).createdAt, { gte: since });
  assert.deepEqual(workspaceWhere(since), {
    visibility: "WORKSPACE",
    createdAt: { gte: since },
  });
});

test("summarizeGroups splits allowed from denied by path and kind", () => {
  const { allowed, denied } = summarizeGroups([
    { path: "SHARE", viewerKind: "COMPANY", outcome: "ALLOWED", count: 5 },
    { path: "SHARE", viewerKind: "NON_COMPANY", outcome: "SIGN_IN_REQUIRED", count: 2 },
    { path: "HLS", viewerKind: "ANONYMOUS", outcome: "SIGN_IN_REQUIRED", count: 1 },
    { path: "HLS", viewerKind: "ANONYMOUS", outcome: "VIDEO_FORBIDDEN", count: 3 },
  ]);
  assert.equal(allowed.SHARE.COMPANY, 5);
  assert.equal(denied.SHARE.NON_COMPANY, 2);
  assert.equal(denied.HLS.ANONYMOUS, 4);
  assert.equal(allowed.OWNER.COMPANY, 0);
});

test("sm5ExitCode: 1 when any SM-5 row, else 0", () => {
  assert.equal(sm5ExitCode(0), 0);
  assert.equal(sm5ExitCode(1), 1);
});

test("formatReport prints the SM-5 count first", () => {
  const out = formatReport(3, [], new Date("2026-10-01T00:00:00Z"));
  assert.match(out, /^Since: 2026-10-01\nSM-5 .*: 3\n/);
  assert.match(formatReport(0, [], null), /Since: all time\nSM-5 .*: 0/);
});
