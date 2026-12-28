import type { Readable } from "node:stream";
import { VIDEO_EXTENSION, type VideoType } from "../../lib/fileSignature.js";
import type { Video } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import {
  uploadToDrive,
  getOrCreateScreenDockFolder,
  shareWithCompanyOrWarn,
  refreshTokensIfNeeded,
} from "../../services/driveService.js";
import { addTranscodeJob, isQueueAvailable } from "../../utils/queue.js";
import { googleTokenData, readGoogleTokens } from "../../lib/googleTokens.js";
import { removeCachedMedia } from "../../services/mediaCache.js";

export interface DriveCredentials {
  accessToken: string;
  refreshToken: string | null;
  driveFolderId: string | null;
}

// No Drive file id or Drive URL leaves the server (DEP-4); the web app
// reads playback URLs from the video API, which signs them
export interface DriveUploadOutcome {
  videoId: string;
  status: "READY";
}

// Seeking fires a new Range request per jump — cache the resolved token so
// each seek skips the DB lookups and token-refresh round trip
const STREAM_TOKEN_TTL_MS = 10 * 60 * 1000;
const streamTokenCache = new Map<
  string,
  { accessToken: string; expiresAt: number }
>();

// A video that references a Drive file, with what its access depends on
export interface DriveFileVideo {
  id: string;
  userId: string;
  visibility: string;
  password: string | null;
}

const driveFileVideoSelect = {
  id: true,
  userId: true,
  visibility: true,
  password: true,
} as const;

// A player sends one request per seek: remember the lookup briefly. Short,
// so a change of visibility or password is felt at once (share settings
// also clear it); only found files are remembered.
const FILE_VIDEOS_TTL_MS = 5000;
const fileVideosCache = new Map<
  string,
  { videos: DriveFileVideo[]; expiresAt: number }
>();

// The fileId may belong to the video itself (original or processed), its
// thumbnail, or its preview sprite sheet.
export async function findDriveFileVideos(
  fileId: string
): Promise<DriveFileVideo[]> {
  const cached = fileVideosCache.get(fileId);
  if (cached && cached.expiresAt > Date.now()) return cached.videos;
  const generation = generationOf(fileId);

  const driveKey = `gdrive:${fileId}`;
  const [byKey, bySprite] = await Promise.all([
    prisma.video.findMany({
      where: {
        OR: [
          { originalKey: driveKey },
          { processedKey: driveKey },
          { thumbnailKey: driveKey },
        ],
      },
      select: driveFileVideoSelect,
      take: 5,
    }),
    prisma.video.findMany({
      where: { previewSprite: { path: ["key"], equals: driveKey } },
      select: driveFileVideoSelect,
      take: 5,
    }),
  ]);

  const videos = [...byKey, ...bySprite];
  // Not kept when the file was forgotten while this lookup ran
  if (videos.length > 0 && generation === generationOf(fileId)) {
    fileVideosCache.set(fileId, {
      videos,
      expiresAt: Date.now() + FILE_VIDEOS_TTL_MS,
    });
  }
  return videos;
}

// Returns the owner's user id, or null when no video references the file —
// or when videos of more than one owner do (ambiguous: never pick one
// owner's token arbitrarily).
export async function findDriveFileOwnerId(
  fileId: string
): Promise<string | null> {
  return singleOwnerId(await findDriveFileVideos(fileId));
}

export function singleOwnerId(
  rows: ReadonlyArray<{ userId: string }>
): string | null {
  const owners = new Set(rows.map((row) => row.userId));
  return owners.size === 1 ? [...owners][0]! : null;
}

export type StreamAccess =
  | { found: false }
  // cacheable: false when the file was forgotten while this lookup ran
  | { found: true; accessToken: string | null; cacheable: boolean };

// Bumped by forgetDriveFile; a lookup that started before the bump must not
// re-populate the token cache or warm the media cache
const forgetGenerations = new Map<string, number>();
const generationOf = (fileId: string) => forgetGenerations.get(fileId) ?? 0;

// Unknown fileIds are reported before any Drive call. A null token means the
// owner has no stored Drive token (anonymous Drive fetch fallback).
export async function resolveStreamAccess(
  fileId: string
): Promise<StreamAccess> {
  const cached = streamTokenCache.get(fileId);
  if (cached && cached.expiresAt > Date.now()) {
    return { found: true, accessToken: cached.accessToken, cacheable: true };
  }
  const generation = generationOf(fileId);

  const ownerId = await findDriveFileOwnerId(fileId);
  if (!ownerId) return { found: false };

  const owner = await prisma.user.findUnique({
    where: { id: ownerId },
    select: { googleAccessToken: true, googleRefreshToken: true },
  });

  const tokens = readGoogleTokens(ownerId, owner);
  if (!tokens) {
    return { found: true, accessToken: null, cacheable: generation === generationOf(fileId) };
  }

  const refreshed = await refreshTokensIfNeeded(
    tokens.accessToken,
    tokens.refreshToken
  );

  if (refreshed.updated) {
    await prisma.user.update({
      where: { id: ownerId },
      data: googleTokenData(ownerId, refreshed),
    });
  }

  if (generation !== generationOf(fileId)) {
    return { found: true, accessToken: refreshed.accessToken, cacheable: false };
  }
  streamTokenCache.set(fileId, {
    accessToken: refreshed.accessToken,
    expiresAt: Date.now() + STREAM_TOKEN_TTL_MS,
  });

  return { found: true, accessToken: refreshed.accessToken, cacheable: true };
}

