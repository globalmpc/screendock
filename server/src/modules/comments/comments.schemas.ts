import { z } from "zod";

export const commentCreateSchema = z.object({
  text: z.string().min(1, "Comment text is required").max(5000),
  timestamp: z.number().min(0).optional(),
  parentId: z.string().uuid().optional(),
});

export const commentUpdateSchema = z.object({
  text: z.string().min(1, "Comment text is required").max(5000),
});

export const commentReplySchema = z.object({
  text: z.string().min(1).max(5000),
  timestamp: z.number().min(0).optional(),
});

export const reactionSchema = z.object({
  emoji: z.string().min(1).max(10),
  timestamp: z.number().min(0),
});
