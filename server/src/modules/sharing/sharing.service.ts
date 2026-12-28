import bcrypt from "bcryptjs";
import type { Visibility } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type {
  ShareSettings,
  SharePreview,
  VideoResponse,
  TranscriptionSegment,
  ChapterMarker,
} from "../../types/index.js";
import {
  generateThumbnailUrl,
  generatePlaybackUrl,
} from "../../utils/cloudfront.js";
import { serverBaseUrl } from "../../utils/request.js";
import { signDriveStreamUrl, signHlsShareQuery } from "../../lib/streamUrl.js";
import { env } from "../../config/env.js";
import { forgetVideoAccess, forgetVideoDriveFiles } from "../drive/drive.service.js";
import {
  videoInclude,
  resolvePreviewSprite,
  type VideoWithRelations,
} from "../videos/videos.formatter.js";

export async function findVideoShareInfo(id: string) {
  return prisma.video.findUnique({
    where: { id },
    select: {
      id: true,
      userId: true,
      visibility: true,
      password: true,
      shareId: true,
    },
  });
}

export async function findVideoById(id: string) {
  return prisma.video.findUnique({ where: { id } });
}

export function toShareSettings(video: {
  visibility: Visibility;
  password: string | null;
  shareId: string;
}): ShareSettings {
  return {
    visibility: video.visibility,
    password: video.password ? "********" : null,
    shareId: video.shareId,
    shareUrl: `${env.CLIENT_URL}/share/${video.shareId}`,
  };
}

export async function applyShareSettings(
  id: string,
  visibility: Visibility,
  password: string | null | undefined,
  currentHashedPassword: string | null,
  currentVisibility?: Visibility
): Promise<ShareSettings> {
  let hashedPassword: string | null = currentHashedPassword;
  if (visibility === "PASSWORD" && password) {
    hashedPassword = await bcrypt.hash(password, 10);
  } else if (visibility !== "PASSWORD") {
    hashedPassword = null;
  }

  const updated = await prisma.video.update({
    where: { id },
    data: { visibility, password: hashedPassword },
    select: {
      visibility: true,
      password: true,
      shareId: true,
      originalKey: true,
      processedKey: true,
      thumbnailKey: true,
      previewSprite: true,
    },
  });

  // Links signed under the old visibility or password stop on the next request
  forgetVideoAccess(updated);
  // Access changed: drop cached media so nothing outlives the old setting
  if (currentVisibility !== undefined && currentVisibility !== visibility) {
    forgetVideoDriveFiles(updated);
  }

  return toShareSettings(updated);
}

export async function findVideoByShareId(shareId: string) {
  return prisma.video.findUnique({
    where: { shareId },
    include: videoInclude,
  });
}

// Minimal lookup for link previews: title, duration and thumbnail only, never
// the owner's name
export async function findSharePreview(shareId: string): Promise<SharePreview | null> {
  const video = await prisma.video.findUnique({
    where: { shareId },
    select: {
      id: true,
      title: true,
      visibility: true,
      password: true,
      duration: true,
      thumbnailKey: true,
    },
  });
  if (!video) return null;

  // Never reveal a private, password-protected, or workspace-only video's
  // title or thumbnail to an unfurl bot
  if (video.visibility !== "ANYONE_WITH_LINK") {
    return { isPublic: false };
  }

  return {
    isPublic: true,
    title: video.title,
    durationSeconds: video.duration ?? null,
    thumbnailUrl: await generateThumbnailUrl(video.thumbnailKey, video),
  };
}

export async function verifySharePassword(
  password: string,
  hashedPassword: string
): Promise<boolean> {
  return bcrypt.compare(password, hashedPassword);
}

export async function formatSharedVideo(
  video: VideoWithRelations
): Promise<VideoResponse> {
  const thumbnailUrl = await generateThumbnailUrl(video.thumbnailKey, video);
  const isDriveVideo = video.originalKey?.startsWith("gdrive:") ?? false;
  const hasHLSPlaylist = video.processedKey?.endsWith(".m3u8") ?? false;
  const isPlayable = video.status === "READY" || Boolean(video.processedKey);
  const serverUrl = serverBaseUrl();
  let playbackUrl: string | null = null;
  if (isPlayable) {
    if (isDriveVideo) {
      playbackUrl = signDriveStreamUrl(video.originalKey.replace("gdrive:", ""), video);
    } else if (hasHLSPlaylist) {
      // Only minted after the access rule passed — the signature is the proof
      playbackUrl = `${serverUrl}/api/videos/${video.id}/hls/master.m3u8?${signHlsShareQuery(video)}`;
    } else {
      playbackUrl = await generatePlaybackUrl(
        video.processedKey,
        video.originalKey
      );
    }
  }

  return {
    id: video.id,
    title: video.title,
    description: video.description,
    userId: video.userId,
    user: video.user,
    folderId: video.folderId,
    isDriveVideo,
    thumbnailUrl,
    playbackUrl,
    duration: video.duration,
    fileSize: video.fileSize?.toString() ?? null,
    resolution: video.resolution,
    mimeType: video.mimeType,
    status: video.status,
    uploadProgress: video.uploadProgress,
    transcription: video.transcription
      ? {
          fullText: video.transcription.fullText,
          segments: video.transcription
            .segments as unknown as TranscriptionSegment[],
          language: video.transcription.language,
        }
      : null,
    summary: video.summary,
    chapters: video.chapters as ChapterMarker[] | null,
    keyPoints: video.keyPoints as string[] | null,
    previewSprite: await resolvePreviewSprite(video.previewSprite, video),
    shareId: video.shareId,
    visibility: video.visibility,
    viewCount: video.viewCount,
    comments: video.comments.map((comment) => ({
      id: comment.id,
      videoId: comment.videoId,
      userId: comment.userId,
      user: comment.user,
      text: comment.text,
      timestamp: comment.timestamp,
      parentId: comment.parentId,
      replies: comment.replies.map((reply) => ({
        id: reply.id,
        videoId: reply.videoId,
        userId: reply.userId,
        user: reply.user,
        text: reply.text,
        timestamp: reply.timestamp,
        parentId: reply.parentId,
        replies: [],
        createdAt: reply.createdAt.toISOString(),
        updatedAt: reply.updatedAt.toISOString(),
      })),
      createdAt: comment.createdAt.toISOString(),
      updatedAt: comment.updatedAt.toISOString(),
    })),
    createdAt: video.createdAt.toISOString(),
    updatedAt: video.updatedAt.toISOString(),
  };
}
