import { randomBytes } from "node:crypto";
import { envSchema, type EnvConfig } from "./envSchema.js";
import { checkNonProductionEnv, isStaging, mustRefuseBoot } from "./envGuard.js";

function devJwtSecret(): string {
  console.warn(
    "JWT_SECRET is not set: using a random one for this run. Sign-ins end when the server restarts."
  );
  return randomBytes(48).toString("base64url");
}

function loadEnv(): EnvConfig {
  // Staging must never point at production resources, regardless of NODE_ENV
  if (isStaging(process.env.APP_ENV)) {
    const guardErrors = checkNonProductionEnv(process.env);
    if (guardErrors.length > 0) {
      console.error("Staging environment guard failed:");
      for (const message of guardErrors) console.error(`  ${message}`);
      process.exit(1);
    }
  }

  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const formatted = result.error.format();
    const errors: string[] = [];

    for (const [key, value] of Object.entries(formatted)) {
      if (key === "_errors") continue;
      const fieldErrors = value as { _errors?: string[] };
      if (fieldErrors._errors && fieldErrors._errors.length > 0) {
        errors.push(`  ${key}: ${fieldErrors._errors.join(", ")}`);
      }
    }

    console.error("Environment validation failed:");
    console.error(errors.join("\n"));

    if (mustRefuseBoot(Object.keys(formatted), process.env)) {
      process.exit(1);
    }

    console.warn(
      "Running in non-production mode with missing env vars. Some features may not work."
    );

    return envSchema.parse({
      ...process.env,
      DATABASE_URL:
        process.env.DATABASE_URL ||
        "postgresql://postgres:postgres@localhost:5432/screendock",
      // Never a fixed value: a secret printed in public source code would
      // let anyone forge a session. A random one per start means dev
      // sessions end when the server restarts; set JWT_SECRET to keep them.
      JWT_SECRET: process.env.JWT_SECRET || devJwtSecret(),
      // Fixed dev key: tokens stored by a dev server stay readable across
      // restarts. Only reached with APP_ENV unset (mustRefuseBoot, DEP-7)
      GOOGLE_TOKEN_KEY:
        process.env.GOOGLE_TOKEN_KEY ||
        "b3Blbmxvb20tZGV2LWdvb2dsZS10b2tlbi1rZXkhISE=",
      // S3 and AI keys are optional; never fake them, or the server would
      // believe S3/AI are configured and fail on first use
    });
  }

  return result.data;
}

export const env = loadEnv();
