import { notifyCommentsChanged } from "../../services/notificationService.js";
import type { FastifyRequest, FastifyReply } from "fastify";
import type {
  ApiResponse,
  UserPayload,
  CommentRequest,
  CommentResponse,
  ReactionRequest,
  ReactionResponse,
} from "../../types/index.js";
import { validate } from "../../utils/validation.js";
import {
  commentCreateSchema,
  commentUpdateSchema,
  commentReplySchema,
  reactionSchema,
} from "./comments.schemas.js";
import {
  findVideoById,
  findCommentById,
  createComment,
  listVideoComments,
  updateCommentText,
  deleteCommentWithReplies,
  listVideoReactions,
  toggleReaction,
  findReactionById,
  deleteReaction,
} from "./comments.service.js";
import {
  decideVideoAccess,
  sendAccessDenied,
  type AccessVideo,
  type AccessViewer,
} from "../../lib/videoAccess.js";
import { workspaceAccess } from "../../lib/workspaceAccess.js";
import {
  SHARE_PASS_HEADER,
  sharePassAccess,
  type SharePassVideo,
} from "../../lib/streamUrl.js";

// PASSWORD videos: the share page proves the password with the signed share
// pass the share API issued for this video (X-Share-Pass header)
async function passAccess(
  request: FastifyRequest,
  video: SharePassVideo & AccessVideo,
  viewer: AccessViewer | null
) {
  return {
    ...sharePassAccess(video, request.headers[SHARE_PASS_HEADER]),
    ...(await workspaceAccess(video, viewer)),
  };
}

function videoNotFound(reply: FastifyReply) {
  return reply.status(404).send({
    success: false,
    data: null,
    error: "Video not found",
  } satisfies ApiResponse<null>);
}

export async function createCommentHandler(
  request: FastifyRequest<{ Params: { videoId: string }; Body: CommentRequest }>,
  reply: FastifyReply
) {
  const { videoId } = request.params;
  const user = request.user as UserPayload;
  const body = validate(commentCreateSchema, request.body, reply);
  if (!body) return;

  const video = await findVideoById(videoId);
  if (!video) return videoNotFound(reply);

  // Commenting needs read access to the video (password via share pass)
  const decision = decideVideoAccess(video, user, await passAccess(request, video, user));
  if (!decision.allowed) return sendAccessDenied(reply, decision.code);

  if (body.parentId) {
    const parentComment = await findCommentById(body.parentId);
    if (!parentComment || parentComment.videoId !== videoId) {
      return reply.status(400).send({
        success: false,
        data: null,
        error: "Parent comment not found or belongs to a different video",
      } satisfies ApiResponse<null>);
    }
  }

  const comment = await createComment({
    videoId,
    userId: user.id,
    text: body.text,
    timestamp: body.timestamp ?? null,
    parentId: body.parentId ?? null,
  });

  return reply.status(201).send({
    success: true,
    data: comment,
  } satisfies ApiResponse<CommentResponse>);
}

export async function listCommentsHandler(
  request: FastifyRequest<{ Params: { videoId: string } }>,
  reply: FastifyReply
) {
  const { videoId } = request.params;
  const viewer = (request.user as UserPayload | null | undefined) ?? null;

  const video = await findVideoById(videoId);
  if (!video) return videoNotFound(reply);

  const decision = decideVideoAccess(
    video,
    viewer,
    await passAccess(request, video, viewer)
  );
  if (!decision.allowed) return sendAccessDenied(reply, decision.code);

  const comments = await listVideoComments(videoId);
  return reply.status(200).send({
    success: true,
    data: comments,
  } satisfies ApiResponse<CommentResponse[]>);
}

