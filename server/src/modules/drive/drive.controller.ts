import { createReadStream } from "node:fs";
import { Transform, pipeline } from "node:stream";
import type { FastifyRequest, FastifyReply } from "fastify";
import type { ApiResponse, UserPayload } from "../../types/index.js";
import { logActivity } from "../../lib/activityLog.js";
import {
  verifyDriveStreamAccess,
  verifyDriveStreamSignature,
} from "../../lib/streamUrl.js";
import { sendAccessDenied, STREAM_FORBIDDEN } from "../../lib/videoAccess.js";
import { peekStream, safeServedType, sniffVideo } from "../../lib/fileSignature.js";
import {
  findDriveFileVideos,
  resolveStreamAccess,
  findDriveVideo,
  getDriveCredentials,
  uploadVideoStreamToDrive,
} from "./drive.service.js";
import {
  getCachedMedia,
  warmMediaCache,
  parseByteRange,
  type CachedMedia,
} from "../../services/mediaCache.js";

// Serve a cached Drive file from local disk, honoring Range requests so the
// player can start and seek instantly
function sendCachedMedia(
  request: FastifyRequest,
  reply: FastifyReply,
  media: CachedMedia
) {
  reply.header("Content-Type", safeServedType(media.contentType));
  reply.header("Accept-Ranges", "bytes");
  // Signed per viewer: no shared caches; CORS comes from the global plugin
  reply.header("Cache-Control", "private, max-age=3600");

  const range = parseByteRange(request.headers.range, media.size);
  if (range === "unsatisfiable") {
    reply.header("Content-Range", `bytes */${media.size}`);
    return reply.status(416).send();
  }
  if (range) {
    reply.status(206);
    reply.header("Content-Range", `bytes ${range.start}-${range.end}/${media.size}`);
    reply.header("Content-Length", range.end - range.start + 1);
    return reply.send(createReadStream(media.path, range));
  }
  reply.status(200);
  reply.header("Content-Length", media.size);
  return reply.send(createReadStream(media.path));
}

export async function streamDriveFileHandler(
  request: FastifyRequest<{
    Params: { fileId: string };
    Querystring: { exp?: string; sig?: string; acc?: string };
  }>,
  reply: FastifyReply
) {
  const { fileId } = request.params;
  const { exp, sig, acc } = request.query;
  const log = request.server.log;

  // The signature is minted only after the access rule passed — no valid
  // signature for this fileId, no Drive call
  if (!verifyDriveStreamSignature(fileId, exp, sig)) {
    return sendAccessDenied(reply, STREAM_FORBIDDEN);
  }

  try {
    // The URL must also have been minted under the video's current access
    // settings: making a video private, or changing its password, stops the
    // links handed out before
    const videos = await findDriveFileVideos(fileId);
    if (
      videos.length > 0 &&
      !videos.some((video) => verifyDriveStreamAccess(fileId, video, exp, acc))
    ) {
      return sendAccessDenied(reply, STREAM_FORBIDDEN);
    }

    const access = await resolveStreamAccess(fileId);
    if (!access.found) {
      return reply.status(404).send({
        success: false,
        data: null,
        error: "File not found",
      } satisfies ApiResponse<null>);
    }
    // Null when the owner has no stored Drive token: anonymous Drive fetch,
    // reached only behind a valid signature
    const accessToken = access.accessToken;

    // Same decision as an uncached stream (DEP-4): a cache hit is served only
    // behind a valid signature and for a fileId a live video still references
    const cached = getCachedMedia(fileId);
    if (cached) {
      return sendCachedMedia(request, reply, cached);
    }

    const driveUrl = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;

    const headers: Record<string, string> = {};
    if (accessToken) {
      headers["Authorization"] = `Bearer ${accessToken}`;
    }
    if (request.headers.range) {
      headers["Range"] = request.headers.range;
    }

    const response = await fetch(driveUrl, { headers });

    if (!response.ok) {
      log.error(`Drive API returned ${response.status}: ${await response.text()}`);
      return reply.status(response.status).send({ error: "Failed to fetch from Drive" });
    }

    reply.status(response.status);
    reply.header("Content-Type", safeServedType(response.headers.get("content-type") || "video/webm"));
    reply.header("Accept-Ranges", "bytes");
    if (response.headers.get("content-length")) {
      reply.header("Content-Length", response.headers.get("content-length")!);
    }
    if (response.headers.get("content-range")) {
      reply.header("Content-Range", response.headers.get("content-range")!);
    }
    // Signed per viewer: no shared caches; CORS comes from the global plugin
    reply.header("Cache-Control", "private, max-age=3600");
    // Miss: this request streams from Drive as before, while the whole file
    // downloads to the local cache so the next play/seek is served from disk
    if (access.cacheable) {
      warmMediaCache(
        fileId,
        accessToken,
        response.headers.get("content-type") || "video/webm"
      );
    }

    if (response.body) {
      const { Readable } = await import("node:stream");
      const nodeStream = Readable.fromWeb(response.body as import("stream/web").ReadableStream);
      return reply.send(nodeStream);
    }

    return reply.send(Buffer.alloc(0));
  } catch (err) {
    log.error(err as Error, "Drive stream error");
    return reply.status(500).send({ error: "Failed to stream from Drive" });
  }
}

