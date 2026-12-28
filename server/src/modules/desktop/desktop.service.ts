import { randomUUID } from "node:crypto";
import { pipeline, type Readable } from "node:stream";
import type { User, Video } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { isCompanyEmail } from "../../lib/companyAccount.js";
import { forgetUserStatus } from "../../lib/accountStatus.js";
import {
  googleTokenData,
  readGoogleTokenColumn,
  readGoogleTokens,
  type GoogleTokenPair,
} from "../../lib/googleTokens.js";
import {
  DRIVE_FILE_SCOPE,
  type GoogleTokens,
} from "../google-auth/googleAuth.service.js";
import {
  hashToken,
  newOpaqueToken,
  successorRefreshToken,
  verifyPkce,
} from "./desktopAuth.js";
import { hashVideoBody, type DesktopVideoInput } from "./desktopVideos.js";
import {
  checkUploadHeaders,
  classifyDriveError,
  createByteCounter,
  createIdleTimer,
  hasFtypSignature,
  LengthMismatchError,
  peekHead,
} from "./desktopUpload.js";
import {
  deleteFromDrive,
  getOrCreateScreenDockFolder,
  refreshTokensOrThrow,
  shareWithCompanyOrWarn,
  uploadToDrive,
} from "../../services/driveService.js";
import { addTranscodeJob, isQueueAvailable } from "../../utils/queue.js";

const CODE_TTL_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// Google returns the granted scopes as one space-separated string
export function grantsDriveFile(tokens: GoogleTokens): boolean {
  return (tokens.scope ?? "").split(/\s+/).includes(DRIVE_FILE_SCOPE);
}

// 60 s, single use, bound to the challenge and the exact redirect URI
export async function issueAuthorizationCode(input: {
  userId: string;
  codeChallenge: string;
  redirectUri: string;
  driveGranted: boolean;
}): Promise<string> {
  const code = newOpaqueToken();
  await prisma.desktopAuthCode.create({
    data: {
      codeHash: hashToken(code),
      userId: input.userId,
      codeChallenge: input.codeChallenge,
      redirectUri: input.redirectUri,
      driveGranted: input.driveGranted,
      expiresAt: new Date(Date.now() + CODE_TTL_MS),
    },
  });
  return code;
}

// Marks every refresh token in the family, plus a revoked marker row so the
// family stays dead even if its first refresh token is still being created
export async function revokeFamily(familyId: string, userId: string): Promise<void> {
  const now = new Date();
  await prisma.desktopRefreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: now },
  });
  await prisma.desktopRefreshToken.create({ data: revokedMarker(familyId, userId, now) });
}

// The dead row revokeFamily adds; disableUser writes the same rows in bulk
function revokedMarker(familyId: string, userId: string, now: Date) {
  return {
    tokenHash: hashToken(newOpaqueToken()),
    familyId,
    userId,
    expiresAt: now,
    revokedAt: now,
  };
}

export type ExchangeResult =
  | { kind: "invalid-grant" }
  | { kind: "drive-not-granted" }
  | { kind: "company-account-required" }
  | { kind: "account-disabled" }
  | { kind: "issued"; user: User; familyId: string; refreshToken: string };

