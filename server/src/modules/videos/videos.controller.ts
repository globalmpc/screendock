import type { FastifyRequest, FastifyReply } from "fastify";
import type {
  ApiResponse,
  UserPayload,
  VideoUploadRequest,
  VideoUpdateRequest,
  VideoListQuery,
  VideoResponse,
  VideoListResponse,
  ViewHeartbeatRequest,
} from "../../types/index.js";
import { validate } from "../../utils/validation.js";
import { prisma } from "../../lib/prisma.js";
import { THUMBNAIL_MAX_BYTES, readImageUpload } from "../../lib/imageUpload.js";
import { allowedVideoType } from "../../lib/fileSignature.js";
import { logActivity } from "../../lib/activityLog.js";
import {
  ANONYMOUS_VIEWER,
  classifyViewer,
  logViewerAccess,
} from "../../lib/viewerAccessLog.js";
import { bearerToken } from "../../utils/request.js";
import { env } from "../../config/env.js";
import { s3Configured } from "../../config/aws.js";
import {
  decideVideoAccess,
  sendAccessDenied,
  SIGN_IN_REQUIRED,
} from "../../lib/videoAccess.js";
import { workspaceAccess } from "../../lib/workspaceAccess.js";
import {
  SHARE_PASS_HEADER,
  sharePassAccess,
  verifyHlsShareSignature,
} from "../../lib/streamUrl.js";
import {
  videoUploadSchema,
  videoUpdateSchema,
  videoListSchema,
  viewHeartbeatSchema,
  isClientSafeStorageKey,
  type VideoListInput,
  type VideoUploadInput,
} from "./videos.schemas.js";
import {
  listUserVideos,
  listSharedVideos,
  getVideoWithRelations,
  findVideoRecord,
  createVideoRecord,
  initiateVideoUpload,
  presignUploadPart,
  uploadVideoPart,
  completeVideoUpload,
  getPlaylistContent,
  rewriteHlsPlaylist,
  saveVideoThumbnail,
  updateVideoRecord,
  deleteVideoWithAssets,
  recordViewHeartbeat,
} from "./videos.service.js";
import { formatVideo } from "./videos.formatter.js";

function invalidStorageKey(reply: FastifyReply) {
  return reply.status(400).send({
    success: false,
    data: null,
    error: "Invalid storage key",
  } satisfies ApiResponse<null>);
}

export async function listVideosHandler(
  request: FastifyRequest<{ Querystring: VideoListQuery }>,
  reply: FastifyReply
) {
  const user = request.user as UserPayload;
  // validate() infers the schema's input type; defaults guarantee the output shape
  const query = validate(videoListSchema, request.query, reply) as
    | VideoListInput
    | null;
  if (!query) return;

  const result = await listUserVideos(user.id, query, bearerToken(request));
  return reply.status(200).send({
    success: true,
    data: result,
  } satisfies ApiResponse<VideoListResponse>);
}

export async function listSharedVideosHandler(
  request: FastifyRequest<{ Querystring: VideoListQuery }>,
  reply: FastifyReply
) {
  const user = request.user as UserPayload;
  // validate() infers the schema's input type; defaults guarantee the output shape
  const query = validate(videoListSchema, request.query, reply) as
    | VideoListInput
    | null;
  if (!query) return;

  const result = await listSharedVideos(user, query, bearerToken(request));
  return reply.status(200).send({
    success: true,
    data: result,
  } satisfies ApiResponse<VideoListResponse>);
}

export async function getVideoHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  const video = await getVideoWithRelations(id);

  if (!video) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  // No password on this path: PASSWORD videos are owner/ADMIN only here
  const decision = decideVideoAccess(
    video,
    user,
    await workspaceAccess(video, user)
  );
  // DEP-11: authenticate already admitted only company accounts here
  const logOwner = (outcome: string) => {
    void logViewerAccess(
      {
        videoId: video.id,
        visibility: video.visibility,
        viewer: classifyViewer(user, env.COMPANY_EMAIL_DOMAINS),
        path: "OWNER",
        outcome,
      },
      request.log
    );
  };
  if (!decision.allowed) {
    logOwner(decision.code);
    return sendAccessDenied(reply, decision.code);
  }

  const data = await formatVideo(video, true);
  // DEP-11: the grant counts only once the response is built
  logOwner("ALLOWED");
  return reply.status(200).send({
    success: true,
    data,
  } satisfies ApiResponse<VideoResponse>);
}

