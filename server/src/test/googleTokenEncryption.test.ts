// DEP-7 Google tokens at rest: every matrix row through the services that
// read and write the tokens, the `tokens:encrypt` backfill, the boot check,
// and a guard that no other code writes a token column.
// Prisma delegates are in-memory; Google is mocked.
import { stubPrisma } from "./harness.js";
import { test, beforeEach, mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { google } from "googleapis";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import {
  googleTokenData,
  isEncryptedGoogleToken,
  readGoogleTokens,
} from "../lib/googleTokens.js";
import {
  disconnectDrive,
  getDriveStatus,
  saveDriveTokens,
} from "../modules/google-auth/googleAuth.service.js";
import { getDriveCredentials, resolveStreamAccess } from "../modules/drive/drive.service.js";
import { driveStore } from "../modules/desktop/desktop.service.js";
import { runEncryptGoogleTokens } from "../scripts/encryptGoogleTokens.js";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");

interface UserRow {
  id: string;
  googleAccessToken: string | null;
  googleRefreshToken: string | null;
  googleDriveFolder: string | null;
}
type Where = Record<string, unknown>;

let users: UserRow[] = [];
let writes: Array<Partial<UserRow>> = [];
let failQueries = false;

// Drive file id → owning user, for resolveStreamAccess (ids are unique per
// test: the stream token cache is per file id and lives across tests)
const FILE_OWNERS: Record<string, string> = {
  "dep7-stream-a": "ownerA",
  "dep7-stream-c": "ownerC",
  "dep7-swap-a": "ownerA",
};

function user(id: string): UserRow {
  return users.find((u) => u.id === id)!;
}

function row(id: string, access: string | null, refresh: string | null): UserRow {
  return { id, googleAccessToken: access, googleRefreshToken: refresh, googleDriveFolder: "folder-1" };
}

function matches(u: UserRow, where: Where): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === "OR") return (v as Where[]).some((w) => matches(u, w));
    const value = (u as unknown as Record<string, unknown>)[k];
    if (v !== null && typeof v === "object" && "not" in v) return value !== (v as { not: unknown }).not;
    return value === v;
  });
}

beforeEach(() => {
  users = [];
  writes = [];
  failQueries = false;
  const guard = () => {
    if (failQueries) throw new Error("connect ECONNREFUSED (contains v1:secret ya29.secret)");
  };
  stubPrisma("user", {
    findUnique: async ({ where }: { where: { id: string } }) => {
      guard();
      const u = users.find((x) => x.id === where.id);
      return u ? { ...u } : null;
    },
    findMany: async ({ where }: { where: Where }) => {
      guard();
      return users.filter((u) => matches(u, where)).map((u) => ({ ...u }));
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<UserRow> }) => {
      guard();
      writes.push(data);
      Object.assign(user(where.id), data);
      return { ...user(where.id) };
    },
    updateMany: async ({ where, data }: { where: Where; data: Partial<UserRow> }) => {
      guard();
      const rows = users.filter((u) => matches(u, where));
      for (const u of rows) {
        writes.push(data);
        Object.assign(u, data);
      }
      return { count: rows.length };
    },
  });
  stubPrisma("video", {
    findMany: async ({ where }: { where: Where }) => {
      if (!("OR" in where)) return [];
      const fileId = (where.OR as Array<{ originalKey?: string }>)[0]!.originalKey!.replace("gdrive:", "");
      return [{ userId: FILE_OWNERS[fileId]! }];
    },
  });
});

function mockGoogleRefresh(t: TestContext, credentials: Record<string, string> | null) {
  const refresh = mock.method(google.auth.OAuth2.prototype, "refreshAccessToken", async () => ({
    credentials: credentials ?? {},
  }));
  t.after(() => mock.restoreAll());
  return refresh;
}

function captureErrors(t: TestContext): string[] {
  const lines: string[] = [];
  mock.method(console, "error", (...args: unknown[]) => lines.push(args.map(String).join(" ")));
  t.after(() => mock.restoreAll());
  return lines;
}

function assertStoredEncrypted(id: string) {
  const u = user(id);
  for (const value of [u.googleAccessToken, u.googleRefreshToken]) {
    if (value !== null) assert.ok(isEncryptedGoogleToken(value), "a token column holds plain text");
  }
}

// ─── Connect, status, disconnect ────────────────────────────────────────────