// authorization_code grant: the code is spent before any other check, so a
// wrong verifier or redirect URI also burns it
export async function exchangeAuthorizationCode(input: {
  code: string;
  codeVerifier: unknown;
  redirectUri: unknown;
}): Promise<ExchangeResult> {
  const codeHash = hashToken(input.code);
  const now = new Date();
  // A new family per sign-in, fixed in the same write that spends the code,
  // so a reuse racing this exchange always knows which family to revoke
  const familyId = randomUUID();

  const claimed = await prisma.desktopAuthCode.updateMany({
    where: { codeHash, usedAt: null },
    data: { usedAt: now, familyId },
  });
  const row = await prisma.desktopAuthCode.findUnique({ where: { codeHash } });

  if (claimed.count === 0) {
    // Reuse revokes whatever the first use issued (RFC 6749 §4.1.2)
    if (row?.usedAt && row.familyId) await revokeFamily(row.familyId, row.userId);
    return { kind: "invalid-grant" };
  }
  if (!row) return { kind: "invalid-grant" };

  // The code stays spent, but a failed exchange issued nothing: drop the
  // family so a later reuse has nothing to revoke
  const refuse = async (result: ExchangeResult): Promise<ExchangeResult> => {
    await prisma.desktopAuthCode.update({
      where: { codeHash },
      data: { familyId: null },
    });
    return result;
  };
  if (row.expiresAt.getTime() <= now.getTime()) return refuse({ kind: "invalid-grant" });
  if (input.redirectUri !== row.redirectUri) return refuse({ kind: "invalid-grant" });
  if (!verifyPkce(input.codeVerifier, row.codeChallenge)) {
    return refuse({ kind: "invalid-grant" });
  }
  if (!row.driveGranted) return refuse({ kind: "drive-not-granted" });

  const user = await prisma.user.findUnique({ where: { id: row.userId } });
  if (!user) return refuse({ kind: "invalid-grant" });
  if (!isCompanyEmail(user.email, env.COMPANY_EMAIL_DOMAINS)) {
    return refuse({ kind: "company-account-required" });
  }
  if (user.disabledAt) return refuse({ kind: "account-disabled" });

  // DEP-5b rotates within this family
  const refreshToken = newOpaqueToken();
  await prisma.desktopRefreshToken.create({
    data: {
      tokenHash: hashToken(refreshToken),
      familyId,
      userId: user.id,
      expiresAt: new Date(now.getTime() + env.DESKTOP_REFRESH_TTL_DAYS * DAY_MS),
    },
  });
  return { kind: "issued", user, familyId, refreshToken };
}

// ─── Refresh rotation and revoke (DEP-5b, DEP-15) ───────────────────────────

// DEP-5a's bearer rule: any revoked row kills the whole family. One row is
// enough, since rotation grows the family by a row per refresh.
async function isFamilyRevoked(familyId: string): Promise<boolean> {
  const revoked = await prisma.desktopRefreshToken.findFirst({
    where: { familyId, revokedAt: { not: null } },
    select: { id: true },
  });
  return revoked !== null;
}

// The bearer rule (auth.ts): no revoked row and at least one unexpired one
async function isFamilyLive(familyId: string): Promise<boolean> {
  const rows = await prisma.desktopRefreshToken.findMany({
    where: { familyId },
    select: { revokedAt: true, expiresAt: true },
  });
  const now = Date.now();
  return (
    !rows.some((r) => r.revokedAt !== null) &&
    rows.some((r) => r.expiresAt.getTime() > now)
  );
}

function withinGrace(rotatedAt: Date, now: Date): boolean {
  return now.getTime() - rotatedAt.getTime() <= env.DESKTOP_ROTATION_GRACE_SECONDS * 1000;
}

// Bounds the Google check so a slow Google never stalls a refresh
const GOOGLE_PROBE_TIMEOUT_MS = 5000;

// Only a refused refresh token counts; a 401 here would mean our own client
// credentials are wrong, which must not end anyone's sign-in
function isInvalidGrant(err: unknown): boolean {
  const e = err as { message?: unknown; response?: { data?: { error?: unknown } } } | null;
  return (
    e?.response?.data?.error === "invalid_grant" ||
    (typeof e?.message === "string" && e.message.includes("invalid_grant"))
  );
}

