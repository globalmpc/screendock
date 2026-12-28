import type { FastifyInstance } from "fastify";
import type { CommentRequest, ReactionRequest } from "../../types/index.js";
import {
  createCommentHandler,
  listCommentsHandler,
  updateCommentHandler,
  deleteCommentHandler,
  replyToCommentHandler,
  listReactionsHandler,
  toggleReactionHandler,
  deleteReactionHandler,
} from "./comments.controller.js";

export default async function commentRoutes(
  fastify: FastifyInstance
): Promise<void> {
  fastify.post<{ Params: { videoId: string }; Body: CommentRequest }>(
    "/api/videos/:videoId/comments",
    { preHandler: [fastify.authenticate] },
    createCommentHandler
  );

  fastify.get<{ Params: { videoId: string } }>(
    "/api/videos/:videoId/comments",
    { preHandler: [fastify.authenticateOptional] },
    listCommentsHandler
  );

  fastify.put<{ Params: { id: string }; Body: { text: string } }>(
    "/api/comments/:id",
    { preHandler: [fastify.authenticate] },
    updateCommentHandler
  );

  fastify.delete<{ Params: { id: string } }>(
    "/api/comments/:id",
    { preHandler: [fastify.authenticate] },
    deleteCommentHandler
  );

  fastify.post<{
    Params: { id: string };
    Body: { text: string; timestamp?: number };
  }>(
    "/api/comments/:id/replies",
    { preHandler: [fastify.authenticate] },
    replyToCommentHandler
  );

  fastify.get<{ Params: { videoId: string } }>(
    "/api/videos/:videoId/reactions",
    { preHandler: [fastify.authenticateOptional] },
    listReactionsHandler
  );

  fastify.post<{ Params: { videoId: string }; Body: ReactionRequest }>(
    "/api/videos/:videoId/reactions",
    { preHandler: [fastify.authenticate] },
    toggleReactionHandler
  );

  fastify.delete<{ Params: { id: string } }>(
    "/api/reactions/:id",
    { preHandler: [fastify.authenticate] },
    deleteReactionHandler
  );
}