test("connect Drive: both columns stored as v1:, decrypt to the originals, status connected", async () => {
  users = [row("user-1", null, null)];
  await saveDriveTokens("user-1", { access_token: "ya29.new", refresh_token: "1//new" });
  assertStoredEncrypted("user-1");
  assert.deepEqual(readGoogleTokens("user-1", user("user-1")), {
    accessToken: "ya29.new",
    refreshToken: "1//new",
  });
  assert.deepEqual(await getDriveStatus("user-1"), { connected: true, googleDriveFolder: "folder-1" });

  // Disconnect still writes null
  await disconnectDrive("user-1");
  assert.equal(user("user-1").googleAccessToken, null);
  assert.equal(user("user-1").googleRefreshToken, null);
  assert.deepEqual(await getDriveStatus("user-1"), { connected: false, googleDriveFolder: null });
});

test("connect without a refresh token stores null for it", async () => {
  users = [row("user-1", null, null)];
  await saveDriveTokens("user-1", { access_token: "ya29.new" });
  assert.ok(isEncryptedGoogleToken(user("user-1").googleAccessToken));
  assert.equal(user("user-1").googleRefreshToken, null);
});

// ─── Legacy rows ────────────────────────────────────────────────────────────

test("legacy row: Drive credentials work unchanged; a refresh write-back stores v1:", async (t) => {
  users = [row("user-1", "ya29.old", "1//old")];
  mockGoogleRefresh(t, { access_token: "ya29.fresh" });
  assert.deepEqual(await getDriveStatus("user-1"), { connected: true, googleDriveFolder: "folder-1" });
  assert.deepEqual(await getDriveCredentials("user-1"), {
    accessToken: "ya29.fresh",
    refreshToken: "1//old",
    driveFolderId: "folder-1",
  });
  assertStoredEncrypted("user-1");
  assert.deepEqual(readGoogleTokens("user-1", user("user-1")), {
    accessToken: "ya29.fresh",
    refreshToken: "1//old",
  });
});

test("legacy row, no refresh needed: read as is and left as is", async (t) => {
  users = [row("user-1", "ya29.old", "1//old")];
  mockGoogleRefresh(t, { access_token: "ya29.old" });
  assert.equal((await getDriveCredentials("user-1"))?.accessToken, "ya29.old");
  assert.equal(writes.length, 0);
});

test("legacy row: stream access and desktop Drive credentials refresh and store v1:", async (t) => {
  users = [row("ownerA", "ya29.old", "1//old"), row("ownerB", "ya29.old-b", "1//old-b")];
  mockGoogleRefresh(t, { access_token: "ya29.fresh" });

  assert.deepEqual(await resolveStreamAccess("dep7-stream-a"), {
    found: true,
    accessToken: "ya29.fresh",
    cacheable: true,
  });
  assertStoredEncrypted("ownerA");

  const creds = await driveStore.getCredentials("ownerB");
  assert.equal(creds?.accessToken, "ya29.fresh");
  assert.equal(creds?.refreshToken, "1//old-b");
  assertStoredEncrypted("ownerB");
  assert.equal(readGoogleTokens("ownerB", user("ownerB"))?.refreshToken, "1//old-b");
});

test("encrypted row: every read path decrypts and refreshes as before", async (t) => {
  users = [row("ownerC", null, null)];
  Object.assign(user("ownerC"), googleTokenData("ownerC", { accessToken: "ya29.enc", refreshToken: "1//enc" }));
  const refresh = mockGoogleRefresh(t, { access_token: "ya29.enc" });
  assert.equal((await getDriveCredentials("ownerC"))?.accessToken, "ya29.enc");
  assert.equal((await driveStore.getCredentials("ownerC"))?.refreshToken, "1//enc");
  assert.deepEqual(await resolveStreamAccess("dep7-stream-c"), { found: true, accessToken: "ya29.enc", cacheable: true });
  assert.equal(refresh.mock.callCount(), 3);
  assert.equal(writes.length, 0);
});

// ─── Rows that don't decrypt ────────────────────────────────────────────────

test("swapped ciphertext: user B's v1: value in user A's row → A not connected, logged by id and column", async (t) => {
  const errors = captureErrors(t);
  const refresh = mockGoogleRefresh(t, { access_token: "ya29.never" });
  const b = googleTokenData("ownerB", { accessToken: "ya29.b", refreshToken: "1//b" });
  users = [{ ...row("ownerA", null, null), ...b }];

  assert.deepEqual(await getDriveStatus("ownerA"), { connected: false, googleDriveFolder: "folder-1" });
  assert.equal(await getDriveCredentials("ownerA"), null);
  assert.equal(await driveStore.getCredentials("ownerA"), null);
  assert.deepEqual(await resolveStreamAccess("dep7-swap-a"), { found: true, accessToken: null, cacheable: true });
  assert.equal(refresh.mock.callCount(), 0);
  assert.equal(writes.length, 0);

  assert.equal(errors.length, 4);
  for (const line of errors) {
    assert.match(line, /ownerA \(googleAccessToken\)/);
    for (const secret of ["ya29.b", "1//b", b.googleAccessToken!, b.googleRefreshToken!]) {
      assert.ok(!line.includes(secret), "log leaked a token value");
    }
  }
});