// DEP-8 safety net: Google revokes a suspended user's tokens, so a refused
// Drive refresh token ends the desktop sign-in. Anything else fails open.
// A fresh Google access token is stored, as the Drive paths do.
async function googleGrantRevoked(
  userId: string,
  tokens: GoogleTokenPair
): Promise<boolean> {
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    const refreshed = await Promise.race([
      refreshTokensOrThrow(tokens.accessToken, tokens.refreshToken, abort.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          // Ends the request itself, not just the wait for it
          abort.abort();
          reject(new Error("Google token check timed out"));
        }, GOOGLE_PROBE_TIMEOUT_MS);
      }),
    ]);
    if (refreshed.updated) {
      await prisma.user.update({
        where: { id: userId },
        data: googleTokenData(userId, refreshed),
      });
    }
    return false;
  } catch (err) {
    if (isInvalidGrant(err)) return true;
    // Error objects from Google may carry tokens; log the message only
    console.warn(
      "Desktop refresh: Google token check failed, issuing anyway:",
      err instanceof Error ? err.message : err
    );
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function googleProbeTokens(user: User): GoogleTokenPair | null {
  const refresh = readGoogleTokenColumn(user.id, "googleRefreshToken", user.googleRefreshToken);
  if (refresh === "undecryptable" || !refresh.value) return null;
  const access = readGoogleTokenColumn(user.id, "googleAccessToken", user.googleAccessToken);
  return {
    accessToken: access === "undecryptable" ? "" : (access.value ?? ""),
    refreshToken: refresh.value,
  };
}

export type RefreshResult =
  | { kind: "invalid-grant" }
  | { kind: "drive-grant-revoked" }
  | { kind: "account-disabled" }
  | {
      kind: "issued";
      user: User;
      familyId: string;
      refreshToken: string;
      // The rotation time; the access token is signed from it, so a grace
      // retry gets the byte-identical pair
      issuedAt: Date;
    };

// refresh_token grant: rotate once, replay the same successor pair within
// the grace window, and treat any later use of a rotated token as theft
export async function refreshDesktopTokens(
  refreshToken: string,
  now: Date = new Date()
): Promise<RefreshResult> {
  const tokenHash = hashToken(refreshToken);
  const row = await prisma.desktopRefreshToken.findUnique({ where: { tokenHash } });
  if (!row) return { kind: "invalid-grant" };
  if (await isFamilyRevoked(row.familyId)) {
    // DEP-8: disabling revoked this family; say why instead
    const owner = await prisma.user.findUnique({
      where: { id: row.userId },
      select: { disabledAt: true },
    });
    return owner?.disabledAt ? { kind: "account-disabled" } : { kind: "invalid-grant" };
  }

  // Reuse detection runs before every other refusal, so a stolen token still
  // kills the family even once it has expired or the user lost access
  if (row.rotatedAt && !withinGrace(row.rotatedAt, now)) {
    await revokeFamily(row.familyId, row.userId);
    return { kind: "invalid-grant" };
  }
  if (row.expiresAt.getTime() <= now.getTime()) return { kind: "invalid-grant" };

  const user = await prisma.user.findUnique({ where: { id: row.userId } });
  if (!user || !isCompanyEmail(user.email, env.COMPANY_EMAIL_DOMAINS)) {
    return { kind: "invalid-grant" };
  }
  // DEP-8: a family that outlived the disable (created mid-disable) ends here
  if (user.disabledAt) return { kind: "account-disabled" };
  // Wins over a grace replay too: the client must re-consent either way
  if (!user.googleRefreshToken) return { kind: "drive-grant-revoked" };

  // Fresh rotations only: a grace replay must stay byte-identical and cheap.
  // The stored Google tokens stay: a refusal can have causes other than a leaver.
  // DEP-7: the probe needs only the refresh token, so it runs even with no
  // (or an unreadable) access token, as before. A refresh token that doesn't
  // decrypt skips it (fail open, as for a Google outage; already logged).
  const probeTokens = row.rotatedAt ? null : googleProbeTokens(user);
  if (probeTokens && (await googleGrantRevoked(user.id, probeTokens))) {
    await revokeFamily(row.familyId, row.userId);
    return { kind: "drive-grant-revoked" };
  }

  const successor = successorRefreshToken(refreshToken);
  let rotatedAt = row.rotatedAt;
  if (!rotatedAt) {
    // Only one caller claims the rotation; its successor row lands in the
    // same transaction, so a claimed rotation always has a successor
    const claimed = await prisma.$transaction(async (tx) => {
      const { count } = await tx.desktopRefreshToken.updateMany({
        where: { id: row.id, rotatedAt: null },
        data: { rotatedAt: now },
      });
      if (count === 0) return false;
      await tx.desktopRefreshToken.create({
        data: {
          tokenHash: hashToken(successor),
          familyId: row.familyId,
          userId: row.userId,
          expiresAt: new Date(now.getTime() + env.DESKTOP_REFRESH_TTL_DAYS * DAY_MS),
        },
      });
      return true;
    });

    if (claimed) {
      rotatedAt = now;
    } else {
      // A concurrent refresh won; answer with its pair
      const current = await prisma.desktopRefreshToken.findUnique({ where: { tokenHash } });
      // Gone (user deleted) → refuse; unrotated (the winner rolled back) → a
      // 500 the client can retry
      if (!current) return { kind: "invalid-grant" };
      if (!current.rotatedAt) throw new Error("Refresh rotation lost without a winner");
      rotatedAt = current.rotatedAt;
    }
  }

  return {
    kind: "issued",
    user,
    familyId: row.familyId,
    refreshToken: successor,
    issuedAt: rotatedAt,
  };
}

// RFC 7009: a known refresh token of any generation ends its whole family;
// unknown or already-revoked tokens are a silent no-op
export async function revokeByRefreshToken(refreshToken: string): Promise<void> {
  const row = await prisma.desktopRefreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
  });
  if (!row) return;
  // Already dead: no further marker rows
  if (await isFamilyRevoked(row.familyId)) return;
  await revokeFamily(row.familyId, row.userId);
}

