import { randomUUID } from "node:crypto";
import {
  sniffVideo,
  SIGNATURE_BYTES,
  VIDEO_EXTENSION,
  type VideoType,
} from "../../lib/fileSignature.js";
import type { FastifyBaseLogger } from "fastify";
import { Prisma, type Video } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type {
  Pagination,
  UserPayload,
  VideoListResponse,
  VideoResponse,
} from "../../types/index.js";
import { generateSignedUrl } from "../../utils/cloudfront.js";
import {
  deleteFromS3,
  deleteS3Prefix,
  getS3ObjectText,
  readS3Head,
  uploadToS3,
} from "../../utils/s3.js";
import { addTranscodeJob, isQueueAvailable } from "../../utils/queue.js";
import { serverBaseUrl } from "../../utils/request.js";
import { forgetVideoDriveFiles, getDriveCredentials } from "../drive/drive.service.js";
import { s3Configured } from "../../config/aws.js";
import { newVideoVisibility } from "../../lib/defaultVisibility.js";
import {
  getOrCreateScreenDockFolder,
  shareWithCompanyOrWarn,
  uploadToDrive,
} from "../../services/driveService.js";
import { currentWorkspaceId } from "../../lib/workspaceAccess.js";
import {
  createMultipartUpload,
  getPresignedUploadUrl,
  completeMultipartUpload,
  uploadPart,
  generateS3Key,
  generateHLSSegmentKey,
} from "../../services/uploadService.js";
import { formatVideo, videoInclude } from "./videos.formatter.js";
import type {
  VideoListInput,
  VideoUpdateInput,
  VideoUploadInput,
} from "./videos.schemas.js";

const videoMutationInclude = {
  user: { select: { id: true, name: true, avatar: true } },
  transcription: true,
  comments: {
    where: { parentId: null },
    include: {
      user: { select: { id: true, name: true, avatar: true } },
      replies: {
        include: {
          user: { select: { id: true, name: true, avatar: true } },
        },
      },
    },
  },
} satisfies Prisma.VideoInclude;

const PLAYLIST_CACHE_TTL_MS = 60_000;
const playlistCache = new Map<string, { content: string; expiresAt: number }>();

async function getCachedPlaylist(key: string): Promise<string> {
  const cached = playlistCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.content;
  }
  const content = await getS3ObjectText(key);
  playlistCache.set(key, {
    content,
    expiresAt: Date.now() + PLAYLIST_CACHE_TTL_MS,
  });
  return content;
}

