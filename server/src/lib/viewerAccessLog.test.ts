import "../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { stubPrisma } from "../test/harness.js";
import {
  ANONYMOUS_VIEWER,
  DEDUPE_WINDOW_MS,
  classifyViewer,
  dedupeWindowStart,
  logViewerAccess,
  type ViewerAccessEntry,
} from "./viewerAccessLog.js";

const DOMAINS = ["example.com"];

test("classifyViewer: company, non-company and anonymous", () => {
  assert.deepEqual(
    classifyViewer({ id: "u1", email: "A.B@Example.Com" }, DOMAINS),
    { kind: "COMPANY", userId: "u1", emailDomain: "example.com" }
  );
  assert.deepEqual(
    classifyViewer({ id: "u2", email: "x@gmail.com" }, DOMAINS),
    { kind: "NON_COMPANY", userId: "u2", emailDomain: "gmail.com" }
  );
  assert.deepEqual(classifyViewer(null, DOMAINS), ANONYMOUS_VIEWER);
  assert.deepEqual(classifyViewer(undefined, DOMAINS), ANONYMOUS_VIEWER);
});

test("classifyViewer: desktop token is anonymous; suffix domains are non-company", () => {
  assert.deepEqual(
    classifyViewer({ id: "u1", email: "a@example.com", typ: "desktop" }, DOMAINS),
    ANONYMOUS_VIEWER
  );
  assert.equal(
    classifyViewer({ id: "u3", email: "a@evil.example.com" }, DOMAINS).kind,
    "NON_COMPANY"
  );
  assert.deepEqual(classifyViewer({ id: "u4" }, DOMAINS), {
    kind: "NON_COMPANY",
    userId: "u4",
    emailDomain: null,
  });
});

test("classifyViewer: emailDomain only for exactly one @ with a local part and domain", () => {
  for (const email of ["a@b@gmail.com", "a@", "@gmail.com", "nope", "a@ "]) {
    assert.equal(classifyViewer({ id: "u", email }, DOMAINS).emailDomain, null, email);
  }
});

test("dedupeWindowStart is 30 minutes back", () => {
  const now = new Date("2026-10-21T12:00:00Z");
  assert.equal(now.getTime() - dedupeWindowStart(now).getTime(), DEDUPE_WINDOW_MS);
  assert.equal(DEDUPE_WINDOW_MS, 30 * 60 * 1000);
});

const entry: ViewerAccessEntry = {
  videoId: "video-1",
  visibility: "WORKSPACE",
  viewer: { kind: "NON_COMPANY", userId: "u2", emailDomain: "gmail.com" },
  path: "SHARE",
  outcome: "SIGN_IN_REQUIRED",
};

test("logViewerAccess: creates when nothing recent, skips when a row exists", async () => {
  const created: unknown[] = [];
  const queries: any[] = [];
  let recent: { id: string } | null = null;
  stubPrisma("viewerAccessLog", {
    findFirst: async (args: unknown) => {
      queries.push(args);
      return recent;
    },
    create: async (args: unknown) => {
      created.push(args);
      return {};
    },
  });
  const now = new Date("2026-10-21T12:00:00Z");
  await logViewerAccess(entry, { warn: () => {} }, now);
  assert.equal(created.length, 1);
  assert.deepEqual((created[0] as any).data, {
    videoId: "video-1",
    visibility: "WORKSPACE",
    viewerKind: "NON_COMPANY",
    userId: "u2",
    path: "SHARE",
    outcome: "SIGN_IN_REQUIRED",
    emailDomain: "gmail.com",
  });
  assert.deepEqual(queries[0].where.createdAt, { gte: dedupeWindowStart(now) });
  assert.equal(queries[0].where.emailDomain, undefined);

  recent = { id: "r1" };
  await logViewerAccess(entry, { warn: () => {} }, now);
  assert.equal(created.length, 1);
});

test("logViewerAccess never throws: a failing write is warned about", async () => {
  stubPrisma("viewerAccessLog", {
    findFirst: async () => null,
    create: async () => {
      throw new Error("db down");
    },
  });
  const warnings: unknown[] = [];
  await assert.doesNotReject(
    logViewerAccess(entry, { warn: (o) => warnings.push(o) })
  );
  assert.equal(warnings.length, 1);

  // Even a broken logger and a missing delegate are swallowed
  stubPrisma("viewerAccessLog", undefined as never);
  await assert.doesNotReject(
    logViewerAccess(entry, {
      warn: () => {
        throw new Error("logger broke");
      },
    })
  );
});