// ─── Create video with an idempotency key (DEP-9, DEP-14) ───────────────────

export type CreateVideoResult =
  | { kind: "created"; video: Video }
  | { kind: "replayed"; video: Video }
  | { kind: "reused" };

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === "P2002";
}

// The key is stored on the video row, so deleting the video frees the key
// with no extra code (DEP-14). Lookups are scoped to the token's user.
export async function createOrReplayVideo(
  userId: string,
  idempotencyKey: string,
  input: DesktopVideoInput
): Promise<CreateVideoResult> {
  const bodyHash = hashVideoBody(input);
  const where = { userId_idempotencyKey: { userId, idempotencyKey } };

  const answerExisting = (existing: Video): CreateVideoResult =>
    existing.idempotencyBodyHash === bodyHash
      ? { kind: "replayed", video: existing }
      : { kind: "reused" };

  const existing = await prisma.video.findUnique({ where });
  if (existing) return answerExisting(existing);

  try {
    const video = await prisma.video.create({
      data: {
        title: input.title,
        userId,
        originalKey: `originals/${userId}/${randomUUID()}/original.mp4`,
        mimeType: input.mimeType,
        fileSize: BigInt(input.byteSize),
        status: "UPLOADING",
        visibility: input.visibility,
        idempotencyKey,
        idempotencyBodyHash: bodyHash,
      },
    });
    return { kind: "created", video };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // A concurrent first call won; answer from its row
    const winner = await prisma.video.findUnique({ where });
    // Deleted between the two calls: a 500 the client can retry
    if (!winner) throw err;
    return answerExisting(winner);
  }
}

// ─── Upload and status (DEP-10) ─────────────────────────────────────────────

// Only videos this user made through desktop create (they carry a key)
export async function getDesktopVideo(
  userId: string,
  videoId: string
): Promise<Video | null> {
  const video = await prisma.video.findUnique({ where: { id: videoId } });
  if (!video || video.userId !== userId || video.idempotencyKey === null) return null;
  return video;
}

export interface DesktopDriveCredentials {
  accessToken: string;
  refreshToken: string | null;
  driveFolderId: string | null;
}

