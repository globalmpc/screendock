import { z } from "zod";
import { parseCompanyDomains } from "../lib/companyAccount.js";

// S3 and the AI keys are optional in every environment: Google Drive is the
// default storage, and without an AI key that step is skipped. A half-set S3
// config is always a mistake, so it is all three values or none.
const S3_KEYS = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_S3_BUCKET"] as const;

// An optional key left blank (`KEY=` in an .env file) counts as unset
const optionalKey = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().min(1).optional()
);

// Standard base64 (as `openssl rand -base64 32` prints it) of exactly 32 bytes
function isGoogleTokenKey(value: string): boolean {
  return (
    /^[A-Za-z0-9+/]+={0,2}$/.test(value) &&
    value.length % 4 === 0 &&
    Buffer.from(value, "base64").length === 32
  );
}

export const envSchema = z
  .object({
    // Database
    DATABASE_URL: z.string().url("DATABASE_URL must be a valid URL"),

    // Redis
    REDIS_URL: z.string().default("redis://localhost:6379"),

    // JWT
    JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),

    // AES-256-GCM key for the stored Google tokens (DEP-7), required in every
    // environment. Losing it forces every user to reconnect Drive.
    GOOGLE_TOKEN_KEY: z
      .string({ required_error: "GOOGLE_TOKEN_KEY is required" })
      .refine(isGoogleTokenKey, {
        message: "GOOGLE_TOKEN_KEY must be base64 of exactly 32 bytes",
      }),

    // Email domains allowed to sign in (comma-separated). Optional: empty
    // means sign-in is open to any email and any Google account
    COMPANY_EMAIL_DOMAINS: z.string().optional().transform(parseCompanyDomains),

    // Desktop credential lifetimes
    DESKTOP_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
    DESKTOP_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
    // A rotated refresh token replays its successor pair this long (DEP-15);
    // capped so a typo cannot widen the stolen-token window to hours
    DESKTOP_ROTATION_GRACE_SECONDS: z.coerce.number().int().positive().max(300).default(60),

    // Largest video the desktop app may announce on create (DEP-9); default 5 GiB, the
    // same as the server's multipart fileSize limit (src/index.ts)
    DESKTOP_MAX_VIDEO_BYTES: z.coerce.number().int().positive().default(5368709120),

    // Server
    SERVER_PORT: z.coerce.number().int().positive().default(4000),
    NODE_ENV: z
      .enum(["development", "production", "test"])
      .default("development"),
    // Only "staging" relaxes S3/AI keys and enables the guard; any other
    // value (or none) keeps production behaviour
    APP_ENV: z.string().optional(),
    CLIENT_URL: z.string().url().default("http://localhost:3000"),
    SERVER_URL: z.string().url().optional(),

    // AWS S3 (optional: all three of key, secret and bucket, or none)
    AWS_ACCESS_KEY_ID: optionalKey,
    AWS_SECRET_ACCESS_KEY: optionalKey,
    AWS_REGION: z.string().default("us-east-1"),
    AWS_S3_BUCKET: optionalKey,

    // CloudFront
    CLOUDFRONT_DOMAIN: optionalKey,
    CLOUDFRONT_KEY_PAIR_ID: optionalKey,
    CLOUDFRONT_PRIVATE_KEY: optionalKey,

    // OpenAI (Whisper) — optional; without it no transcripts are made
    OPENAI_API_KEY: optionalKey,

    // Anthropic (Claude) — optional; without it no summaries are made
    ANTHROPIC_API_KEY: optionalKey,

    // Google Drive
    GOOGLE_DRIVE_FOLDER_NAME: z.string().optional(),

    // Local disk cache for Drive media; empty → <os tmpdir>/screendock-media-cache
    MEDIA_CACHE_DIR: z.preprocess(
      (v) => (typeof v === "string" && v.trim() ? v : undefined),
      z.string().optional()
    ),
    // Below 64 MB or not a number → the 2048 MB default
    MEDIA_CACHE_MAX_MB: z.preprocess((v) => {
      const n = Number(v);
      return v !== undefined && v !== "" && Number.isFinite(n) && n >= 64 ? n : undefined;
    }, z.number().default(2048)),

    // Reverse proxies in front of the server (Coolify/Traefik = 1)
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  })
  .superRefine((val, ctx) => {
    const set = S3_KEYS.filter((key) => val[key]);
    if (set.length === 0 || set.length === S3_KEYS.length) return;
    for (const key of S3_KEYS) {
      if (!val[key]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required when S3 is configured`,
        });
      }
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;
