import { z } from "zod";

export const folderCreateSchema = z.object({
  name: z.string().min(1, "Folder name is required").max(255),
  parentId: z.string().uuid().optional(),
});

export const folderUpdateSchema = z.object({
  name: z.string().min(1, "Folder name is required").max(255),
});