// Everything the upload needs from Google, so tests never reach it
export interface DesktopDriveStore {
  // null: no Drive tokens. Throws on a refresh failure (invalid_grant).
  getCredentials(userId: string): Promise<DesktopDriveCredentials | null>;
  upload(
    credentials: DesktopDriveCredentials,
    userId: string,
    stream: Readable,
    fileName: string,
    // Aborting must end the Drive request; destroying `stream` alone may not
    signal: AbortSignal
  ): Promise<{ fileId: string }>;
  share(credentials: DesktopDriveCredentials, fileId: string): Promise<void>;
  delete(credentials: DesktopDriveCredentials, fileId: string): Promise<void>;
}

export const driveStore: DesktopDriveStore = {
  async getCredentials(userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        googleAccessToken: true,
        googleRefreshToken: true,
        googleDriveFolder: true,
      },
    });
    const tokens = readGoogleTokens(userId, user);
    if (!user || !tokens) return null;

    // Unlike the web path, a failed refresh must surface (DRIVE_GRANT_REVOKED)
    const { accessToken, refreshToken, updated } = await refreshTokensOrThrow(
      tokens.accessToken,
      tokens.refreshToken
    );
    if (updated) {
      await prisma.user.update({
        where: { id: userId },
        data: googleTokenData(userId, { accessToken, refreshToken }),
      });
    }
    return { accessToken, refreshToken, driveFolderId: user.googleDriveFolder };
  },

  async upload(credentials, userId, stream, fileName, signal) {
    const folderId = await getOrCreateScreenDockFolder(
      credentials.accessToken,
      credentials.refreshToken,
      credentials.driveFolderId
    );
    if (folderId !== credentials.driveFolderId) {
      await prisma.user.update({
        where: { id: userId },
        data: { googleDriveFolder: folderId },
      });
    }
    const result = await uploadToDrive(
      credentials.accessToken,
      credentials.refreshToken,
      stream,
      fileName,
      "video/mp4",
      folderId,
      { signal }
    );
    return { fileId: result.fileId };
  },

  share: (credentials, fileId) =>
    shareWithCompanyOrWarn(credentials.accessToken, credentials.refreshToken, fileId),

  delete: (credentials, fileId) =>
    deleteFromDrive(credentials.accessToken, credentials.refreshToken, fileId),
};

let activeDriveStore: DesktopDriveStore = driveStore;

// Tests swap in a fake; call with no argument to restore the real store
export function setDriveStore(store?: DesktopDriveStore): void {
  activeDriveStore = store ?? driveStore;
}

// The transcode queue is optional (Redis); tests swap in a recorder
type EnqueueTranscode = (payload: {
  videoId: string;
  originalKey: string;
  userId: string;
}) => Promise<unknown>;

const realEnqueueTranscode: EnqueueTranscode = async (payload) => {
  if (!isQueueAvailable()) return;
  try {
    await addTranscodeJob(payload);
  } catch (err) {
    // The video is saved and plays; only the optimizing step is skipped
    console.warn("Transcode job could not be queued for a desktop upload:", err);
  }
};
let enqueueTranscode: EnqueueTranscode = realEnqueueTranscode;

export function setTranscodeEnqueue(fn?: EnqueueTranscode): void {
  enqueueTranscode = fn ?? realEnqueueTranscode;
}

export type UploadOutcome =
  | { kind: "ready"; video: Video }
  | { kind: "not-found" }
  | { kind: "already-ready" }
  | { kind: "rejected"; status: 400 | 413 | 415; code: string; message: string }
  | { kind: "grant-revoked" }
  | { kind: "drive-full" }
  | { kind: "length-mismatch" }
  | { kind: "failed" };

// Best effort: an attempt that fails must not leave its file on Drive, and a
// failed delete must not hide the real answer
async function discardDriveFile(
  store: DesktopDriveStore,
  credentials: DesktopDriveCredentials,
  fileId: string
): Promise<void> {
  try {
    await store.delete(credentials, fileId);
  } catch (err) {
    console.warn(
      "Desktop upload: could not delete an abandoned Drive file:",
      err instanceof Error ? err.message : err
    );
  }
}

