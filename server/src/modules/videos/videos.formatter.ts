import type { Prisma } from "@prisma/client";
import type {
  VideoResponse,
  VideoPreviewSprite,
  StoredPreviewSprite,
  TranscriptionSegment,
  ChapterMarker,
} from "../../types/index.js";
import {
  generateThumbnailUrl,
  generatePlaybackUrl,
} from "../../utils/cloudfront.js";
import { resolveAvatarUrl } from "../../lib/avatarUrl.js";
import { serverBaseUrl } from "../../utils/request.js";
import {
  signDriveStreamUrl,
  signHlsShareQuery,
  type StreamSignedVideo,
} from "../../lib/streamUrl.js";

export type VideoWithRelations = Prisma.VideoGetPayload<{
  include: {
    user: { select: { id: true; name: true; avatar: true } };
    transcription: true;
    comments: {
      include: {
        user: { select: { id: true; name: true; avatar: true } };
        replies: {
          include: {
            user: { select: { id: true; name: true; avatar: true } };
          };
        };
      };
    };
  };
}>;

export const videoInclude = {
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
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { createdAt: "desc" },
  },
} satisfies Prisma.VideoInclude;

export async function resolvePreviewSprite(
  stored: Prisma.JsonValue | null,
  video: StreamSignedVideo
): Promise<VideoPreviewSprite | null> {
  const sprite = stored as StoredPreviewSprite | null;
  // JSON column: a malformed sprite (non-string key) is treated as none
  if (
    !sprite ||
    typeof sprite !== "object" ||
    typeof sprite.key !== "string" ||
    !sprite.key
  ) {
    return null;
  }

  // Handles Drive keys too (signed stream URL)
  const url = await generateThumbnailUrl(sprite.key, video);

  if (!url) return null;

  return {
    url,
    intervalSeconds: sprite.intervalSeconds,
    tileWidth: sprite.tileWidth,
    tileHeight: sprite.tileHeight,
    columns: sprite.columns,
    frameCount: sprite.frameCount,
  };
}

// signHls: only the detail endpoint (GET /api/videos/:id) passes true — it ran
// the access rule for this video and wrote the DEP-11 row. Lists and mutation
// responses get an unsigned HLS URL that plays nowhere (PR #11 review).
export async function formatVideo(
  video: VideoWithRelations,
  signHls = false
): Promise<VideoResponse> {
  const thumbnailUrl = await generateThumbnailUrl(video.thumbnailKey, video);

  const userAvatar = await resolveAvatarUrl(video.user.avatar);

  const isDriveVideo = video.originalKey?.startsWith("gdrive:") ?? false;
  const hasHLSPlaylist = video.processedKey?.endsWith(".m3u8") ?? false;
  // Playable as soon as a processed rendition exists — AI steps (transcription,
  // summary) continue in the background and must not block playback
  const isPlayable = video.status === "READY" || Boolean(video.processedKey);
  const serverUrl = serverBaseUrl();
  let playbackUrl: string | null = null;
  if (isPlayable) {
    if (isDriveVideo) {
      playbackUrl = signDriveStreamUrl(video.originalKey.replace("gdrive:", ""), video);
    } else if (hasHLSPlaylist) {
      // Signed like the share path: the session JWT must not go into URLs
      playbackUrl = `${serverUrl}/api/videos/${video.id}/hls/master.m3u8${
        signHls ? `?${signHlsShareQuery(video)}` : ""
      }`;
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
    user: { ...video.user, avatar: userAvatar },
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
