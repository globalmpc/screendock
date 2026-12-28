import { z } from "zod";

// Drive keys ("gdrive:<fileId>") are minted by the server's Drive upload only.
// A client-supplied one could point a video at someone else's Drive file and
// borrow its owner's token on the stream route.
export function isClientSafeStorageKey(key: unknown): boolean {
  return typeof key === "string" && !key.trim().toLowerCase().startsWith("gdrive:");
}

export const videoUploadSchema = z.object({
  title: z.string().min(1).max(255),
  description: z.string().max(5000).optional(),
  folderId: z.string().uuid().optional(),
  mimeType: z.string().default("video/webm"),
  fileSize: z.number().positive().optional(),
  // No storage key here: the server chooses where a video is stored. A key
  // from the client could name another person's file, which a later delete
  // would then remove (zod drops the unknown field)
});

export const videoUpdateSchema = z.object({
  title: z.string().min(1).max(255).optional(),
  description: z.string().max(5000).optional(),
  folderId: z.string().uuid().nullable().optional(),
});

export const videoListSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  folderId: z.string().uuid().optional(),
  status: z
    .enum([
      "UPLOADING",
      "PROCESSING",
      "TRANSCRIBING",
      "SUMMARIZING",
      "READY",
      "FAILED",
    ])
    .optional(),
  search: z.string().max(255).optional(),
  sortBy: z
    .enum(["createdAt", "title", "viewCount", "duration"])
    .default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

export const viewHeartbeatSchema = z.object({
  watchedSeconds: z.number().int().min(0),
  completionRate: z.number().min(0).max(1),
});

export type VideoUploadInput = z.infer<typeof videoUploadSchema>;
export type VideoUpdateInput = z.infer<typeof videoUpdateSchema>;
export type VideoListInput = z.infer<typeof videoListSchema>;
export type ViewHeartbeatInput = z.infer<typeof viewHeartbeatSchema>;