// Streams the body to the owner's Drive. Every PUT starts from byte 0; the
// video turns READY only through a compare-and-set on UPLOADING, so a partial
// or losing attempt is never the video's file ("restart replaces").
export async function uploadDesktopVideoFile(input: {
  userId: string;
  videoId: string;
  headers: { "content-type"?: unknown; "content-length"?: unknown };
  body: Readable | undefined;
}): Promise<UploadOutcome> {
  const store = activeDriveStore;
  const { userId, videoId } = input;

  const video = await getDesktopVideo(userId, videoId);
  if (!video) return { kind: "not-found" };
  if (video.status !== "UPLOADING") return { kind: "already-ready" };

  const headers = checkUploadHeaders(input.headers, video.fileSize);
  if (!headers.ok) return { kind: "rejected", ...headers };

  const credentials = await store.getCredentials(userId).catch((err) => {
    if (classifyDriveError(err) === "grant-revoked") return "revoked" as const;
    throw err;
  });
  if (credentials === "revoked" || credentials === null) return { kind: "grant-revoked" };

  const body = input.body;
  if (!body) return { kind: "length-mismatch" };

  const abort = new AbortController();
  let sourceFailed = false;
  // A stalled client ends the upload instead of holding it open forever
  const idle = createIdleTimer(() => {
    sourceFailed = true;
    body.destroy(new LengthMismatchError());
    abort.abort();
  });
  // The request body ending any way but cleanly means the client's side failed
  body.on("error", () => (sourceFailed = true));
  body.once("close", () => {
    if (!body.readableEnded) sourceFailed = true;
  });

  try {
    const peek = await peekHead(body, 8, idle.touch);
    if (peek.reason === "aborted") return { kind: "length-mismatch" };
    if (!hasFtypSignature(peek.head)) {
      // A body that ended short of its declared length is a mismatch, not a bad type
      if (peek.reason === "ended" && peek.head.length !== headers.contentLength) {
        return { kind: "length-mismatch" };
      }
      return {
        kind: "rejected",
        status: 415,
        code: "UNSUPPORTED_MEDIA",
        message: "Not an MP4 file",
      };
    }

    const counter = createByteCounter(headers.contentLength, idle.touch);
    let sourceError: Error | null = null;
    let settlePipeline!: () => void;
    const pipelineDone = new Promise<void>((resolve) => (settlePipeline = resolve));
    // pipeline destroys the counter if the client drops; the abort is what
    // ends the Drive request, which reads the counter through pipe()
    pipeline(body, counter.stream, (err) => {
      if (err) {
        sourceError = err;
        abort.abort();
      }
      settlePipeline();
    });

    const fileName = `${video.title.replace(/[^\p{L}\p{N}\s\-_]/gu, "").trim() || "recording"}-${video.id.slice(0, 8)}.mp4`;
    let fileId: string | null = null;
    let uploadError: unknown = null;
    try {
      fileId = (
        await store.upload(credentials, userId, counter.stream, fileName, abort.signal)
      ).fileId;
    } catch (err) {
      uploadError = err;
    }

    if (uploadError !== null) {
      // Decide before tearing the body down ourselves, which also looks like a drop
      const sourceDied =
        sourceFailed ||
        sourceError !== null ||
        uploadError instanceof LengthMismatchError ||
        counter.received() > headers.contentLength;
      body.destroy();
      abort.abort();
      if (sourceDied) return { kind: "length-mismatch" };
      const kind = classifyDriveError(uploadError);
      if (kind === "grant-revoked") return { kind: "grant-revoked" };
      if (kind === "drive-full") return { kind: "drive-full" };
      console.error(
        "Desktop upload to Drive failed:",
        uploadError instanceof Error ? uploadError.message : uploadError
      );
      return { kind: "failed" };
    }

    // The pipeline callback can land after the upload settles; bounded so it can't hang
    let waitTimer: NodeJS.Timeout | undefined;
    await Promise.race([
      pipelineDone,
      new Promise<void>((resolve) => (waitTimer = setTimeout(resolve, 1000))),
    ]);
    clearTimeout(waitTimer);

    // A dropped, short or overlong body wins over whatever Drive made of it
    if (sourceError !== null || counter.received() !== headers.contentLength) {
      if (fileId) await discardDriveFile(store, credentials, fileId);
      return { kind: "length-mismatch" };
    }
    if (fileId === null) return { kind: "failed" };

    return await finishUpload(store, credentials, video, userId, fileId);
  } finally {
    idle.stop();
  }
}

