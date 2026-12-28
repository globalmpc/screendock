import { Worker, type Job } from "bullmq";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { generateSummary } from "../services/summaryService.js";
import {
  notifyVideoReady,
  notifyVideoProcessingUpdate,
} from "../services/notificationService.js";
import { isFinalAttempt, markVideoReady } from "./videoStatus.js";
import { env } from "../config/env.js";
import IORedis from "ioredis";
import type {
  SummaryJobPayload,
  TranscriptionSegment,
} from "../types/index.js";


const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

async function processSummaryJob(
  job: Job<SummaryJobPayload>
): Promise<void> {
  const { videoId, userId } = job.data;

  try {
    await prisma.video.update({
      where: { id: videoId },
      data: { status: "SUMMARIZING" },
    });

    notifyVideoProcessingUpdate(userId, videoId, "SUMMARIZING", 10);
    await job.updateProgress(10);

    const transcription = await prisma.transcription.findUnique({
      where: { videoId },
    });

    if (!transcription) {
      throw new Error(`No transcription found for video ${videoId}`);
    }

    await job.updateProgress(20);
    notifyVideoProcessingUpdate(userId, videoId, "SUMMARIZING", 20);

    const segments = transcription.segments as unknown as TranscriptionSegment[];

    const result = await generateSummary(transcription.fullText, segments);

    await job.updateProgress(80);
    notifyVideoProcessingUpdate(userId, videoId, "SUMMARIZING", 80);

    const video = await prisma.video.update({
      where: { id: videoId },
      data: {
        summary: result.summary,
        chapters: result.chapters as unknown as Prisma.InputJsonValue,
        keyPoints: result.keyPoints,
        status: "READY",
      },
    });

    await job.updateProgress(100);

    notifyVideoReady(userId, videoId, video.title);
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown summary error";

    // The video and its transcript are fine: a summary problem leaves it
    // READY without a summary instead of FAILED (only after the last retry)
    if (isFinalAttempt(job)) {
      await markVideoReady(userId, videoId);
    }

    throw new Error(
      `Summary generation failed for video ${videoId}: ${errorMessage}`
    );
  }
}

export function startSummaryWorker(): Worker<SummaryJobPayload> {
  const worker = new Worker<SummaryJobPayload>(
    "summary",
    processSummaryJob,
    {
      connection,
      concurrency: 3,
      limiter: {
        max: 10,
        duration: 60000,
      },
    }
  );

  worker.on("completed", (job) => {
    console.log(
      `Summary job ${job.id} completed for video ${job.data.videoId}`
    );
  });

  worker.on("failed", (job, error) => {
    console.error(
      `Summary job ${job?.id} failed for video ${job?.data.videoId}:`,
      error.message
    );
  });

  worker.on("error", (error) => {
    console.error("Summary worker error:", error);
  });

  return worker;
}