// A video is filed only into one of its owner's own folders
async function ownsFolder(folderId: string, userId: string): Promise<boolean> {
  const folder = await prisma.folder.findUnique({
    where: { id: folderId },
    select: { userId: true },
  });
  return folder?.userId === userId;
}

function folderNotFound(reply: FastifyReply) {
  return reply.status(400).send({
    success: false,
    data: null,
    error: "Folder not found",
  } satisfies ApiResponse<null>);
}

export async function createVideoHandler(
  request: FastifyRequest<{ Body: VideoUploadRequest }>,
  reply: FastifyReply
) {
  const user = request.user as UserPayload;
  // validate() infers the schema's input type; defaults guarantee the output shape
  const body = validate(videoUploadSchema, request.body, reply) as
    | VideoUploadInput
    | null;
  if (!body) return;
  if (body.folderId && !(await ownsFolder(body.folderId, user.id))) {
    return folderNotFound(reply);
  }

  const video = await createVideoRecord(user.id, body, bearerToken(request));
  logActivity({
    userId: user.id,
    action: "video.create",
    targetId: video.id,
    metadata: { title: video.title },
    request,
  });
  return reply.status(201).send({
    success: true,
    data: video,
  } satisfies ApiResponse<VideoResponse>);
}

export async function initiateUploadHandler(
  request: FastifyRequest<{
    Params: { id: string };
    Body: { filename: string; contentType?: string };
  }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;
  // The file name is ignored: the stored key and type come from the
  // declared type, which must be WebM or MP4 (and is checked again by the
  // file's bytes once the upload completes)
  const contentType = allowedVideoType(
    (request.body as { contentType?: unknown } | undefined)?.contentType ?? "video/webm"
  );
  if (!contentType) {
    return reply.status(415).send({
      success: false,
      data: null,
      error: "Only WebM or MP4 videos can be uploaded",
      code: "UNSUPPORTED_MEDIA",
    } satisfies ApiResponse<null>);
  }

  const video = await findVideoRecord(id);

  if (!video || video.userId !== user.id) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  if (!s3Configured) return storageNotConfigured(reply);

  const result = await initiateVideoUpload(user.id, id, contentType);
  return reply.status(200).send({
    success: true,
    data: result,
  } satisfies ApiResponse<{ uploadId: string; key: string }>);
}

// A Drive-only server has no S3: say so plainly instead of failing inside
// the S3 client
function storageNotConfigured(reply: FastifyReply) {
  return reply.status(409).send({
    success: false,
    data: null,
    error:
      "S3 storage is not set up on this server. Connect Google Drive in Settings to save recordings.",
    code: "STORAGE_NOT_CONFIGURED",
  } satisfies ApiResponse<null>);
}

// Upload steps after "initiate" name the S3 key themselves: it must be the
// key "initiate" stored on a video that belongs to the caller
async function ownsUploadKey(
  request: FastifyRequest<{ Params: { id: string } }>,
  key: string
): Promise<boolean> {
  const user = request.user as UserPayload;
  const video = await findVideoRecord(request.params.id);
  return Boolean(video && video.userId === user.id && video.originalKey === key);
}

function uploadNotFound(reply: FastifyReply) {
  return reply.status(404).send({
    success: false,
    data: null,
    error: "Upload not found",
  } satisfies ApiResponse<null>);
}

export async function presignUploadPartHandler(
  request: FastifyRequest<{
    Params: { id: string };
    Body: { key: string; uploadId: string; partNumber: number };
  }>,
  reply: FastifyReply
) {
  const { key, uploadId, partNumber } = request.body;
  if (!isClientSafeStorageKey(key)) return invalidStorageKey(reply);
  if (!(await ownsUploadKey(request, key))) return uploadNotFound(reply);

  const presignedUrl = await presignUploadPart(key, uploadId, partNumber);
  return reply.status(200).send({
    success: true,
    data: { presignedUrl },
  } satisfies ApiResponse<{ presignedUrl: string }>);
}

