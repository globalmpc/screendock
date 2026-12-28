import type { FastifyInstance } from "fastify";
import type {
  VideoUploadRequest,
  VideoUpdateRequest,
  VideoListQuery,
  ViewHeartbeatRequest,
} from "../../types/index.js";
import {
  listVideosHandler,
  listSharedVideosHandler,
  getVideoHandler,
  createVideoHandler,
  initiateUploadHandler,
  presignUploadPartHandler,
  uploadPartHandler,
  completeUploadHandler,
  serveHlsPlaylistHandler,
  uploadThumbnailHandler,
  updateVideoHandler,
  deleteVideoHandler,
  viewHeartbeatHandler,
} from "./videos.controller.js";

export default async function videoRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.get<{ Querystring: VideoListQuery }>(
    "/api/videos",
    { preHandler: [fastify.authenticate] },
    listVideosHandler
  );

  fastify.get<{ Querystring: VideoListQuery }>(
    "/api/shared-videos",
    { preHandler: [fastify.authenticate] },
    listSharedVideosHandler
  );

  fastify.get<{ Params: { id: string } }>(
    "/api/videos/:id",
    { preHandler: [fastify.authenticate] },
    getVideoHandler
  );

  fastify.post<{ Body: VideoUploadRequest }>(
    "/api/videos",
    { preHandler: [fastify.authenticate] },
    createVideoHandler
  );

  fastify.post<{
    Params: { id: string };
    Body: { filename: string; contentType?: string };
  }>(
    "/api/videos/:id/upload/initiate",
    { preHandler: [fastify.authenticate] },
    initiateUploadHandler
  );

  fastify.post<{
    Params: { id: string };
    Body: { key: string; uploadId: string; partNumber: number };
  }>(
    "/api/videos/:id/upload/presign",
    { preHandler: [fastify.authenticate] },
    presignUploadPartHandler
  );

  fastify.post<{
    Params: { id: string };
    Querystring: { key: string; uploadId: string; partNumber: string };
  }>(
    "/api/videos/:id/upload/part",
    { preHandler: [fastify.authenticate] },
    uploadPartHandler
  );

  fastify.post<{
    Params: { id: string };
    Body: {
      key: string;
      uploadId: string;
      parts: Array<{ PartNumber: number; ETag: string }>;
      duration?: number;
      fileSize?: number;
    };
  }>(
    "/api/videos/:id/upload/complete",
    { preHandler: [fastify.authenticate] },
    completeUploadHandler
  );

  // No preHandler: the HLS route performs its own token/share authorization
  fastify.get<{
    Params: { id: string; file: string };
    Querystring: { token?: string; share?: string; exp?: string; sig?: string };
  }>("/api/videos/:id/hls/:file", serveHlsPlaylistHandler);

  fastify.post<{ Params: { id: string } }>(
    "/api/videos/:id/thumbnail",
    { preHandler: [fastify.authenticate] },
    uploadThumbnailHandler
  );

  fastify.put<{ Params: { id: string }; Body: VideoUpdateRequest }>(
    "/api/videos/:id",
    { preHandler: [fastify.authenticate] },
    updateVideoHandler
  );

  fastify.delete<{ Params: { id: string } }>(
    "/api/videos/:id",
    { preHandler: [fastify.authenticate] },
    deleteVideoHandler
  );

  fastify.post<{ Params: { id: string }; Body: ViewHeartbeatRequest }>(
    "/api/videos/:id/view",
    { preHandler: [fastify.authenticateOptional] },
    viewHeartbeatHandler
  );
}