test("wrong key: stored v1: values → not connected on every path", async (t) => {
  const errors = captureErrors(t);
  users = [row("ownerW", null, null)];
  Object.assign(user("ownerW"), googleTokenData("ownerW", { accessToken: "ya29.w", refreshToken: "1//w" }));
  const original = env.GOOGLE_TOKEN_KEY;
  env.GOOGLE_TOKEN_KEY = Buffer.alloc(32, 3).toString("base64");
  t.after(() => {
    env.GOOGLE_TOKEN_KEY = original;
  });

  assert.equal((await getDriveStatus("ownerW"))?.connected, false);
  assert.equal(await getDriveCredentials("ownerW"), null);
  assert.equal(await driveStore.getCredentials("ownerW"), null);
  assert.equal(errors.length, 3);
});

// ─── Backfill ───────────────────────────────────────────────────────────────

function backfillFixture() {
  users = [
    row("plain-1", "ya29.p1", "1//p1"),
    row("plain-2", "ya29.p2", null),
    // Half-migrated: only the refresh token is still plain
    { ...row("plain-3", null, "1//p3"), googleAccessToken: googleTokenData("plain-3", { accessToken: "ya29.p3", refreshToken: null }).googleAccessToken },
    { ...row("enc-1", null, null), ...googleTokenData("enc-1", { accessToken: "ya29.e1", refreshToken: "1//e1" }) },
    { ...row("enc-2", null, null), ...googleTokenData("enc-2", { accessToken: "ya29.e2", refreshToken: null }) },
    row("none", null, null),
  ];
}

test("backfill dry run: 3 plain rows, 2 encrypted → would encrypt 3 users, no writes, exit 0", async () => {
  backfillFixture();
  const before = JSON.stringify(users);
  const lines: string[] = [];
  assert.equal(await runEncryptGoogleTokens([], (l) => lines.push(l)), 0);
  assert.match(lines.join("\n"), /would encrypt 3 users \(2 already encrypted\)/);
  assert.equal(writes.length, 0);
  assert.equal(JSON.stringify(users), before);
  assert.ok(!lines.join("\n").includes("ya29."), "printed a token value");
});

test("backfill --apply twice: first run encrypts 3, second encrypts 0; values survive", async () => {
  backfillFixture();
  const lines: string[] = [];
  assert.equal(await runEncryptGoogleTokens(["--apply"], (l) => lines.push(l)), 0);
  assert.match(lines.join("\n"), /encrypted 3 users \(2 already encrypted\)/);
  for (const u of users) assertStoredEncrypted(u.id);
  assert.deepEqual(readGoogleTokens("plain-1", user("plain-1")), { accessToken: "ya29.p1", refreshToken: "1//p1" });
  assert.deepEqual(readGoogleTokens("plain-2", user("plain-2")), { accessToken: "ya29.p2", refreshToken: null });
  assert.deepEqual(readGoogleTokens("plain-3", user("plain-3")), { accessToken: "ya29.p3", refreshToken: "1//p3" });
  // Only the still-plain column of the half-migrated row is rewritten
  assert.deepEqual(Object.keys(writes[2]!), ["googleRefreshToken"]);
  const output = lines.join("\n");
  for (const secret of ["ya29.", "1//", "v1:"]) assert.ok(!output.includes(secret), "printed a token");

  writes = [];
  const rerun: string[] = [];
  assert.equal(await runEncryptGoogleTokens(["--apply"], (l) => rerun.push(l)), 0);
  assert.match(rerun.join("\n"), /encrypted 0 users \(5 already encrypted\)/);
  assert.equal(writes.length, 0);
});

test("backfill: a row changed by a refresh write-back mid-run is skipped, not clobbered", async () => {
  backfillFixture();
  const fresh = googleTokenData("plain-1", { accessToken: "ya29.fresh", refreshToken: "1//p1" });
  const delegate = (prisma as unknown as { user: Record<string, (args: unknown) => Promise<unknown>> }).user;
  const findMany = delegate.findMany!;
  delegate.findMany = async (args: unknown) => {
    const rows = await findMany(args);
    Object.assign(user("plain-1"), fresh);
    return rows;
  };
  const lines: string[] = [];
  assert.equal(await runEncryptGoogleTokens(["--apply"], (l) => lines.push(l)), 0);
  assert.match(lines.join("\n"), /encrypted 2 users/);
  assert.match(lines.join("\n"), /1 users changed during the run/);
  assert.equal(user("plain-1").googleAccessToken, fresh.googleAccessToken);
});

