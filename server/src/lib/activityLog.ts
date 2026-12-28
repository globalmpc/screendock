import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";

interface ActivityLogEntry {
  userId?: string | null;
  action: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
  request?: {
    ip?: string;
    headers: { "user-agent"?: string };
  };
}

// Fire-and-forget: activity logging must never slow down or fail a request
export function logActivity(entry: ActivityLogEntry): void {
  prisma.activityLog
    .create({
      data: {
        userId: entry.userId ?? null,
        action: entry.action,
        targetId: entry.targetId ?? null,
        metadata: entry.metadata as Prisma.InputJsonValue | undefined,
        ipAddress: entry.request?.ip ?? null,
        userAgent: entry.request?.headers["user-agent"] ?? null,
       },
    })
    .catch(() => {});
}