export async function uploadVideoToDriveHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const userPayload = request.user as UserPayload;
  const videoId = request.params.id;

  const video = await findDriveVideo(videoId);

  if (!video) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  if (video.userId !== userPayload.id) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have permission to upload to this video",
    } satisfies ApiResponse<null>);
  }

  const credentials = await getDriveCredentials(userPayload.id);

  if (!credentials) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "Google Drive is not connected. Please connect your Google Drive account in Settings.",
    } satisfies ApiResponse<null>);
  }

  const data = await request.file();

  if (!data) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "No file provided",
    } satisfies ApiResponse<null>);
  }

  // Judge the file by its first bytes, not the name or type the client sent:
  // only real WebM or MP4 recordings are stored and later served
  const { head, stream: fileStream } = await peekStream(data.file);
  const videoType = sniffVideo(head);
  if (!videoType) {
    data.file.resume();
    reply.header("Connection", "close");
    logActivity({
      userId: userPayload.id,
      action: "video.upload_rejected",
      targetId: videoId,
      metadata: { reason: "not a WebM or MP4 file", storage: "drive" },
      request,
    });
    return reply.status(415).send({
      success: false,
      data: null,
      error: "This file is not a WebM or MP4 video",
      code: "UNSUPPORTED_MEDIA",
    } satisfies ApiResponse<null>);
  }

  try {
    // Stream straight through to Drive — the file is never held in memory
    let receivedBytes = 0;
    const byteCounter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        receivedBytes += chunk.length;
        callback(null, chunk);
      },
    });
    // The browser can vanish mid-upload (tab closed, network lost). pipeline
    // turns that into a rejection here, where a bare pipe() would leave the
    // stream error unhandled and take the whole server down; the abort signal
    // then ends the outgoing Drive request too
    const abort = new AbortController();
    const interrupted = new Promise<never>((_resolve, reject) => {
      pipeline(fileStream, byteCounter, (err) => {
        if (!err) return;
        abort.abort();
        reject(err);
      });
    });
    // Always handled: by the race below, or here once the upload has finished
    interrupted.catch(() => undefined);

    const durationField = data.fields.durationSeconds;
    const durationValue =
      durationField && "value" in durationField
        ? Number(durationField.value)
        : NaN;

    const result = await Promise.race([
      uploadVideoStreamToDrive({
        video,
        userId: userPayload.id,
        fileStream: byteCounter,
        getReceivedBytes: () => receivedBytes,
        uploadedMimeType: videoType,
        durationValue,
        credentials,
        signal: abort.signal,
      }),
      interrupted,
    ]);

    logActivity({
      userId: userPayload.id,
      action: "video.upload_complete",
      targetId: videoId,
      metadata: { fileSize: receivedBytes, storage: "drive" },
      request,
    });

    return reply.status(200).send({
      success: true,
      data: result,
    } satisfies ApiResponse<typeof result>);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to upload to Google Drive";
    request.server.log.error(err as Error, "Google Drive upload failed");

    return reply.status(500).send({
      success: false,
      data: null,
      error: message,
    } satisfies ApiResponse<null>);
  }
}