export async function uploadPartHandler(
  request: FastifyRequest<{
    Params: { id: string };
    Querystring: { key: string; uploadId: string; partNumber: string };
  }>,
  reply: FastifyReply
) {
  const { key, uploadId, partNumber } = request.query;
  if (!isClientSafeStorageKey(key)) return invalidStorageKey(reply);
  if (!(await ownsUploadKey(request, key))) return uploadNotFound(reply);
  const body = request.body as Buffer;

  const etag = await uploadVideoPart(key, uploadId, parseInt(partNumber, 10), body);
  return reply.status(200).send({
    success: true,
    data: { ETag: etag },
  } satisfies ApiResponse<{ ETag: string }>);
}

export async function completeUploadHandler(
  request: FastifyRequest<{
    Params: { id: string };
    Body: {
      key: string;
      uploadId: string;
      parts: Array<{ PartNumber: number; ETag: string }>;
      duration?: number;
      fileSize?: number;
    };
  }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;
  const { key, uploadId, parts, duration, fileSize } = request.body;
  // The key is stored as the video's processedKey: never a client Drive key
  if (!isClientSafeStorageKey(key)) return invalidStorageKey(reply);
  // Only the owner, and only the upload this video started
  if (!(await ownsUploadKey(request, key))) return uploadNotFound(reply);

  const completed = await completeVideoUpload({
    videoId: id,
    userId: user.id,
    key,
    uploadId,
    parts,
    duration,
    fileSize,
  });
  if (!completed.ok) {
    logActivity({
      userId: user.id,
      action: "video.upload_rejected",
      targetId: id,
      metadata: { reason: "not a WebM or MP4 file", storage: "s3" },
      request,
    });
    return reply.status(415).send({
      success: false,
      data: null,
      error: "This file is not a WebM or MP4 video",
      code: "UNSUPPORTED_MEDIA",
    } satisfies ApiResponse<null>);
  }

  logActivity({
    userId: user.id,
    action: "video.upload_complete",
    targetId: id,
    metadata: { fileSize, storage: "s3" },
    request,
  });

  return reply.status(200).send({
    success: true,
    data: { message: "Upload completed" },
  } satisfies ApiResponse<{ message: string }>);
}

export async function serveHlsPlaylistHandler(
  request: FastifyRequest<{
    Params: { id: string; file: string };
    Querystring: { share?: string; exp?: string; sig?: string };
  }>,
  reply: FastifyReply
) {
  const { id, file } = request.params;
  const { share, exp, sig } = request.query;

  if (!/^[A-Za-z0-9_-]+\.m3u8$/.test(file)) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "Invalid playlist name",
    } satisfies ApiResponse<null>);
  }

  const video = await findVideoRecord(id);
  if (!video || !video.processedKey) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  // PR #11 review: no ?token= — the session JWT never rides in a URL. Owner,
  // company and share-page players all get a URL signed by the API that ran
  // the access rule (password included); a bare share id goes through the
  // rule here as an anonymous viewer.
  const shareMatches = Boolean(share) && share === video.shareId;
  const signedShare =
    shareMatches && verifyHlsShareSignature(video, exp, sig);

  // DEP-11: any playlist, and only when this request decides; a signed share
  // was already logged on the share API
  const logHls = (outcome: string) => {
    if (signedShare) return;
    void logViewerAccess(
      {
        videoId: video.id,
        visibility: video.visibility,
        viewer: ANONYMOUS_VIEWER,
        path: "HLS",
        outcome,
      },
      request.log
    );
  };

  if (!signedShare) {
    if (!shareMatches) {
      logHls(SIGN_IN_REQUIRED);
      return sendAccessDenied(reply, SIGN_IN_REQUIRED);
    }
    const decision = decideVideoAccess(video, null, {});
    if (!decision.allowed) {
      logHls(decision.code);
      return sendAccessDenied(reply, decision.code);
    }
  }

  let playlist: string;
  try {
    playlist = await getPlaylistContent(video.userId, video.id, file);
  } catch {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Playlist not found",
    } satisfies ApiResponse<null>);
  }

  // Variant links carry whichever credential actually authorized this request
  const authQuery = signedShare
    ? `share=${encodeURIComponent(share!)}&exp=${encodeURIComponent(exp!)}&sig=${encodeURIComponent(sig!)}`
    : `share=${encodeURIComponent(share!)}`;

  const rewritten = await rewriteHlsPlaylist(video, playlist, authQuery);

  // DEP-11: the grant counts only once the playlist is actually served
  logHls("ALLOWED");
  return reply
    .header("content-type", "application/vnd.apple.mpegurl")
    .header("cache-control", "no-store")
    .send(rewritten);
}

