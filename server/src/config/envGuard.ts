// Pure helpers for non-production (staging) environments. No process.env reads
// at import time so they can be unit-tested without side effects.

/**
 * Production hostnames a staging server must never point at, from the
 * comma-separated PRODUCTION_HOSTS env var (lowercased, trailing dot dropped).
 */
export function parseProductionHosts(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase().replace(/\.$/, ""))
    .filter(Boolean);
}

const DEFAULT_DRIVE_FOLDER = "ScreenDock";

/** True when APP_ENV selects staging (tolerates case and stray whitespace). */
export function isStaging(appEnv: string | undefined): boolean {
  return appEnv?.trim().toLowerCase() === "staging";
}

/**
 * Returns one error message per problem; empty array means the env is safe
 * for a non-production deployment.
 */
export function checkNonProductionEnv(
  vars: Record<string, string | undefined>
): string[] {
  const errors: string[] = [];
  const productionHosts = parseProductionHosts(vars.PRODUCTION_HOSTS);

  const checkUrl = (name: string, required: boolean) => {
    const value = vars[name];
    if (!value) {
      if (required) errors.push(`${name} is required in staging`);
      return;
    }
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      errors.push(`${name} is not a valid URL`);
      return;
    }
    if (url.protocol !== "https:") {
      errors.push(`${name} must use https in staging`);
    }
    // Strip a trailing dot: "app.example.com." resolves to production too
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (productionHosts.includes(host)) {
      errors.push(`${name} points at a production host (${url.hostname})`);
    }
  };

  checkUrl("SERVER_URL", true);
  checkUrl("CLIENT_URL", true);
  // Required: unset falls back to a localhost callback in the Google code
  checkUrl("GOOGLE_REDIRECT_URI", true);

  const folder = vars.GOOGLE_DRIVE_FOLDER_NAME?.trim();
  if (!folder) {
    errors.push("GOOGLE_DRIVE_FOLDER_NAME must be set in staging");
  } else if (folder.toLowerCase() === DEFAULT_DRIVE_FOLDER.toLowerCase()) {
    errors.push(
      `GOOGLE_DRIVE_FOLDER_NAME must not be "${DEFAULT_DRIVE_FOLDER}" (the production folder)`
    );
  }

  return errors;
}

/** Drive folder name for recordings: env override or the production default. */
export function driveFolderName(
  env: Record<string, string | undefined> = process.env
): string {
  return env.GOOGLE_DRIVE_FOLDER_NAME?.trim() || DEFAULT_DRIVE_FOLDER;
}

/** Escape a value for use inside a single-quoted Drive `q` string. */
export function escapeDriveQuery(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

// Secrets whose dev fallback is committed to the repo: a forgeable JWT_SECRET
// or a public GOOGLE_TOKEN_KEY (DEP-7) must never reach a deployed server
const SECRET_KEYS = ["JWT_SECRET", "GOOGLE_TOKEN_KEY"];

/**
 * True when a failed env validation must stop the boot. Dev fallbacks are only
 * for a local dev server, so a failed secret refuses under any APP_ENV
 * (staging, production, development…).
 */
export function mustRefuseBoot(
  failedKeys: readonly string[],
  vars: Record<string, string | undefined>
): boolean {
  if (vars.NODE_ENV === "production") return true;
  const isLocalDev = !vars.APP_ENV?.trim();
  return !isLocalDev && failedKeys.some((k) => SECRET_KEYS.includes(k));
}
