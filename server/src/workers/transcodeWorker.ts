import { Worker, type Job } from "bullmq";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { googleTokenData, readGoogleTokens } from "../lib/googleTokens.js";
import {
  mkdtempSync,
  readdirSync,
  rmSync,
  createReadStream,
  statSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { downloadFromS3, uploadFileToS3 } from "../utils/s3.js";
import { transcodeToHLS } from "../services/transcodeService.js";
import { generateThumbnailFromVideo } from "../services/thumbnailService.js";
import {
  generateProcessedKey,
  generateThumbnailKey,
  generateAudioKey,
  generateHLSSegmentKey,
  generateSpriteKey,
} from "../services/uploadService.js";
import { extractAudio, getMetadata, transcodeToMp4 } from "../services/transcodeService.js";
import { generateSpriteSheet, playlistDurationSeconds } from "../utils/ffmpeg.js";
import {
  downloadFromDrive,
  uploadToDrive,
  deleteFromDrive,
  shareWithCompanyOrWarn,
  getOrCreateScreenDockFolder,
  refreshTokensIfNeeded,
} from "../services/driveService.js";
import { addTranscriptionJob } from "../utils/queue.js";
import { transcriptionEnabled } from "../config/ai.js";
import { notifyVideoProcessingUpdate } from "../services/notificationService.js";
import { errorText, isFinalAttempt, markVideoReady } from "./videoStatus.js";
import { cacheMediaFromFile } from "../services/mediaCache.js";
import { forgetDriveFile } from "../modules/drive/drive.service.js";
import { env } from "../config/env.js";
import IORedis from "ioredis";
import type { TranscodeJobPayload } from "../types/index.js";


const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

function getMimeForExtension(ext: string): string {
  const mimeMap: Record<string, string> = {
    ".m3u8": "application/vnd.apple.mpegurl",
    ".ts": "video/mp2t",
    ".mp4": "video/mp4",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".mp3": "audio/mpeg",
  };
  return mimeMap[ext] ?? "application/octet-stream";
}

// Drive-stored videos: compress to a streamable faststart MP4 and swap the
// Drive file in place. The video stays READY (playable as the original WebM)
// the whole time — this is a background optimization, so failures leave the
// original untouched instead of marking the video FAILED.
async function processDriveTranscodeJob(
  job: Job<TranscodeJobPayload>
): Promise<void> {
  const { videoId, originalKey, userId } = job.data;
  const sourceFileId = originalKey.replace("gdrive:", "");
  const tempDir = mkdtempSync(join(tmpdir(), `screendock-drive-${videoId}-`));
  const inputPath = join(tempDir, "input.webm");
  const outputPath = join(tempDir, "optimized.mp4");
  const spritePath = join(tempDir, "sprite.jpg");
  const thumbnailPath = join(tempDir, "thumbnail.jpg");

  try {
    const owner = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        googleAccessToken: true,
        googleRefreshToken: true,
        googleDriveFolder: true,
      },
    });

    const tokens = readGoogleTokens(userId, owner);
    if (!owner || !tokens) {
      return;
    }

    const { accessToken, refreshToken, updated } = await refreshTokensIfNeeded(
      tokens.accessToken,
      tokens.refreshToken
    );

    if (updated) {
      await prisma.user.update({
        where: { id: userId },
        data: googleTokenData(userId, { accessToken, refreshToken }),
      });
    }

    await downloadFromDrive(accessToken, refreshToken, sourceFileId, inputPath);
    await job.updateProgress(25);

    const video = await prisma.video.findUnique({
      where: { id: videoId },
      select: { title: true, duration: true, thumbnailKey: true },
    });
    const safeTitle =
      (video?.title ?? "recording").replace(/[^a-zA-Z0-9\s\-_]/g, "").trim() ||
      "recording";
    const fileName = `${safeTitle}-${videoId.slice(0, 8)}.mp4`;

    const folderId = await getOrCreateScreenDockFolder(
      accessToken,
      refreshToken,
      owner.googleDriveFolder
    );

    // Extension recordings have no client-generated thumbnail — create one
    // from the WebM right away so the video card is never blank
    if (!video?.thumbnailKey) {
      try {
        await generateThumbnailFromVideo(inputPath, thumbnailPath);
        const thumbnailUpload = await uploadToDrive(
          accessToken,
          refreshToken,
          createReadStream(thumbnailPath),
          `${safeTitle}-${videoId.slice(0, 8)}-thumb.jpg`,
          "image/jpeg",
          folderId
        );
        await shareWithCompanyOrWarn(accessToken, refreshToken, thumbnailUpload.fileId);
        await prisma.video.update({
          where: { id: videoId },
          data: { thumbnailKey: `gdrive:${thumbnailUpload.fileId}` },
        });
      } catch {
        // Thumbnail is optional
      }
    }

    // Generate the seek-preview sprite from the original WebM FIRST so hover
    // previews appear within seconds, while the slower MP4 transcode runs after
    try {
      const spriteDuration =
        video?.duration || (await getMetadata(inputPath)).duration;
      if (spriteDuration > 0) {
        const spriteMeta = await generateSpriteSheet(
          inputPath,
          spritePath,
          spriteDuration
        );
        const spriteUpload = await uploadToDrive(
          accessToken,
          refreshToken,
          createReadStream(spritePath),
          `${safeTitle}-${videoId.slice(0, 8)}-sprite.jpg`,
          "image/jpeg",
          folderId
        );
        await shareWithCompanyOrWarn(accessToken, refreshToken, spriteUpload.fileId);
        await prisma.video.update({
          where: { id: videoId },
          data: {
            previewSprite: { key: `gdrive:${spriteUpload.fileId}`, ...spriteMeta },
          },
        });
        await cacheMediaFromFile(spriteUpload.fileId, spritePath, "image/jpeg");
      }
    } catch {
      // Preview sprite is optional — playback works without it
    }
    await job.updateProgress(40);

    await transcodeToMp4(inputPath, outputPath);
    const metadata = await getMetadata(outputPath);
    await job.updateProgress(75);

    const mp4SizeBytes = statSync(outputPath).size;
    const uploadResult = await uploadToDrive(
      accessToken,
      refreshToken,
      createReadStream(outputPath),
      fileName,
      "video/mp4",
      folderId
    );
    await shareWithCompanyOrWarn(accessToken, refreshToken, uploadResult.fileId);
    await job.updateProgress(90);

    await prisma.video.update({
      where: { id: videoId },
      data: {
        originalKey: `gdrive:${uploadResult.fileId}`,
        processedKey: `gdrive:${uploadResult.fileId}`,
        mimeType: "video/mp4",
        duration: metadata.duration,
        resolution: metadata.resolution,
        fileSize: BigInt(mp4SizeBytes),
      },
    });

    // Pre-warm the media cache with the MP4 we already have on disk, so even
    // the first viewer streams from local disk instead of waiting on Drive
    await cacheMediaFromFile(uploadResult.fileId, outputPath, "video/mp4");

    try {
      await deleteFromDrive(accessToken, refreshToken, sourceFileId);
    } catch {
      // Original stays on Drive if delete fails — harmless leftover
    }
    forgetDriveFile(sourceFileId);

    notifyVideoProcessingUpdate(userId, videoId, "READY", 100);
    await job.updateProgress(100);
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
}

