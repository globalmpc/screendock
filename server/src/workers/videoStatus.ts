import type { Job } from "bullmq";
import { prisma } from "../lib/prisma.js";
import {
  notifyVideoProcessingUpdate,
  notifyVideoReady,
} from "../services/notificationService.js";

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// BullMQ retries a failed job; only the last try decides the video's status
export function isFinalAttempt(job: Pick<Job, "attemptsMade" | "opts">): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

// The video plays; whatever optional step is left (thumbnail, transcript,
// summary) is done or skipped, so it is READY, never FAILED
export async function markVideoReady(userId: string, videoId: string): Promise<void> {
  const video = await prisma.video.update({
    where: { id: videoId },
    data: { status: "READY" },
    select: { title: true },
  });
  notifyVideoProcessingUpdate(userId, videoId, "READY", 100);
  notifyVideoReady(userId, videoId, video.title);
}