async function paginateVideos(
  where: Prisma.VideoWhereInput,
  params: VideoListInput,
  authToken?: string
): Promise<VideoListResponse> {
  const { page, limit, sortBy, sortOrder } = params;

  const [videos, total] = await Promise.all([
    prisma.video.findMany({
      where,
      include: videoInclude,
      orderBy: { [sortBy]: sortOrder },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.video.count({ where }),
  ]);

  const pagination: Pagination = {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  };

  return {
    videos: await Promise.all(
      videos.map((video) => formatVideo(video))
    ),
    pagination,
  };
}

export async function listUserVideos(
  userId: string,
  params: VideoListInput,
  authToken?: string
): Promise<VideoListResponse> {
  const { folderId, status, search } = params;

  const where: Prisma.VideoWhereInput = { userId };

  if (folderId) {
    where.folderId = folderId;
  }

  if (status) {
    where.status = status;
  }

  if (search) {
    where.OR = [
      { title: { contains: search, mode: "insensitive" } },
      { description: { contains: search, mode: "insensitive" } },
    ];
  }

  return paginateVideos(where, params, authToken);
}

export async function listSharedVideos(
  user: UserPayload,
  params: VideoListInput,
  authToken?: string
): Promise<VideoListResponse> {
  const { search } = params;

  // Scoped to the viewer's current workspace (database, not JWT), which is
  // also what the access rule needs for WORKSPACE videos
  const workspaceId = await currentWorkspaceId(user.id);
  if (!workspaceId) {
    return paginateVideos({ id: { in: [] } }, params, authToken);
  }

  const where: Prisma.VideoWhereInput = {
    userId: { not: user.id },
    status: "READY",
    OR: [{ visibility: "WORKSPACE" }, { visibility: "ANYONE_WITH_LINK" }],
    user: { workspaceId },
  };

  if (search) {
    where.AND = [
      {
        OR: [
          { title: { contains: search, mode: "insensitive" } },
          { description: { contains: search, mode: "insensitive" } },
        ],
      },
    ];
  }

  return paginateVideos(where, params, authToken);
}

export async function getVideoWithRelations(id: string) {
  return prisma.video.findUnique({
    where: { id },
    include: videoInclude,
  });
}

export async function findVideoRecord(id: string): Promise<Video | null> {
  return prisma.video.findUnique({ where: { id } });
}

export async function createVideoRecord(
  userId: string,
  input: VideoUploadInput,
  authToken?: string
): Promise<VideoResponse> {
  const { title, description, folderId, mimeType, fileSize } = input;

  // A placeholder under the owner's own prefix; the upload replaces it with
  // the real S3 key or Drive file. It is never taken from the client
  const resolvedOriginalKey = `originals/${userId}/${randomUUID()}/original.webm`;

  // A new video starts with its owner's own choice (Settings → Sharing)
  const owner = await prisma.user.findUnique({
    where: { id: userId },
    select: { defaultVisibility: true },
  });

  const video = await prisma.video.create({
    data: {
      title,
      description,
      userId,
      folderId,
      visibility: newVideoVisibility(owner?.defaultVisibility),
      originalKey: resolvedOriginalKey,
      mimeType,
      fileSize: fileSize ? BigInt(fileSize) : null,
      status: "UPLOADING",
    },
    include: videoMutationInclude,
  });

  return formatVideo(video);
}

// `contentType` is already one of the allowed video types: the key's
// extension comes from it, never from the client's file name
export async function initiateVideoUpload(
  userId: string,
  videoId: string,
  contentType: VideoType
): Promise<{ uploadId: string; key: string }> {
  const s3Key = generateS3Key(userId, videoId, `recording.${VIDEO_EXTENSION[contentType]}`);
  const result = await createMultipartUpload(s3Key, contentType);

  await prisma.video.update({
    where: { id: videoId },
    data: { originalKey: s3Key },
  });

  return { uploadId: result.uploadId, key: result.key };
}

export async function presignUploadPart(
  key: string,
  uploadId: string,
  partNumber: number
): Promise<string> {
  return getPresignedUploadUrl(key, uploadId, partNumber);
}

export async function uploadVideoPart(
  key: string,
  uploadId: string,
  partNumber: number,
  body: Buffer
): Promise<string> {
  return uploadPart(key, uploadId, partNumber, body);
}

export async function completeVideoUpload(params: {
  videoId: string;
  userId: string;
  key: string;
  uploadId: string;
  parts: Array<{ PartNumber: number; ETag: string }>;
  duration?: number;
  fileSize?: number;
}): Promise<{ ok: boolean }> {
  const { videoId, userId, key, uploadId, parts, duration, fileSize } = params;

  await completeMultipartUpload(key, uploadId, parts);

  // The browser uploaded straight to S3: check the bytes before the file is
  // ever served. Not a WebM or MP4 → deleted, and the video FAILED.
  if (!sniffVideo(await readS3Head(key, SIGNATURE_BYTES))) {
    await deleteFromS3(key).catch(() => undefined);
    await prisma.video.update({
      where: { id: videoId },
      data: { status: "FAILED", uploadProgress: 0 },
    });
    return { ok: false };
  }

  if (isQueueAvailable()) {
    // Transcode to compressed HLS renditions for streaming playback
    await prisma.video.update({
      where: { id: videoId },
      data: {
        uploadProgress: 100,
        status: "PROCESSING",
        ...(duration ? { duration } : {}),
        ...(fileSize ? { fileSize: BigInt(fileSize) } : {}),
      },
    });

    try {
      const jobId = await addTranscodeJob({
        videoId,
        originalKey: key,
        userId,
      });
      if (jobId) return { ok: true };
    } catch (err) {
      console.warn("Transcode job could not be queued; serving the original:", err);
    }
  }

  // No Redis, or the job could not be queued — serve the original file
  // directly, so the video is never left "Processing" with nothing working on it
  await prisma.video.update({
    where: { id: videoId },
    data: {
      uploadProgress: 100,
      status: "READY",
      processedKey: key,
      ...(duration ? { duration } : {}),
      ...(fileSize ? { fileSize: BigInt(fileSize) } : {}),
    },
  });
  return { ok: true };
}

export async function getPlaylistContent(
  ownerId: string,
  videoId: string,
  file: string
): Promise<string> {
  return getCachedPlaylist(generateHLSSegmentKey(ownerId, videoId, file));
}

export async function rewriteHlsPlaylist(
  video: { id: string; userId: string },
  playlist: string,
  authQuery: string
): Promise<string> {
  const serverUrl = serverBaseUrl();

  const rewrittenLines = await Promise.all(
    playlist.split("\n").map(async (line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        return line;
      }
      if (trimmed.endsWith(".m3u8")) {
        return `${serverUrl}/api/videos/${video.id}/hls/${trimmed}?${authQuery}`;
      }
      return generateSignedUrl(
        generateHLSSegmentKey(video.userId, video.id, trimmed),
        7200
      );
    })
  );

  return rewrittenLines.join("\n");
}

export type ThumbnailOutcome =
  | { saved: true }
  // The background worker makes the thumbnail for this video
  | { saved: false; reason: "WORKER" }
  // Nowhere to put it: no S3, and the video is not on a connected Drive
  | { saved: false; reason: "NO_STORAGE" };

type ThumbnailVideo = Pick<Video, "id" | "userId" | "title" | "originalKey">;

const IMAGE_EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

// Returns the new Drive file id, or null when the owner has no Drive connected
async function saveThumbnailToDrive(
  video: ThumbnailVideo,
  buffer: Buffer,
  contentType: string
): Promise<string | null> {
  const credentials = await getDriveCredentials(video.userId);
  if (!credentials) return null;

  const folderId = await getOrCreateScreenDockFolder(
    credentials.accessToken,
    credentials.refreshToken,
    credentials.driveFolderId
  );
  const safeTitle =
    video.title.replace(/[^a-zA-Z0-9\s\-_]/g, "").trim() || "recording";
  const upload = await uploadToDrive(
    credentials.accessToken,
    credentials.refreshToken,
    buffer,
    `${safeTitle}-${video.id.slice(0, 8)}-thumb.${IMAGE_EXTENSION[contentType] ?? "jpg"}`,
    contentType,
    folderId
  );
  await shareWithCompanyOrWarn(
    credentials.accessToken,
    credentials.refreshToken,
    upload.fileId
  );
  return upload.fileId;
}

const defaultThumbnailDeps = {
  workerMakesThumbnails: isQueueAvailable,
  saveToDrive: saveThumbnailToDrive,
};
let thumbnailDeps = defaultThumbnailDeps;

/** Tests swap the queue check and the Drive call; no argument restores them. */
export function setThumbnailDeps(
  fake: Partial<typeof defaultThumbnailDeps> = {}
): void {
  thumbnailDeps = { ...defaultThumbnailDeps, ...fake };
}

/**
 * Keep the thumbnail the browser made, next to the video it belongs to:
 * on the owner's Google Drive for a Drive video, in S3 otherwise.
 */
export async function saveVideoThumbnail(
  video: ThumbnailVideo,
  buffer: Buffer,
  contentType: string
): Promise<ThumbnailOutcome> {
  if (video.originalKey.startsWith("gdrive:")) {
    // With a queue, the worker cuts a thumbnail from the video itself;
    // a second one here would only leave a stray file on the Drive
    if (thumbnailDeps.workerMakesThumbnails()) {
      return { saved: false, reason: "WORKER" };
    }

    const fileId = await thumbnailDeps.saveToDrive(video, buffer, contentType);
    if (!fileId) return { saved: false, reason: "NO_STORAGE" };

    await prisma.video.update({
      where: { id: video.id },
      data: { thumbnailKey: `gdrive:${fileId}` },
    });
    return { saved: true };
  }

  if (!s3Configured) return { saved: false, reason: "NO_STORAGE" };

  const thumbnailKey = `thumbnails/${video.userId}/${video.id}/thumb.jpg`;
  await uploadToS3(thumbnailKey, buffer, contentType);

  await prisma.video.update({
    where: { id: video.id },
    data: { thumbnailKey },
  });

  return { saved: true };
}

export async function updateVideoRecord(
  id: string,
  data: VideoUpdateInput,
  authToken?: string
): Promise<VideoResponse> {
  const video = await prisma.video.update({
    where: { id },
    data,
    include: videoMutationInclude,
  });

  return formatVideo(video);
}

export async function deleteVideoWithAssets(
  video: Video,
  log: FastifyBaseLogger
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.comment.deleteMany({ where: { videoId: video.id } });
    await tx.reaction.deleteMany({ where: { videoId: video.id } });
    await tx.videoView.deleteMany({ where: { videoId: video.id } });
    await tx.transcription.deleteMany({ where: { videoId: video.id } });
    await tx.video.delete({ where: { id: video.id } });
  });

  // A deleted video must stop playing right away, including from the media cache
  forgetVideoDriveFiles(video);

  // Drive files stay in their owner's Drive; only S3 objects are removed here
  if (!s3Configured) return;

  // The uploaded file sits in the owner's own "originals" folder; a key
  // anywhere else (an old row, or one that points at someone else's file) is
  // never deleted
  const ownOriginal =
    video.originalKey?.startsWith(`originals/${video.userId}/`) === true
      ? video.originalKey
      : null;

  // Everything else the video has in S3 sits under these two prefixes: the
  // playlists and their segments, the sprite, the audio and the thumbnails.
  // Deleting by prefix leaves no pieces behind, and never touches a key
  // outside the owner's own video
  try {
    if (ownOriginal) await deleteFromS3(ownOriginal);
    await deleteS3Prefix(`videos/${video.userId}/${video.id}/`);
    await deleteS3Prefix(`thumbnails/${video.userId}/${video.id}/`);
  } catch (err) {
    log.warn(err as Error, `Failed to clean up S3 objects for video ${video.id}`);
  }
}