async function finishUpload(
  store: DesktopDriveStore,
  credentials: DesktopDriveCredentials,
  video: Video,
  userId: string,
  fileId: string
): Promise<UploadOutcome> {
  // Domain sharing failing leaves the file owner-only; it never fails the upload
  await store.share(credentials, fileId);

  let claimed: { count: number };
  try {
    claimed = await prisma.video.updateMany({
      where: { id: video.id, status: "UPLOADING" },
      data: {
        originalKey: `gdrive:${fileId}`,
        processedKey: `gdrive:${fileId}`,
        mimeType: "video/mp4",
        status: "READY",
        uploadProgress: 100,
      },
    });
  } catch (err) {
    // The file is not the video's: don't leave it behind
    await discardDriveFile(store, credentials, fileId);
    throw err;
  }
  if (claimed.count === 0) {
    // Another PUT won (or the video was deleted): this file is surplus
    await discardDriveFile(store, credentials, fileId);
    const current = await prisma.video.findUnique({ where: { id: video.id } });
    return current ? { kind: "already-ready" } : { kind: "not-found" };
  }

  // Optimize in the background; the video already plays as stored
  try {
    await enqueueTranscode({
      videoId: video.id,
      originalKey: `gdrive:${fileId}`,
      userId,
    });
  } catch (err) {
    console.warn(
      "Desktop upload: could not queue the transcode job:",
      err instanceof Error ? err.message : err
    );
  }
  return { kind: "ready", video };
}

// ─── Open code (DEP-6) ──────────────────────────────────────────────────────

export const OPEN_CODE_TTL_SECONDS = 60;

// Single use, 60 s, bound to the caller and one of their desktop videos.
// null: not a video this user made on desktop.
export async function mintOpenCode(
  userId: string,
  videoId: string,
  familyId: string
): Promise<{ code: string; expiresIn: number } | null> {
  const video = await getDesktopVideo(userId, videoId);
  if (!video) return null;
  const code = newOpaqueToken();
  await prisma.desktopOpenCode.create({
    data: {
      codeHash: hashToken(code),
      userId,
      videoId: video.id,
      familyId,
      expiresAt: new Date(Date.now() + OPEN_CODE_TTL_SECONDS * 1000),
    },
  });
  return { code, expiresIn: OPEN_CODE_TTL_SECONDS };
}

export type OpenCodeExchange =
  | { kind: "invalid" }
  | { kind: "company-account-required" }
  | { kind: "ok"; user: User; videoId: string };