export async function updateCommentHandler(
  request: FastifyRequest<{ Params: { id: string }; Body: { text: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;
  const body = validate(commentUpdateSchema, request.body, reply);
  if (!body) return;

  const existing = await findCommentById(id);
  if (!existing) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Comment not found",
    } satisfies ApiResponse<null>);
  }

  if (existing.userId !== user.id) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have permission to edit this comment",
    } satisfies ApiResponse<null>);
  }

  const comment = await updateCommentText(id, body.text);
  notifyCommentsChanged(existing.videoId);
  return reply.status(200).send({
    success: true,
    data: comment,
  } satisfies ApiResponse<CommentResponse>);
}

export async function deleteCommentHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  const existing = await findCommentById(id);
  if (!existing) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Comment not found",
    } satisfies ApiResponse<null>);
  }

  if (existing.userId !== user.id && user.role !== "ADMIN") {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have permission to delete this comment",
    } satisfies ApiResponse<null>);
  }

  await deleteCommentWithReplies(id);
  notifyCommentsChanged(existing.videoId);
  return reply.status(200).send({
    success: true,
    data: { message: "Comment deleted successfully" },
  } satisfies ApiResponse<{ message: string }>);
}

export async function replyToCommentHandler(
  request: FastifyRequest<{
    Params: { id: string };
    Body: { text: string; timestamp?: number };
  }>,
  reply: FastifyReply
) {
  const { id: parentId } = request.params;
  const user = request.user as UserPayload;
  const body = validate(commentReplySchema, request.body, reply);
  if (!body) return;

  const parentComment = await findCommentById(parentId);
  if (!parentComment) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Parent comment not found",
    } satisfies ApiResponse<null>);
  }

  const video = await findVideoById(parentComment.videoId);
  if (!video) return videoNotFound(reply);

  const decision = decideVideoAccess(video, user, await passAccess(request, video, user));
  if (!decision.allowed) return sendAccessDenied(reply, decision.code);

  const comment = await createComment({
    videoId: parentComment.videoId,
    userId: user.id,
    text: body.text,
    timestamp: body.timestamp ?? null,
    parentId,
  });

  return reply.status(201).send({
    success: true,
    data: comment,
  } satisfies ApiResponse<CommentResponse>);
}

export async function listReactionsHandler(
  request: FastifyRequest<{ Params: { videoId: string } }>,
  reply: FastifyReply
) {
  const { videoId } = request.params;
  const viewer = (request.user as UserPayload | null | undefined) ?? null;

  const video = await findVideoById(videoId);
  if (!video) return videoNotFound(reply);

  const decision = decideVideoAccess(
    video,
    viewer,
    await passAccess(request, video, viewer)
  );
  if (!decision.allowed) return sendAccessDenied(reply, decision.code);

  const reactions = await listVideoReactions(videoId);
  return reply.status(200).send({
    success: true,
    data: reactions,
  } satisfies ApiResponse<ReactionResponse[]>);
}

export async function toggleReactionHandler(
  request: FastifyRequest<{ Params: { videoId: string }; Body: ReactionRequest }>,
  reply: FastifyReply
) {
  const { videoId } = request.params;
  const user = request.user as UserPayload;
  const body = validate(reactionSchema, request.body, reply);
  if (!body) return;

  const video = await findVideoById(videoId);
  if (!video) return videoNotFound(reply);

  const decision = decideVideoAccess(video, user, await passAccess(request, video, user));
  if (!decision.allowed) return sendAccessDenied(reply, decision.code);

  const result = await toggleReaction(
    videoId,
    user.id,
    body.emoji,
    body.timestamp
  );

  if ("removed" in result) {
    return reply.status(200).send({
      success: true,
      data: { removed: true },
    } satisfies ApiResponse<{ removed: boolean }>);
  }

  return reply.status(201).send({
    success: true,
    data: result.reaction,
  } satisfies ApiResponse<ReactionResponse>);
}

export async function deleteReactionHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  const reaction = await findReactionById(id);
  if (!reaction || reaction.userId !== user.id) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Reaction not found",
    } satisfies ApiResponse<null>);
  }

  await deleteReaction(id);
  return reply.status(200).send({
    success: true,
    data: { message: "Reaction removed" },
  } satisfies ApiResponse<{ message: string }>);
}
