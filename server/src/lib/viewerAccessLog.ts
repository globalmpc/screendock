import type { AccessLogPath, ViewerKind, Visibility } from "@prisma/client";
import { prisma } from "./prisma.js";
import { isCompanyEmail } from "./companyAccount.js";

// Viewer access log (DEP-11, SM-5): one append-only row per access
// decision that hands out playable URLs. No IP, no user agent, no email
// local part — only the domain.

export interface ClassifiedViewer {
  kind: ViewerKind;
  userId: string | null;
  emailDomain: string | null;
}

export const ANONYMOUS_VIEWER: ClassifiedViewer = {
  kind: "ANONYMOUS",
  userId: null,
  emailDomain: null,
};

// Same rule as everywhere else, but it keeps what authenticateOptional throws
// away: a verified non-company token is NON_COMPANY, not anonymous. `payload`
// is null for a missing, invalid or expired token; a desktop token is never a
// web credential.
export function classifyViewer(
  payload: unknown,
  domains: readonly string[]
): ClassifiedViewer {
  if (!payload || typeof payload !== "object") return ANONYMOUS_VIEWER;
  const claims = payload as { id?: unknown; email?: unknown; typ?: unknown };
  if (claims.typ === "desktop") return ANONYMOUS_VIEWER;

  const email = typeof claims.email === "string" ? claims.email : null;
  // Only a single "@" with a local part yields a domain
  const parts = email ? email.split("@") : [];
  const domain =
    parts.length === 2 && parts[0] ? parts[1]!.trim().toLowerCase() : "";
  return {
    kind: isCompanyEmail(email, domains) ? "COMPANY" : "NON_COMPANY",
    userId: typeof claims.id === "string" ? claims.id : null,
    emailDomain: domain.length > 0 ? domain : null,
  };
}

export const DEDUPE_WINDOW_MS = 30 * 60 * 1000;

export function dedupeWindowStart(now: Date): Date {
  return new Date(now.getTime() - DEDUPE_WINDOW_MS);
}

export interface ViewerAccessEntry {
  videoId: string;
  visibility: Visibility;
  viewer: ClassifiedViewer;
  path: AccessLogPath;
  // "ALLOWED" or the deny code
  outcome: string;
}

interface WarnLogger {
  warn: (obj: unknown, msg?: string) => void;
}

// Best effort: callers do not await this and it never rejects. At most one
// row per (video, viewer, user, path, outcome, visibility) per 30 minutes.
export async function logViewerAccess(
  entry: ViewerAccessEntry,
  log: WarnLogger,
  now: Date = new Date()
): Promise<void> {
  try {
    const key = {
      videoId: entry.videoId,
      visibility: entry.visibility,
      viewerKind: entry.viewer.kind,
      userId: entry.viewer.userId,
      path: entry.path,
      outcome: entry.outcome,
    };
    const recent = await prisma.viewerAccessLog.findFirst({
      where: { ...key, createdAt: { gte: dedupeWindowStart(now) } },
      select: { id: true },
    });
    if (recent) return;
    await prisma.viewerAccessLog.create({
      data: { ...key, emailDomain: entry.viewer.emailDomain },
    });
  } catch (err) {
    try {
      log.warn({ err, videoId: entry.videoId }, "viewer access log failed");
    } catch {
      // a broken logger must not surface either
    }
  }
}