async function processTranscodeJob(job: Job<TranscodeJobPayload>): Promise<void> {
  const { videoId, originalKey, userId } = job.data;

  if (originalKey.startsWith("gdrive:")) {
    return processDriveTranscodeJob(job);
  }
  const tempDir = mkdtempSync(join(tmpdir(), `screendock-transcode-${videoId}-`));
  const inputPath = join(tempDir, "input.webm");
  const hlsDir = join(tempDir, "hls");
  const thumbnailPath = join(tempDir, "thumbnail.jpg");
  const audioPath = join(tempDir, "audio.mp3");

  try {
    await prisma.video.update({
      where: { id: videoId },
      data: { status: "PROCESSING" },
    });

    notifyVideoProcessingUpdate(userId, videoId, "PROCESSING", 10);

    await job.updateProgress(10);

    await downloadFromS3(originalKey, inputPath);

    await job.updateProgress(20);
    notifyVideoProcessingUpdate(userId, videoId, "PROCESSING", 20);

    const metadata = await getMetadata(inputPath);

    await prisma.video.update({
      where: { id: videoId },
      data: {
        duration: metadata.duration,
        resolution: metadata.resolution,
      },
    });

    await job.updateProgress(30);
    notifyVideoProcessingUpdate(userId, videoId, "PROCESSING", 30);

    const { mkdirSync } = await import("node:fs");
    mkdirSync(hlsDir, { recursive: true });

    const hlsResult = await transcodeToHLS(inputPath, hlsDir);

    // Browser recordings have no duration in the WebM: take it from the
    // HLS playlist we just wrote
    if (metadata.duration <= 0 && hlsResult.segmentFiles[0]) {
      metadata.duration = Math.round(
        playlistDurationSeconds(readFileSync(hlsResult.segmentFiles[0], "utf-8"))
      );
      if (metadata.duration > 0) {
        await prisma.video.update({
          where: { id: videoId },
          data: { duration: metadata.duration },
        });
      }
    }

    await job.updateProgress(60);
    notifyVideoProcessingUpdate(userId, videoId, "PROCESSING", 60);

    const processedKey = generateProcessedKey(userId, videoId);
    const hlsFiles = readdirSync(hlsDir);

    for (const file of hlsFiles) {
      const filePath = join(hlsDir, file);
      const ext = file.substring(file.lastIndexOf("."));
      const s3Key =
        file === "master.m3u8"
          ? processedKey
          : generateHLSSegmentKey(userId, videoId, file);

      await uploadFileToS3(s3Key, filePath, getMimeForExtension(ext));
    }

    // Mark playable as soon as the HLS rendition is uploaded — thumbnail and
    // audio extraction continue below without blocking playback
    await prisma.video.update({
      where: { id: videoId },
      data: {
        processedKey,
        status: "TRANSCRIBING",
      },
    });

    await job.updateProgress(75);
    notifyVideoProcessingUpdate(userId, videoId, "TRANSCRIBING", 75);

    // From here the video is playable: a thumbnail, sprite or AI problem must
    // never mark it FAILED
    let thumbnailKey: string | undefined;
    try {
      await generateThumbnailFromVideo(inputPath, thumbnailPath);
      const key = generateThumbnailKey(userId, videoId);
      await uploadFileToS3(key, thumbnailPath, "image/jpeg");
      thumbnailKey = key;
    } catch (error) {
      console.warn(`Thumbnail skipped for video ${videoId}:`, errorText(error));
    }

    let previewSprite: Prisma.InputJsonValue | undefined;
    try {
      if (metadata.duration <= 0) throw new Error("unknown duration");
      const spritePath = join(tempDir, "sprite.jpg");
      const spriteMeta = await generateSpriteSheet(
        inputPath,
        spritePath,
        metadata.duration
      );
      const spriteKey = generateSpriteKey(userId, videoId);
      await uploadFileToS3(spriteKey, spritePath, "image/jpeg");
      previewSprite = { key: spriteKey, ...spriteMeta };
    } catch {
      // Preview sprite is optional — playback works without it
    }

    if (thumbnailKey || previewSprite) {
      await prisma.video.update({
        where: { id: videoId },
        data: {
          ...(thumbnailKey ? { thumbnailKey } : {}),
          ...(previewSprite ? { previewSprite } : {}),
        },
      });
    }

    await job.updateProgress(85);

    // AI transcript is optional: no key, no audio track or a failed upload
    // just leaves the video READY without a transcript
    if (!transcriptionEnabled) {
      await markVideoReady(userId, videoId);
      await job.updateProgress(100);
      return;
    }
    try {
      notifyVideoProcessingUpdate(userId, videoId, "TRANSCRIBING", 85);
      await extractAudio(inputPath, audioPath);
      const audioKey = generateAudioKey(userId, videoId);
      await uploadFileToS3(audioKey, audioPath, "audio/mpeg");

      await job.updateProgress(90);
      notifyVideoProcessingUpdate(userId, videoId, "TRANSCRIBING", 90);

      await addTranscriptionJob({
        videoId,
        audioKey,
        userId,
      });
    } catch (error) {
      console.warn(`Transcript skipped for video ${videoId}:`, errorText(error));
      await markVideoReady(userId, videoId);
    }

    await job.updateProgress(100);
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown transcode error";

    // Only the last retry marks it FAILED: the video never became playable
    if (isFinalAttempt(job)) {
      await prisma.video.update({
        where: { id: videoId },
        data: { status: "FAILED" },
      });
      notifyVideoProcessingUpdate(userId, videoId, "FAILED", 0);
    }

    throw new Error(`Transcode failed for video ${videoId}: ${errorMessage}`);
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  }
}

export function startTranscodeWorker(): Worker<TranscodeJobPayload> {
  const worker = new Worker<TranscodeJobPayload>(
    "transcode",
    processTranscodeJob,
    {
      connection,
      concurrency: 2,
      limiter: {
        max: 4,
        duration: 60000,
      },
    }
  );

  worker.on("completed", (job) => {
    console.log(`Transcode job ${job.id} completed for video ${job.data.videoId}`);
  });

  worker.on("failed", (job, error) => {
    console.error(
      `Transcode job ${job?.id} failed for video ${job?.data.videoId}:`,
      error.message
    );
  });

  worker.on("error", (error) => {
    console.error("Transcode worker error:", error);
  });

  return worker;
}
