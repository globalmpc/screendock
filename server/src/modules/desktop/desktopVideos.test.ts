import "../../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { env } from "../../config/env.js";
import {
  hashVideoBody,
  parseIdempotencyKey,
  validateDesktopVideoBody,
  type DesktopVideoInput,
} from "./desktopVideos.js";

const KEY = "3f2b8c1e-5a47-4d0e-9c1a-0b6f7e2d4a91";
const BODY = {
  title: "Standup",
  visibility: "WORKSPACE",
  mime_type: "video/mp4",
  byte_size: 1000,
  duration_ms: 5000,
};

function ok(body: unknown): DesktopVideoInput {
  const result = validateDesktopVideoBody(body);
  assert.equal(result.ok, true);
  return (result as { ok: true; input: DesktopVideoInput }).input;
}

function reason(body: unknown): string {
  const result = validateDesktopVideoBody(body);
  assert.equal(result.ok, false);
  return (result as { ok: false; reason: string }).reason;
}

test("desktopVideos: Idempotency-Key must be a UUID, stored lowercase", () => {
  assert.equal(parseIdempotencyKey(KEY), KEY);
  assert.equal(parseIdempotencyKey(KEY.toUpperCase()), KEY);
  for (const bad of [undefined, "", "abc", KEY + "0", `${KEY}x`, [KEY], 7]) {
    assert.equal(parseIdempotencyKey(bad), null, String(bad));
  }
});

test("desktopVideos: a valid body is accepted, the title trimmed", () => {
  assert.deepEqual(ok({ ...BODY, title: "  Standup  " }), {
    title: "Standup",
    visibility: "WORKSPACE",
    mimeType: "video/mp4",
    byteSize: 1000,
    durationMs: 5000,
  });
  assert.equal(ok({ ...BODY, title: "a".repeat(255) }).title.length, 255);
});

test("desktopVideos: invalid bodies are validation failures", () => {
  const bad: unknown[] = [
    null,
    "x",
    [],
    { ...BODY, title: "   " },
    { ...BODY, title: "a".repeat(256) },
    { ...BODY, title: 5 },
    { ...BODY, visibility: "PUBLIC" },
    { ...BODY, visibility: undefined },
    { ...BODY, mime_type: "video/webm" },
    { ...BODY, byte_size: 0 },
    { ...BODY, byte_size: 1.5 },
    { ...BODY, byte_size: "1000" },
    { ...BODY, duration_ms: -1 },
    { ...BODY, duration_ms: null },
    { ...BODY, extra: true },
  ];
  for (const body of bad) assert.equal(reason(body), "validation", JSON.stringify(body));
});

test("desktopVideos: titles are NFC-normalized, control-free and counted in code points", () => {
  const nfc = "caf\u00e9";
  const nfd = "cafe\u0301";
  assert.equal(ok({ ...BODY, title: nfd }).title, nfc);
  assert.equal(hashVideoBody(ok({ ...BODY, title: nfd })), hashVideoBody(ok({ ...BODY, title: nfc })));
  assert.equal([...ok({ ...BODY, title: "😀".repeat(255) }).title].length, 255);
  assert.equal(reason({ ...BODY, title: "😀".repeat(256) }), "validation");
  for (const title of ["a\u0000b", "a\nb", "a\u007Fb"]) {
    assert.equal(reason({ ...BODY, title }), "validation", JSON.stringify(title));
  }
});

test("desktopVideos: a byte_size past the safe-integer range is too large, not invalid", () => {
  assert.equal(reason({ ...BODY, byte_size: 1e20 }), "too-large");
  assert.equal(reason({ ...BODY, byte_size: 1e20, visibility: "PUBLIC" }), "validation");
  assert.equal(reason({ ...BODY, duration_ms: 1e20 }), "validation");
});

test("desktopVideos: the size limit is checked after the rest of the body", () => {
  assert.equal(ok({ ...BODY, byte_size: env.DESKTOP_MAX_VIDEO_BYTES }).byteSize, env.DESKTOP_MAX_VIDEO_BYTES);
  assert.equal(reason({ ...BODY, byte_size: env.DESKTOP_MAX_VIDEO_BYTES + 1 }), "too-large");
  // Too large AND invalid → the body error wins
  assert.equal(reason({ ...BODY, byte_size: env.DESKTOP_MAX_VIDEO_BYTES + 1, visibility: "PUBLIC" }), "validation");
});

test("desktopVideos: the body hash ignores key order and changes with any field", () => {
  const reordered = ok({
    duration_ms: 5000,
    byte_size: 1000,
    mime_type: "video/mp4",
    visibility: "WORKSPACE",
    title: "Standup",
  });
  const base = hashVideoBody(ok(BODY));
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(hashVideoBody(reordered), base);
  assert.notEqual(hashVideoBody(ok({ ...BODY, title: "Other" })), base);
  assert.notEqual(hashVideoBody(ok({ ...BODY, byte_size: 1001 })), base);
  assert.notEqual(hashVideoBody(ok({ ...BODY, duration_ms: 5001 })), base);
});
