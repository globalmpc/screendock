import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { serverBaseUrl } from "../utils/request.js";

// Signed media URLs (DEP-4): <video>/<img> can't send headers and the
// 7-day session JWT must not go into URLs, so a URL is minted only after the
// access rule passes and its signature is the proof of access.

const BUCKET_SECONDS = 60 * 60;
// Expiry lands on an hour boundary 2–3 h ahead, so every call within the same
// hour returns the identical URL and share-page polling never reloads the player
const BUCKETS_AHEAD = 3;

const DRIVE_STREAM_PURPOSE = "drive-stream-v1";
// Second signature on a Drive stream URL: binds it to the video's current
// access settings, so making a video private (or changing its password)
// stops URLs handed out earlier instead of letting them play to expiry
const DRIVE_ACCESS_PURPOSE = "drive-access-v1";
// v2 binds the access settings too (PR #11 review): v1 URLs stop verifying
const HLS_PURPOSE = "hls-v2";

export function streamExpiry(nowMs: number = Date.now()): number {
  const bucket = Math.floor(nowMs / 1000 / BUCKET_SECONDS);
  return (bucket + BUCKETS_AHEAD) * BUCKET_SECONDS;
}

function purposeKey(purpose: string): Buffer {
  return createHmac("sha256", env.JWT_SECRET).update(purpose).digest();
}

function sign(purpose: string, resource: string, exp: number): string {
  return createHmac("sha256", purposeKey(purpose))
    .update(`${resource}\n${exp}`)
    .digest("base64url");
}

function verify(
  purpose: string,
  resource: string,
  exp: string | undefined,
  sig: string | undefined,
  nowMs: number
): boolean {
  if (!exp || !sig || !/^\d{1,12}$/.test(exp)) return false;
  const expSeconds = Number(exp);
  if (expSeconds * 1000 <= nowMs) return false;

  const expected = Buffer.from(sign(purpose, resource, expSeconds));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// The video a Drive file belongs to, as far as access goes
export interface StreamSignedVideo {
  id: string;
  visibility: string;
  password: string | null;
}

function driveAccessResource(fileId: string, video: StreamSignedVideo): string {
  return `${fileId}\n${video.id}\n${video.visibility}\n${passwordFingerprint(video.password ?? "")}`;
}

// `sig` proves the server minted the URL for this file (checked first, with
// no database call). `acc` proves it was minted under the video's current
// visibility and password (checked against the database row).
export function signDriveStreamUrl(
  fileId: string,
  video: StreamSignedVideo,
  nowMs: number = Date.now()
): string {
  const exp = streamExpiry(nowMs);
  const sig = sign(DRIVE_STREAM_PURPOSE, fileId, exp);
  const acc = sign(DRIVE_ACCESS_PURPOSE, driveAccessResource(fileId, video), exp);
  return `${serverBaseUrl()}/api/drive/stream/${encodeURIComponent(fileId)}?exp=${exp}&sig=${sig}&acc=${acc}`;
}

export function verifyDriveStreamAccess(
  fileId: string,
  video: StreamSignedVideo,
  exp: string | undefined,
  acc: string | undefined,
  nowMs: number = Date.now()
): boolean {
  return verify(DRIVE_ACCESS_PURPOSE, driveAccessResource(fileId, video), exp, acc, nowMs);
}

export function verifyDriveStreamSignature(
  fileId: string,
  exp: string | undefined,
  sig: string | undefined,
  nowMs: number = Date.now()
): boolean {
  return verify(DRIVE_STREAM_PURPOSE, fileId, exp, sig, nowMs);
}

// HLS playlists: the share id plus a signature, minted by the share API or the
// owner/company video API only after the access rule (incl. password) passed.
// The session JWT never goes into these URLs. The signature is bound to the
// video's visibility and password fingerprint, so changing either one
// invalidates URLs handed out earlier instead of letting them play to expiry.
export interface HlsSignedVideo {
  id: string;
  shareId: string;
  visibility: string;
  password: string | null;
}

function hlsResource(video: HlsSignedVideo): string {
  return `${video.id}\n${video.visibility}\n${passwordFingerprint(video.password ?? "")}`;
}

export function signHlsShareQuery(
  video: HlsSignedVideo,
  nowMs: number = Date.now()
): string {
  const exp = streamExpiry(nowMs);
  const sig = sign(HLS_PURPOSE, hlsResource(video), exp);
  return `share=${encodeURIComponent(video.shareId)}&exp=${exp}&sig=${sig}`;
}

export function verifyHlsShareSignature(
  video: HlsSignedVideo,
  exp: string | undefined,
  sig: string | undefined,
  nowMs: number = Date.now()
): boolean {
  return verify(HLS_PURPOSE, hlsResource(video), exp, sig, nowMs);
}

// Share pass (PASSWORD videos): an opaque "<exp>.<sig>" minted by the share
// API after the password check passed, bound to the video id and to a
// fingerprint of the stored password hash, so changing (or clearing and
// resetting) the password invalidates passes minted earlier. It stands in for
// the password on the share page's companion calls (reactions, comments,
// replies, view heartbeat, socket join) and grants nothing else.
const SHARE_PASS_PURPOSE = "share-pass-v1";
export const SHARE_PASS_HEADER = "x-share-pass";

export interface SharePassVideo {
  id: string;
  password: string | null;
}

// Short, non-reversible tag of the bcrypt hash; it never leaves the server
function passwordFingerprint(passwordHash: string): string {
  return createHash("sha256").update(passwordHash).digest("hex").slice(0, 16);
}

function sharePassResource(videoId: string, passwordHash: string): string {
  return `${videoId}\n${passwordFingerprint(passwordHash)}`;
}

export function signSharePass(
  video: SharePassVideo,
  nowMs: number = Date.now()
): string {
  const exp = streamExpiry(nowMs);
  const resource = sharePassResource(video.id, video.password ?? "");
  return `${exp}.${sign(SHARE_PASS_PURPOSE, resource, exp)}`;
}

export function verifySharePass(
  video: SharePassVideo,
  pass: unknown,
  nowMs: number = Date.now()
): boolean {
  // No stored hash → nothing a pass could stand in for
  if (!video.password) return false;
  if (typeof pass !== "string" || pass.length > 256) return false;
  const dot = pass.indexOf(".");
  if (dot <= 0) return false;
  return verify(
    SHARE_PASS_PURPOSE,
    sharePassResource(video.id, video.password),
    pass.slice(0, dot),
    pass.slice(dot + 1),
    nowMs
  );
}

// Access options for a path that accepts a share pass: a valid pass only
// marks the password as verified, which matters for PASSWORD videos alone
export function sharePassAccess(
  video: SharePassVideo,
  pass: unknown
): { passwordVerified?: true } {
  return verifySharePass(video, pass) ? { passwordVerified: true } : {};
}
