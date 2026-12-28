import "../../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  checkUploadHeaders,
  classifyDriveError,
  createByteCounter,
  hasFtypSignature,
  isVideoId,
  mapVideoStatus,
  peekHead,
} from "./desktopUpload.js";

const MP4_HEAD = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);

test("mapVideoStatus: only READY and FAILED are named, the rest is processing", () => {
  assert.equal(mapVideoStatus("READY"), "ready");
  assert.equal(mapVideoStatus("FAILED"), "failed");
  for (const s of ["UPLOADING", "PROCESSING", "TRANSCRIBING", "SUMMARIZING"]) {
    assert.equal(mapVideoStatus(s), "processing");
  }
});

test("isVideoId: UUIDs only", () => {
  assert.equal(isVideoId("3f2b8c1e-5a47-4d0e-9c1a-0b6f7e2d4a91"), true);
  assert.equal(isVideoId("nope"), false);
  assert.equal(isVideoId(undefined), false);
});

test("checkUploadHeaders: type, then length, then size match", () => {
  const ok = { "content-type": "video/mp4", "content-length": "1000" };
  assert.deepEqual(checkUploadHeaders(ok, 1000n, 5000), { ok: true, contentLength: 1000 });
  assert.deepEqual(
    checkUploadHeaders({ ...ok, "content-type": "Video/MP4; codecs=avc1" }, 1000n, 5000),
    { ok: true, contentLength: 1000 }
  );

  const bad = (h: object, size: bigint | null = 1000n, max = 5000) =>
    checkUploadHeaders(h, size, max) as { ok: false; status: number; code: string };
  assert.equal(bad({ ...ok, "content-type": "video/webm" }).code, "UNSUPPORTED_MEDIA");
  assert.equal(bad({ "content-length": "1000" }).status, 415);
  assert.equal(bad({ "content-type": "video/mp4" }).code, "VALIDATION_FAILED");
  assert.equal(bad({ ...ok, "content-length": "abc" }).code, "VALIDATION_FAILED");
  assert.equal(bad({ ...ok, "content-length": "5001" }, 5001n).code, "FILE_TOO_LARGE");
  assert.equal(bad(ok, 999n).code, "VALIDATION_FAILED");
  assert.equal(bad(ok, null).code, "VALIDATION_FAILED");
});

test("hasFtypSignature: bytes 4-7", () => {
  assert.equal(hasFtypSignature(MP4_HEAD), true);
  assert.equal(hasFtypSignature(Buffer.from("RIFFxxxxWEBP")), false);
  assert.equal(hasFtypSignature(Buffer.from("ftyp")), false);
});

test("classifyDriveError: revoked, full, other", () => {
  assert.equal(classifyDriveError(new Error("invalid_grant")), "grant-revoked");
  assert.equal(classifyDriveError({ response: { data: { error: "invalid_grant" } } }), "grant-revoked");
  assert.equal(classifyDriveError({ code: 401 }), "grant-revoked");
  assert.equal(classifyDriveError({ response: { status: 401 } }), "grant-revoked");
  assert.equal(classifyDriveError({ code: 403, errors: [{ reason: "storageQuotaExceeded" }] }), "drive-full");
  assert.equal(
    classifyDriveError({ response: { status: 403, data: { error: { errors: [{ reason: "storageQuotaExceeded" }] } } } }),
    "drive-full"
  );
  assert.equal(classifyDriveError({ code: 403, errors: [{ reason: "rateLimitExceeded" }] }), "other");
  assert.equal(classifyDriveError(new Error("boom")), "other");
  assert.equal(classifyDriveError(null), "other");
});

test("createByteCounter counts, and refuses bytes past the declared length", async () => {
  const counter = createByteCounter(10);
  const out: Buffer[] = [];
  counter.stream.on("data", (c) => out.push(c));
  counter.stream.write(Buffer.alloc(6));
  assert.equal(counter.received(), 6);
  const failed = new Promise((resolve) => counter.stream.on("error", resolve));
  counter.stream.write(Buffer.alloc(6));
  assert.equal((await failed as Error).name, "LengthMismatchError");
});

test("peekHead returns the head and leaves the stream readable from byte 0", async () => {
  const source = Readable.from([MP4_HEAD.subarray(0, 3), Buffer.concat([MP4_HEAD.subarray(3), Buffer.from("rest")])]);
  const { head, reason } = await peekHead(source, 8);
  assert.equal(reason, "enough");
  assert.deepEqual(head, MP4_HEAD);
  const all: Buffer[] = [];
  for await (const chunk of source) all.push(chunk as Buffer);
  assert.deepEqual(Buffer.concat(all), Buffer.concat([MP4_HEAD, Buffer.from("rest")]));
});

test("peekHead resolves with what it has when the stream is short", async () => {
  const { head, reason } = await peekHead(Readable.from([Buffer.from("abc")]), 8);
  assert.equal(head.toString(), "abc");
  assert.equal(reason, "ended");
});

test("peekHead reports an already destroyed or ended stream at once", async () => {
  const dead = Readable.from([Buffer.from("abc")]);
  dead.destroy();
  assert.equal((await peekHead(dead, 8)).reason, "aborted");

  const done = Readable.from([Buffer.from("abc")]);
  for await (const _ of done) void _;
  assert.equal((await peekHead(done, 8)).reason, "ended");
});

test("peekHead reports a stream that errors before enough bytes as aborted", async () => {
  const source = new Readable({ read() {} });
  const pending = peekHead(source, 8);
  source.push(Buffer.from("abc"));
  source.destroy(new Error("reset"));
  assert.equal((await pending).reason, "aborted");
});
