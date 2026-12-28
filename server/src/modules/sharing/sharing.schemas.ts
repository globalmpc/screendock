import { z } from "zod";

export const shareSettingsSchema = z.object({
  visibility: z.enum(["PRIVATE", "WORKSPACE", "ANYONE_WITH_LINK", "PASSWORD"]),
  password: z.string().min(4).max(128).nullable().optional(),
});