export async function recordViewHeartbeat(params: {
  videoId: string;
  userId: string | null;
  watchedSeconds: number;
  completionRate: number;
  ipAddress: string;
  userAgent: string | null;
}): Promise<void> {
  const { videoId, userId, watchedSeconds, completionRate, ipAddress, userAgent } =
    params;

  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);

  // One view per viewer in five minutes. Signed-out viewers have no id, so
  // they are told apart by address and browser: two people are two views
  const existingView = await prisma.videoView.findFirst({
    where: {
      videoId,
      userId,
      ...(userId === null ? { ipAddress, userAgent } : {}),
      createdAt: { gte: fiveMinutesAgo },
    },
    orderBy: { createdAt: "desc" },
  });

  if (existingView) {
    await prisma.videoView.update({
      where: { id: existingView.id },
      data: {
        watchedSeconds: Math.max(existingView.watchedSeconds, watchedSeconds),
        completionRate: Math.max(existingView.completionRate, completionRate),
      },
    });
  } else {
    await prisma.videoView.create({
      data: {
        videoId,
        userId,
        watchedSeconds,
        completionRate,
        ipAddress,
        userAgent,
      },
    });

    await prisma.video.update({
      where: { id: videoId },
      data: { viewCount: { increment: 1 } },
    });
  }
}