export async function uploadThumbnailHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  const video = await findVideoRecord(id);
  if (!video || video.userId !== user.id) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  const upload = await readImageUpload(request, THUMBNAIL_MAX_BYTES);
  if (!upload.ok) {
    return reply.status(upload.status).send({
      success: false,
      data: null,
      error: upload.error,
      code: upload.code,
    } satisfies ApiResponse<null>);
  }

  const outcome = await saveVideoThumbnail(video, upload.buffer, upload.type);
  if (!outcome.saved && outcome.reason === "NO_STORAGE") {
    return storageNotConfigured(reply);
  }

  // No storage key or Drive file id leaves the server: the video API
  // returns a signed thumbnail URL
  return reply.status(200).send({
    success: true,
    data: { saved: outcome.saved },
  });
}

export async function updateVideoHandler(
  request: FastifyRequest<{ Params: { id: string }; Body: VideoUpdateRequest }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;
  const body = validate(videoUpdateSchema, request.body, reply);
  if (!body) return;

  const existing = await findVideoRecord(id);

  if (!existing) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  if (existing.userId !== user.id) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have permission to update this video",
    } satisfies ApiResponse<null>);
  }

  if (body.folderId && !(await ownsFolder(body.folderId, user.id))) {
    return folderNotFound(reply);
  }

  const video = await updateVideoRecord(id, body, bearerToken(request));
  return reply.status(200).send({
    success: true,
    data: video,
  } satisfies ApiResponse<VideoResponse>);
}

export async function deleteVideoHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  const video = await findVideoRecord(id);

  if (!video) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  if (video.userId !== user.id && user.role !== "ADMIN") {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have permission to delete this video",
    } satisfies ApiResponse<null>);
  }

  await deleteVideoWithAssets(video, request.server.log);
  logActivity({
    userId: user.id,
    action: "video.delete",
    targetId: id,
    metadata: { title: video.title },
    request,
  });

  return reply.status(200).send({
    success: true,
    data: { message: "Video deleted successfully" },
  } satisfies ApiResponse<{ message: string }>);
}

export async function viewHeartbeatHandler(
  request: FastifyRequest<{ Params: { id: string }; Body: ViewHeartbeatRequest }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload | undefined;
  const body = validate(viewHeartbeatSchema, request.body, reply);
  if (!body) return;

  const video = await findVideoRecord(id);

  if (!video) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  // A viewer the rule denies gets the normal reply but no view is recorded,
  // so the endpoint never reveals more than a 404 already does
  // PASSWORD videos count only with the share pass the share API issued
  const access = {
    ...sharePassAccess(video, request.headers[SHARE_PASS_HEADER]),
    ...(await workspaceAccess(video, user ?? null)),
  };
  if (!decideVideoAccess(video, user ?? null, access).allowed) {
    return reply.status(200).send({
      success: true,
      data: { message: "View recorded" },
    } satisfies ApiResponse<{ message: string }>);
  }

  // request.ip already follows the configured proxy hops (TRUST_PROXY_HOPS);
  // the raw X-Forwarded-For header is whatever the caller typed
  const ipAddress = request.ip;
  const userAgent = request.headers["user-agent"] ?? null;

  await recordViewHeartbeat({
    videoId: id,
    userId: user?.id ?? null,
    watchedSeconds: body.watchedSeconds,
    completionRate: body.completionRate,
    ipAddress,
    userAgent,
  });

  return reply.status(200).send({
    success: true,
    data: { message: "View recorded" },
  } satisfies ApiResponse<{ message: string }>);
}
