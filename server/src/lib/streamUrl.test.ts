import "../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sharePassAccess,
  signDriveStreamUrl,
  signHlsShareQuery,
  signSharePass,
  verifySharePass,
  streamExpiry,
  verifyDriveStreamAccess,
  verifyDriveStreamSignature,
  verifyHlsShareSignature,
} from "./streamUrl.js";

const NOW = Date.UTC(2026, 9, 6, 10, 15, 0);
const FILE = "1AbCdEfGhIjKlMnOp";
const VIDEO = { id: "video-1", visibility: "WORKSPACE", password: null };

function parts(url: string) {
  const u = new URL(url);
  return {
    path: u.pathname,
    exp: u.searchParams.get("exp") ?? undefined,
    sig: u.searchParams.get("sig") ?? undefined,
  };
}

test("round trip: a minted URL verifies for its fileId", () => {
  const { path, exp, sig } = parts(signDriveStreamUrl(FILE, VIDEO, NOW));
  assert.equal(path, `/api/drive/stream/${FILE}`);
  assert.equal(verifyDriveStreamSignature(FILE, exp, sig, NOW), true);
});

test("tampered or missing signature fails", () => {
  const { exp, sig } = parts(signDriveStreamUrl(FILE, VIDEO, NOW));
  const flipped = (sig![0] === "A" ? "B" : "A") + sig!.slice(1);
  assert.equal(verifyDriveStreamSignature(FILE, exp, flipped, NOW), false);
  assert.equal(verifyDriveStreamSignature(FILE, exp, undefined, NOW), false);
  assert.equal(verifyDriveStreamSignature(FILE, undefined, sig, NOW), false);
  assert.equal(verifyDriveStreamSignature(FILE, exp, `${sig}x`, NOW), false);
  // Moving exp invalidates the signature
  assert.equal(verifyDriveStreamSignature(FILE, String(Number(exp) + 3600), sig, NOW), false);
  assert.equal(verifyDriveStreamSignature(FILE, `${exp}.5`, sig, NOW), false);
});

test("expired signature fails", () => {
  const { exp, sig } = parts(signDriveStreamUrl(FILE, VIDEO, NOW));
  assert.equal(verifyDriveStreamSignature(FILE, exp, sig, Number(exp) * 1000), false);
  assert.equal(verifyDriveStreamSignature(FILE, exp, sig, Number(exp) * 1000 - 1), true);
});

test("a signature for one fileId does not open another", () => {
  const { exp, sig } = parts(signDriveStreamUrl(FILE, VIDEO, NOW));
  assert.equal(verifyDriveStreamSignature("1OtherFileId", exp, sig, NOW), false);
});

test("same URL within the hour bucket, at least 2 h of life", () => {
  const hourStart = Date.UTC(2026, 9, 6, 10, 0, 0);
  const a = signDriveStreamUrl(FILE, VIDEO, hourStart);
  const b = signDriveStreamUrl(FILE, VIDEO, hourStart + 59 * 60 * 1000 + 59_000);
  assert.equal(a, b);
  assert.notEqual(a, signDriveStreamUrl(FILE, VIDEO, hourStart + 60 * 60 * 1000));

  for (const t of [hourStart, hourStart + 3_599_000]) {
    const life = streamExpiry(t) - t / 1000;
    assert.ok(life >= 2 * 3600 && life <= 3 * 3600, `life ${life}`);
  }
});

const HASH_A = "$2a$10$hashAhashAhashAhashAhashAhashAhashAhashAhashAhashAhas";
const HASH_B = "$2a$10$hashBhashBhashBhashBhashBhashBhashBhashBhashBhashBhas";
const HV = { id: "video-1", shareId: "share-1", visibility: "PASSWORD", password: HASH_A };

test("HLS signatures are bound to the video, its access settings and purpose", () => {
  const q = new URLSearchParams(signHlsShareQuery(HV, NOW));
  const exp = q.get("exp") ?? undefined;
  const sig = q.get("sig") ?? undefined;
  assert.equal(q.get("share"), "share-1");
  assert.equal(verifyHlsShareSignature(HV, exp, sig, NOW), true);
  assert.equal(verifyHlsShareSignature({ ...HV, id: "video-2" }, exp, sig, NOW), false);
  // PR #11 review: changing the password or the visibility revokes old URLs
  assert.equal(verifyHlsShareSignature({ ...HV, password: HASH_B }, exp, sig, NOW), false);
  assert.equal(verifyHlsShareSignature({ ...HV, password: null }, exp, sig, NOW), false);
  assert.equal(verifyHlsShareSignature({ ...HV, visibility: "PRIVATE" }, exp, sig, NOW), false);
  assert.equal(verifyHlsShareSignature({ ...HV, visibility: "WORKSPACE" }, exp, sig, NOW), false);
  // Expired
  assert.equal(verifyHlsShareSignature(HV, exp, sig, Number(exp) * 1000), false);
  // A Drive stream signature is not an HLS signature (and vice versa)
  const drive = parts(signDriveStreamUrl("video-1", VIDEO, NOW));
  assert.equal(verifyHlsShareSignature(HV, drive.exp, drive.sig, NOW), false);
  assert.equal(verifyDriveStreamSignature("video-1", exp, sig, NOW), false);
});