test("backfill: a DB error exits 1 without printing the error's values", async (t) => {
  backfillFixture();
  failQueries = true;
  const errors = captureErrors(t);
  assert.equal(await runEncryptGoogleTokens(["--apply"], () => {}), 1);
  assert.equal(errors.length, 1);
  assert.ok(!errors[0]!.includes("secret"), "printed the error message");
});

function withoutKeyInShell(t: TestContext) {
  const original = process.env.GOOGLE_TOKEN_KEY;
  delete process.env.GOOGLE_TOKEN_KEY;
  t.after(() => {
    process.env.GOOGLE_TOKEN_KEY = original;
  });
}

test("backfill refuses to run (dry run and --apply) unless GOOGLE_TOKEN_KEY is set in the shell", async (t) => {
  backfillFixture();
  withoutKeyInShell(t);
  for (const argv of [[], ["--apply"]]) {
    const lines: string[] = [];
    assert.equal(await runEncryptGoogleTokens(argv, (l) => lines.push(l)), 1);
    assert.match(lines.join("\n"), /GOOGLE_TOKEN_KEY is not set/);
  }
  assert.equal(writes.length, 0);
});

test("backfill key mismatch: v1: values that don't decrypt → counted separately, exit 1, no writes", async (t) => {
  backfillFixture();
  // Two rows encrypted under another key (a mixed row counts once)
  const original = env.GOOGLE_TOKEN_KEY;
  env.GOOGLE_TOKEN_KEY = Buffer.alloc(32, 5).toString("base64");
  Object.assign(user("enc-1"), googleTokenData("enc-1", { accessToken: "ya29.x", refreshToken: "1//x" }));
  user("plain-2").googleRefreshToken = googleTokenData("plain-2", { accessToken: null, refreshToken: "1//x" }).googleRefreshToken;
  env.GOOGLE_TOKEN_KEY = original;
  const before = JSON.stringify(users);

  for (const argv of [[], ["--apply"]]) {
    const lines: string[] = [];
    assert.equal(await runEncryptGoogleTokens(argv, (l) => lines.push(l)), 1);
    const output = lines.join("\n");
    assert.match(output, /2 users undecryptable \(key mismatch\?\), 2 still plain, 1 already encrypted/);
    assert.match(output, /Nothing changed/);
    for (const secret of ["ya29.", "1//", "v1:"]) assert.ok(!output.includes(secret), "printed a token");
  }
  t.diagnostic("no writes in either mode");
  assert.equal(writes.length, 0);
  assert.equal(JSON.stringify(users), before);
});

test("backfill: unknown arguments print usage and exit 1", async () => {
  const lines: string[] = [];
  assert.equal(await runEncryptGoogleTokens(["--aply"], (l) => lines.push(l)), 1);
  assert.match(lines[0]!, /Usage/);
  assert.equal(writes.length, 0);
});

// ─── Boot check ─────────────────────────────────────────────────────────────

test("production refuses to boot without a valid GOOGLE_TOKEN_KEY, naming it", () => {
  for (const key of [undefined, Buffer.alloc(16).toString("base64")]) {
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: "production",
      AWS_ACCESS_KEY_ID: "k",
      AWS_SECRET_ACCESS_KEY: "s",
      AWS_S3_BUCKET: "b",
      OPENAI_API_KEY: "o",
      ANTHROPIC_API_KEY: "a",
    };
    if (key === undefined) delete childEnv.GOOGLE_TOKEN_KEY;
    else childEnv.GOOGLE_TOKEN_KEY = key;
    const r = spawnSync(
      process.execPath,
      ["--import", "tsx", "-e", `await import(${JSON.stringify(join(SRC, "config/env.ts"))})`],
      { env: childEnv, encoding: "utf8" }
    );
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /GOOGLE_TOKEN_KEY/);
    if (key) assert.ok(!r.stderr.includes(key), "printed the key");
  }
});

// ─── Guard ──────────────────────────────────────────────────────────────────

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith(".ts") ? [path] : [];
  });
}

test("guard: only lib/googleTokens.ts writes a non-null value to a token column", () => {
  const offenders: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const rel = relative(SRC, file);
    if (rel === join("lib", "googleTokens.ts") || rel.endsWith(".test.ts") || rel.startsWith("test" + "/")) {
      continue;
    }
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/\bgoogle(?:Access|Refresh)Token\s*:\s*([^,}\s][^,}]*)/g)) {
        const value = m[1]!.trim();
        // `select: { googleAccessToken: true }` reads, `{ not: null }` filters,
        // `null` is disconnect
        if (["null", "true", "false"].includes(value) || /^\{\s*not:\s*null\s*$/.test(value)) continue;
        offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(offenders, []);
});
