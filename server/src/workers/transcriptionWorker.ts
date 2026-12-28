import { Worker, type Job } from "bullmq";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { downloadFromS3 } from "../utils/s3.js";
import { transcribe } from "../services/transcriptionService.js";
import { addSummaryJob } from "../utils/queue.js";
import { notifyVideoProcessingUpdate } from "../services/notificationService.js";
import { summaryEnabled } from "../config/ai.js";
import { isFinalAttempt, markVideoReady } from "./videoStatus.js";
import { env } from "../config/env.js";
import IORedis from "ioredis";
import type { TranscriptionJobPayload } from "../types/index.js";


const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

async function processTranscriptionJob(
  job: Job<TranscriptionJobPayload>
): Promise<void> {
  const { videoId, audioKey, userId } = job.data;
  const tempDir = mkdtempSync(
    join(tmpdir(), `screendock-transcription-${videoId}-`)
  );
  const audioPath = join(tempDir, "audio.mp3");

  try {
    await prisma.video.update({
      where: { id: videoId },
      data: { status: "TRANSCRIBING" },
    });

    notifyVideoProcessingUpdate(userId, videoId, "TRANSCRIBING", 10);
    await job.updateProgress(10);

    await downloadFromS3(audioKey, audioPath);

    await job.updateProgress(30);
    notifyVideoProcessingUpdate(userId, videoId, "TRANSCRIBING", 30);

    const result = await transcribe(audioPath);

    await job.updateProgress(70);
    notifyVideoProcessingUpdate(userId, videoId, "TRANSCRIBING", 70);

    await prisma.transcription.upsert({
      where: { videoId },
      create: {
        videoId,
        fullText: result.fullText,
        segments: result.segments as unknown as Prisma.InputJsonValue,
        language: result.language,
      },
      update: {
        fullText: result.fullText,
        segments: result.segments as unknown as Prisma.InputJsonValue,
        language: result.language,
      },
    });

    // No Anthropic key: keep the transcript, skip the summary
    if (!summaryEnabled) {
      await markVideoReady(userId, videoId);
      await job.updateProgress(100);
      return;
    }

    await prisma.video.update({
      where: { id: videoId },
      data: { status: "SUMMARIZING" },
    });

    await job.updateProgress(90);
    notifyVideoProcessingUpdate(userId, videoId, "SUMMARIZING", 90);

    await addSummaryJob({
      videoId,
      userId,
    });

    await job.updateProgress(100);
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown transcription error";

    // The video already plays: a transcript problem leaves it READY without
    // a transcript instead of FAILED (only after the last retry)
    if (isFinalAttempt(job)) {
      await markVideoReady(userId, videoId);
    }

    throw new Error(
      `Transcription failed for video ${videoId}: ${errorMessage}`
    );
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
}

export function startTranscriptionWorker(): Worker<TranscriptionJobPayload> {
  const worker = new Worker<TranscriptionJobPayload>(
    "transcription",
    processTranscriptionJob,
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
      `Transcription job ${job.id} completed for video ${job.data.videoId}`
    );
  });

  worker.on("failed", (job, error) => {
    console.error(
      `Transcription job ${job?.id} failed for video ${job?.data.videoId}:`,
      error.message
    );
  });

  worker.on("error", (error) => {
    console.error("Transcription worker error:", error);
  });

  return worker;
}