const V1 = { id: "video-1", password: HASH_A };
const V2 = { id: "video-2", password: HASH_A };

test("share pass: opaque <exp>.<sig>, bound to the video, purpose and expiry", () => {
  const pass = signSharePass(V1, NOW);
  assert.match(pass, /^\d+\.[\w-]+$/);
  assert.equal(verifySharePass(V1, pass, NOW), true);
  assert.equal(verifySharePass(V2, pass, NOW), false);

  const [exp, sig] = pass.split(".") as [string, string];
  // Expired, tampered, moved exp, junk, wrong type
  assert.equal(verifySharePass(V1, pass, Number(exp) * 1000), false);
  const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
  assert.equal(verifySharePass(V1, `${exp}.${flipped}`, NOW), false);
  assert.equal(verifySharePass(V1, `${Number(exp) + 3600}.${sig}`, NOW), false);
  for (const junk of ["", ".", `${exp}.`, `.${sig}`, "abc", undefined, null, 42, [pass]]) {
    assert.equal(verifySharePass(V1, junk, NOW), false, String(junk));
  }

  // Other signatures over the same video are not share passes (and vice versa)
  const hls = new URLSearchParams(signHlsShareQuery({ ...HV, password: HASH_A }, NOW));
  assert.equal(verifySharePass(V1, `${hls.get("exp")}.${hls.get("sig")}`, NOW), false);
  const drive = parts(signDriveStreamUrl("video-1", VIDEO, NOW));
  assert.equal(verifySharePass(V1, `${drive.exp}.${drive.sig}`, NOW), false);
  assert.equal(verifyHlsShareSignature(HV, exp, sig, NOW), false);
  assert.equal(verifyDriveStreamSignature("video-1", exp, sig, NOW), false);

  // Stable within the hour bucket like the other signatures
  assert.equal(signSharePass(V1, NOW + 60_000), pass);
});

test("sharePassAccess: only a valid pass marks the password verified", () => {
  assert.deepEqual(sharePassAccess(V1, signSharePass(V1)), {
    passwordVerified: true,
  });
  assert.deepEqual(sharePassAccess(V1, signSharePass(V2)), {});
  assert.deepEqual(sharePassAccess(V1, undefined), {});
});

test("share pass: bound to the stored password hash; a new password invalidates it", () => {
  const pass = signSharePass(V1, NOW);
  assert.equal(verifySharePass(V1, pass, NOW), true);
  // Password changed (or cleared and reset) → hash B → earlier passes fail
  assert.equal(verifySharePass({ ...V1, password: HASH_B }, pass, NOW), false);
  assert.notEqual(signSharePass({ ...V1, password: HASH_B }, NOW), pass);
  // Password cleared → no pass is accepted at all
  assert.equal(verifySharePass({ ...V1, password: null }, pass, NOW), false);
  assert.equal(verifySharePass({ ...V1, password: "" }, pass, NOW), false);
  assert.deepEqual(sharePassAccess({ ...V1, password: HASH_B }, pass), {});
  // The pass carries no part of the hash
  assert.ok(!pass.includes(HASH_A.slice(7, 20)));
});

test("Drive URL: bound to the video's visibility and password", () => {
  const url = new URL(signDriveStreamUrl(FILE, VIDEO, NOW));
  const exp = url.searchParams.get("exp") ?? undefined;
  const acc = url.searchParams.get("acc") ?? undefined;
  assert.equal(verifyDriveStreamAccess(FILE, VIDEO, exp, acc, NOW), true);
  // Made private, or the password set or changed: the old URL stops
  assert.equal(verifyDriveStreamAccess(FILE, { ...VIDEO, visibility: "PRIVATE" }, exp, acc, NOW), false);
  assert.equal(verifyDriveStreamAccess(FILE, { ...VIDEO, password: "$2b$10$hash" }, exp, acc, NOW), false);
  // Another video or file, a missing or expired value
  assert.equal(verifyDriveStreamAccess(FILE, { ...VIDEO, id: "video-2" }, exp, acc, NOW), false);
  assert.equal(verifyDriveStreamAccess("1OtherFileId", VIDEO, exp, acc, NOW), false);
  assert.equal(verifyDriveStreamAccess(FILE, VIDEO, exp, undefined, NOW), false);
  assert.equal(verifyDriveStreamAccess(FILE, VIDEO, exp, acc, Number(exp) * 1000), false);
  // The first signature is not the second
  assert.equal(verifyDriveStreamAccess(FILE, VIDEO, exp, url.searchParams.get("sig") ?? undefined, NOW), false);
});
