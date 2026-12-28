import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MIGRATION_OUTCOMES,
  cacheOwnerTokens,
  groupDriveFiles,
  isDriveNotFound,
  migrationExitCode,
  needsAttention,
  type MigrationOutcome,
  type OwnerTokens,
} from "./migrationReport.js";

function counts(overrides: Partial<Record<MigrationOutcome, number>> = {}) {
  const base = Object.fromEntries(MIGRATION_OUTCOMES.map((o) => [o, 0])) as Record<
    MigrationOutcome,
    number
  >;
  return { ...base, ...overrides };
}

test("exit code: 0 when everything is done, planned or already ok", () => {
  assert.equal(migrationExitCode(counts()), 0);
  assert.equal(migrationExitCode(counts({ changed: 3, planned: 2, "already-ok": 5 })), 0);
});

test("exit code: 2 when any file was skipped or errored (404 included)", () => {
  assert.equal(migrationExitCode(counts({ changed: 3, "skipped-no-owner-token": 1 })), 2);
  assert.equal(migrationExitCode(counts({ "error-not-found": 1 })), 2);
  assert.equal(migrationExitCode(counts({ error: 1 })), 2);
});

test("a Drive 404 is an error needing attention, not a quiet skip", () => {
  assert.equal(needsAttention("error-not-found"), true);
  assert.equal(needsAttention("skipped-no-owner-token"), true);
  assert.equal(needsAttention("already-ok"), false);
  assert.equal(isDriveNotFound({ code: 404 }), true);
  assert.equal(isDriveNotFound({ status: "404" }), true);
  assert.equal(isDriveNotFound({ response: { status: 404 } }), true);
  assert.equal(isDriveNotFound({ code: 403 }), false);
  assert.equal(isDriveNotFound(null), false);
});

test("exit code: 2 for an invalid owner token, an ambiguous owner, or grants needing attention", () => {
  assert.equal(migrationExitCode(counts({ "skipped-owner-token-invalid": 1 })), 2);
  assert.equal(migrationExitCode(counts({ "error-ambiguous-owner": 1 })), 2);
  assert.equal(migrationExitCode(counts({ changed: 2 }), 1), 2);
  assert.equal(migrationExitCode(counts({ changed: 2 }), 0), 0);
  assert.equal(needsAttention("skipped-owner-token-invalid"), true);
  assert.equal(needsAttention("error-ambiguous-owner"), true);
});

function video(id: string, userId: string, keys: Partial<Record<string, unknown>>) {
  return {
    id,
    userId,
    originalKey: null,
    processedKey: null,
    thumbnailKey: null,
    previewSprite: null,
    ...keys,
  };
}

test("groupDriveFiles: one entry per file; a file shared by two owners is ambiguous, never assigned", () => {
  const { files, ambiguous } = groupDriveFiles([
    video("v1", "alice", {
      originalKey: "gdrive:A",
      processedKey: "gdrive:A",
      thumbnailKey: "gdrive:T1",
      previewSprite: { key: "gdrive:S1" },
    }),
    video("v2", "alice", { originalKey: "gdrive:A" }),
    video("v3", "bob", { originalKey: "gdrive:SHARED", thumbnailKey: "thumbnails/x.jpg" }),
    video("v4", "carol", { originalKey: "gdrive:SHARED", previewSprite: "gdrive:not-an-object" }),
    video("v5", "dave", { originalKey: "videos/dave/v5.webm", previewSprite: { key: 5 } }),
  ]);
  assert.deepEqual(files, [
    { fileId: "A", ownerId: "alice", videoId: "v1" },
    { fileId: "T1", ownerId: "alice", videoId: "v1" },
    { fileId: "S1", ownerId: "alice", videoId: "v1" },
  ]);
  assert.deepEqual(ambiguous, [
    { fileId: "SHARED", ownerIds: ["bob", "carol"], videoIds: ["v3", "v4"] },
  ]);
});

test("cacheOwnerTokens: a failed refresh is cached per owner, not retried per file", async () => {
  const loads: string[] = [];
  const tokens = cacheOwnerTokens(async (ownerId): Promise<OwnerTokens> => {
    loads.push(ownerId);
    return ownerId === "revoked"
      ? { kind: "token-invalid", detail: "invalid_grant" }
      : { kind: "ok", accessToken: `tok-${ownerId}`, refreshToken: null };
  });
  for (let i = 0; i < 3; i += 1) {
    assert.deepEqual(await tokens("revoked"), { kind: "token-invalid", detail: "invalid_grant" });
  }
  assert.equal((await tokens("alice")).kind, "ok");
  assert.equal((await tokens("alice")).kind, "ok");
  assert.deepEqual(loads, ["revoked", "alice"]);
});
