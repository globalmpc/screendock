import { z } from "zod";
import { MAX_PASSWORD_LENGTH } from "../../lib/password.js";
import { DEFAULT_VISIBILITY_CHOICES } from "../../lib/defaultVisibility.js";

// Password rules live in lib/password.ts (newPasswordProblem)
export const registerSchema = z.object({
  email: z.string().trim().max(254).email("Invalid email address"),
  name: z.string().trim().min(1, "Name is required").max(100),
  password: z.string().min(1, "Password is required").max(MAX_PASSWORD_LENGTH),
});

export const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

// Length and content rules live in lib/password.ts (newPasswordProblem)
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required").max(MAX_PASSWORD_LENGTH),
  newPassword: z.string().min(1, "New password is required").max(MAX_PASSWORD_LENGTH),
});

// Either field alone is fine; an empty body changes nothing and is refused
export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(100).optional(),
    defaultVisibility: z.enum(DEFAULT_VISIBILITY_CHOICES).optional(),
  })
  .refine((body) => body.name !== undefined || body.defaultVisibility !== undefined, {
    message: "Name is required",
  });