// The code is spent by one write that also checks the expiry, before any
// other check, so a refused exchange still burns it and a race has one winner
export async function exchangeOpenCode(code: string): Promise<OpenCodeExchange> {
  const codeHash = hashToken(code);
  const claimed = await prisma.desktopOpenCode.updateMany({
    where: { codeHash, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (claimed.count === 0) return { kind: "invalid" };

  const row = await prisma.desktopOpenCode.findUnique({
    where: { codeHash },
    include: { user: true },
  });
  if (!row) return { kind: "invalid" };
  if (!isCompanyEmail(row.user.email, env.COMPANY_EMAIL_DOMAINS)) {
    return { kind: "company-account-required" };
  }
  // DEP-8: a disabled user, or a desktop sign-in ended since the mint, gets
  // the same answer as a spent code. Codes minted before DEP-8 have no family
  // and skip the family check.
  if (row.user.disabledAt) return { kind: "invalid" };
  if (row.familyId && !(await isFamilyLive(row.familyId))) return { kind: "invalid" };
  return { kind: "ok", user: row.user, videoId: row.videoId };
}

// ─── Leaver revocation (DEP-8) ──────────────────────────────────────────────

export interface DisableSummary {
  disabledAt: Date;
  alreadyDisabled: boolean;
  familiesRevoked: number;
  openCodesBurned: number;
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

// Ends every live desktop sign-in of the user and burns every unused Open
// Code (leaver revocation, password change, "sign out of other devices")
async function revokeDesktopSessions(
  tx: Tx,
  userId: string,
  now: Date
): Promise<{ familiesRevoked: number; openCodesBurned: number }> {
  // Live = the bearer rule: no revoked row, at least one unexpired row
  const rows = await tx.desktopRefreshToken.findMany({
    where: { userId },
    select: { familyId: true, revokedAt: true, expiresAt: true },
  });
  const families = new Map<string, { revoked: boolean; unexpired: boolean }>();
  for (const r of rows) {
    const f = families.get(r.familyId) ?? { revoked: false, unexpired: false };
    if (r.revokedAt !== null) f.revoked = true;
    if (r.expiresAt.getTime() > now.getTime()) f.unexpired = true;
    families.set(r.familyId, f);
  }
  const live = [...families]
    .filter(([, f]) => !f.revoked && f.unexpired)
    .map(([familyId]) => familyId);
  // In bulk, so hundreds of families still fit one short transaction: the
  // same effect as revokeFamily on each
  if (live.length > 0) {
    await tx.desktopRefreshToken.updateMany({
      where: { familyId: { in: live }, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.desktopRefreshToken.createMany({
      data: live.map((familyId) => revokedMarker(familyId, userId, now)),
    });
  }

  const burned = await tx.desktopOpenCode.updateMany({
    where: { userId, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });

  return { familiesRevoked: live.length, openCodesBurned: burned.count };
}

// Every web session issued before now is refused (lib/accountStatus.ts) and
// every desktop sign-in ends. Returns the moment sessions were revoked; a
// web token signed after this call stays valid.
export async function endAllSessions(userId: string): Promise<Date> {
  // On a whole second: a JWT's iat has second precision (isTokenRevoked)
  const revokedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { sessionsRevokedAt: revokedAt },
    });
    await revokeDesktopSessions(tx, userId, new Date());
  });
  forgetUserStatus(userId);
  return revokedAt;
}

// One transaction: mark the user, end every live desktop sign-in and burn
// every unused Open Code. Web JWTs die through isUserDisabled.
export async function disableUser(userId: string): Promise<DisableSummary> {
  const summary = await prisma.$transaction(async (tx) => {
    const now = new Date();
    // An existing disabledAt is kept, so the first disable time survives
    const { count } = await tx.user.updateMany({
      where: { id: userId, disabledAt: null },
      data: { disabledAt: now },
    });
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { disabledAt: true },
    });
    if (!user?.disabledAt) throw new Error(`No such user: ${userId}`);

    const ended = await revokeDesktopSessions(tx, userId, now);

    return {
      disabledAt: user.disabledAt,
      alreadyDisabled: count === 0,
      familiesRevoked: ended.familiesRevoked,
      openCodesBurned: ended.openCodesBurned,
    };
  });
  forgetUserStatus(userId);
  return summary;
}

// Clears the mark only: revoked families and burned codes stay dead, so the
// user signs in again. Returns false for an unknown user.
export async function enableUser(userId: string): Promise<boolean> {
  const { count } = await prisma.user.updateMany({
    where: { id: userId },
    data: { disabledAt: null },
  });
  forgetUserStatus(userId);
  return count > 0;
}