/**
 * Stop serving a Drive file: drop its cached stream token and its cached
 * media, so a deleted or replaced video can't keep playing from cache.
 */
export function forgetDriveFile(fileId: string): void {
  forgetGenerations.set(fileId, generationOf(fileId) + 1);
  streamTokenCache.delete(fileId);
  fileVideosCache.delete(fileId);
  removeCachedMedia(fileId);
}

/**
 * A video's access settings changed: links signed under the old settings
 * must stop on the very next request, not when the short lookup cache ends.
 */
export function forgetVideoAccess(
  video: Pick<Video, "originalKey" | "processedKey" | "thumbnailKey" | "previewSprite">
): void {
  const spriteKey = (video.previewSprite as { key?: string } | null)?.key;
  for (const key of [video.originalKey, video.processedKey, video.thumbnailKey, spriteKey]) {
    if (key?.startsWith("gdrive:")) {
      fileVideosCache.delete(key.slice("gdrive:".length));
    }
  }
}

/** forgetDriveFile for every Drive asset of a video (video, thumbnail, sprite). */
export function forgetVideoDriveFiles(
  video: Pick<Video, "originalKey" | "processedKey" | "thumbnailKey" | "previewSprite">
): void {
  const spriteKey = (video.previewSprite as { key?: string } | null)?.key;
  for (const key of [video.originalKey, video.processedKey, video.thumbnailKey, spriteKey]) {
    if (key?.startsWith("gdrive:")) {
      forgetDriveFile(key.slice("gdrive:".length));
    }
  }
}

export async function findDriveVideo(videoId: string): Promise<Video | null> {
  return prisma.video.findUnique({ where: { id: videoId } });
}

export async function getDriveCredentials(
  userId: string
): Promise<DriveCredentials | null> {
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

  const { accessToken, refreshToken, updated } = await refreshTokensIfNeeded(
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
}

const defaultDriveUploadDeps = {
  getFolder: getOrCreateScreenDockFolder,
  upload: uploadToDrive,
  share: shareWithCompanyOrWarn,
};
let driveUploadDeps = defaultDriveUploadDeps;

/** Tests swap the Google calls; no argument restores the real ones. */
export function setDriveUploadDeps(
  fake: Partial<typeof defaultDriveUploadDeps> = {}
): void {
  driveUploadDeps = { ...defaultDriveUploadDeps, ...fake };
}

export async function uploadVideoStreamToDrive(params: {
  video: Video;
  userId: string;
  fileStream: Readable;
  getReceivedBytes: () => number;
  uploadedMimeType: VideoType;
  durationValue: number;
  credentials: DriveCredentials;
  // Aborted when the incoming upload breaks: ends the request to Drive
  signal?: AbortSignal;
}): Promise<DriveUploadOutcome> {
  const {
    video,
    userId,
    fileStream,
    getReceivedBytes,
    uploadedMimeType,
    durationValue,
    credentials,
    signal,
  } = params;

  const folderId = await driveUploadDeps.getFolder(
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

  const fileName = `${video.title.replace(/[^a-zA-Z0-9\s-_]/g, "").trim() || "recording"}-${video.id.slice(0, 8)}.${VIDEO_EXTENSION[uploadedMimeType]}`;
  const mimeType = uploadedMimeType;

  const result = await driveUploadDeps.upload(
    credentials.accessToken,
    credentials.refreshToken,
    fileStream,
    fileName,
    mimeType,
    folderId,
    signal ? { signal } : undefined
  );

  await driveUploadDeps.share(
    credentials.accessToken,
    credentials.refreshToken,
    result.fileId
  );

  await prisma.video.update({
    where: { id: video.id },
    data: {
      originalKey: `gdrive:${result.fileId}`,
      processedKey: `gdrive:${result.fileId}`,
      status: "READY",
      uploadProgress: 100,
      fileSize: BigInt(getReceivedBytes()),
      ...(Number.isFinite(durationValue) && durationValue > 0
        ? { duration: Math.round(durationValue) }
        : {}),
    },
  });

  // Optimize in the background: compress to a streamable MP4 on Drive.
  // The video is already READY and playable as-is.
  if (isQueueAvailable()) {
    try {
      await addTranscodeJob({
        videoId: video.id,
        originalKey: `gdrive:${result.fileId}`,
        userId,
      });
    } catch (err) {
      // The video is saved and plays; only the optimizing step is skipped
      console.warn("Transcode job could not be queued for a Drive video:", err);
    }
  }

  return { videoId: video.id, status: "READY" };
}
