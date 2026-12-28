import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type { CommentResponse, ReactionResponse } from "../../types/index.js";
import { notifyNewComment } from "../../services/notificationService.js";

const commentCreateInclude = {
  user: { select: { id: true, name: true, avatar: true } },
  replies: {
    include: {
      user: { select: { id: true, name: true, avatar: true } },
    },
  },
} satisfies Prisma.CommentInclude;

const commentListInclude = {
  user: { select: { id: true, name: true, avatar: true } },
  replies: {
    include: {
      user: { select: { id: true, name: true, avatar: true } },
    },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.CommentInclude;

type CommentWithRelations = Prisma.CommentGetPayload<{
  include: typeof commentCreateInclude;
}>;

function formatComment(comment: CommentWithRelations): CommentResponse {
  return {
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
  };
}

export async function findVideoById(id: string) {
  return prisma.video.findUnique({ where: { id } });
}

export async function findCommentById(id: string) {
  return prisma.comment.findUnique({ where: { id } });
}

export async function createComment(data: {
  videoId: string;
  userId: string;
  text: string;
  timestamp: number | null;
  parentId: string | null;
}): Promise<CommentResponse> {
  const comment = await prisma.comment.create({
    data,
    include: commentCreateInclude,
  });

  notifyNewComment(data.videoId, {
    id: comment.id,
    text: comment.text,
    userId: comment.userId,
    userName: comment.user.name,
    timestamp: comment.timestamp,
    createdAt: comment.createdAt.toISOString(),
  });

  return formatComment(comment);
}

export async function listVideoComments(
  videoId: string
): Promise<CommentResponse[]> {
  const comments = await prisma.comment.findMany({
    where: { videoId, parentId: null },
    include: commentListInclude,
    orderBy: { createdAt: "desc" },
  });
  return comments.map(formatComment);
}

export async function updateCommentText(
  id: string,
  text: string
): Promise<CommentResponse> {
  const comment = await prisma.comment.update({
    where: { id },
    data: { text },
    include: commentListInclude,
  });
  return formatComment(comment);
}

export async function deleteCommentWithReplies(id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.comment.deleteMany({ where: { parentId: id } });
    await tx.comment.delete({ where: { id } });
  });
}

export async function listVideoReactions(
  videoId: string
): Promise<ReactionResponse[]> {
  const reactions = await prisma.reaction.findMany({
    where: { videoId },
    include: {
      user: { select: { id: true, name: true, avatar: true } },
    },
    orderBy: { timestamp: "asc" },
  });

  return reactions.map((reaction) => ({
    id: reaction.id,
    videoId: reaction.videoId,
    userId: reaction.userId,
    user: reaction.user,
    emoji: reaction.emoji,
    timestamp: reaction.timestamp,
    createdAt: reaction.createdAt.toISOString(),
  }));
}

export async function toggleReaction(
  videoId: string,
  userId: string,
  emoji: string,
  timestamp: number
): Promise<{ removed: true } | { reaction: ReactionResponse }> {
  const existing = await prisma.reaction.findFirst({
    where: { videoId, userId, emoji, timestamp },
  });

  if (existing) {
    await prisma.reaction.delete({ where: { id: existing.id } });
    return { removed: true };
  }

  const reaction = await prisma.reaction.create({
    data: { videoId, userId, emoji, timestamp },
    include: {
      user: { select: { id: true, name: true, avatar: true } },
    },
  });

  return {
    reaction: {
      id: reaction.id,
      videoId: reaction.videoId,
      userId: reaction.userId,
      user: reaction.user,
      emoji: reaction.emoji,
      timestamp: reaction.timestamp,
      createdAt: reaction.createdAt.toISOString(),
    },
  };
}

export async function findReactionById(id: string) {
  return prisma.reaction.findUnique({ where: { id } });
}

export async function deleteReaction(id: string): Promise<void> {
  await prisma.reaction.delete({ where: { id } });
}
