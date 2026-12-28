import type { JobsOptions } from "bullmq";
import type {
  TranscodeJobPayload,
  TranscriptionJobPayload,
  SummaryJobPayload,
} from "../types/index.js";

// Redis/BullMQ is optional — queues are only initialized when Redis is available
let connection: import("ioredis").default | null = null;
let transcodeQueue: import("bullmq").Queue<TranscodeJobPayload> | null = null;
let transcriptionQueue: import("bullmq").Queue<TranscriptionJobPayload> | null = null;
let summaryQueue: import("bullmq").Queue<SummaryJobPayload> | null = null;
let initialized = false;

export async function initQueues(redisUrl: string): Promise<boolean> {
  try {
    const IORedis = (await import("ioredis")).default;
    const { Queue } = await import("bullmq");

    connection = new IORedis(redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
      retryStrategy: () => null, // Don't retry — Redis is optional
    });

    await connection.connect();

    // Redis was optional at start-up (no retry above, so a missing Redis
    // fails fast). Once it is in use, reconnect after an outage: without
    // this, one dropped link left every later job failing until a restart
    connection.options.retryStrategy = (attempt: number) =>
      Math.min(attempt * 500, 5000);
    connection.on("error", () => {
      // Reported through isQueueAvailable(); ioredis keeps reconnecting
    });

    const defaultJobOptions = {
      attempts: 3,
      backoff: { type: "exponential" as const, delay: 5000 },
      removeOnComplete: { count: 100, age: 24 * 3600 },
      removeOnFail: { count: 50, age: 7 * 24 * 3600 },
    };

    transcodeQueue = new Queue<TranscodeJobPayload>("transcode", {
      connection,
      defaultJobOptions,
    });

    transcriptionQueue = new Queue<TranscriptionJobPayload>("transcription", {
      connection,
      defaultJobOptions,
    });

    summaryQueue = new Queue<SummaryJobPayload>("summary", {
      connection,
      defaultJobOptions,
    });

    initialized = true;
    return true;
  } catch {
    console.warn("Redis not available — job queues disabled.");
    return false;
  }
}

const ADD_JOB_TIMEOUT_MS = 5000;

// A job added just as Redis drops would wait for the reconnect and hold the
// request open; fail it instead so the caller can fall back
function withinTimeout<T>(adding: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("The job queue did not answer in time")),
      ADD_JOB_TIMEOUT_MS
    );
  });
  // The late result of an abandoned add is of no interest
  adding.catch(() => undefined);
  return Promise.race([adding, timeout]).finally(() => clearTimeout(timer));
}

export async function addTranscodeJob(
  payload: TranscodeJobPayload,
  options?: JobsOptions
): Promise<string | null> {
  if (!transcodeQueue) {
    console.warn("Transcode queue not available (Redis not connected)");
    return null;
  }
  const job = await withinTimeout(
    transcodeQueue.add(`transcode-${payload.videoId}`, payload, {
      priority: 1,
      ...options,
    })
  );
  return job.id ?? payload.videoId;
}

export async function addTranscriptionJob(
  payload: TranscriptionJobPayload,
  options?: JobsOptions
): Promise<string | null> {
  if (!transcriptionQueue) {
    console.warn("Transcription queue not available (Redis not connected)");
    return null;
  }
  const job = await withinTimeout(
    transcriptionQueue.add(`transcription-${payload.videoId}`, payload, {
      priority: 2,
      ...options,
    })
  );
  return job.id ?? payload.videoId;
}

export async function addSummaryJob(
  payload: SummaryJobPayload,
  options?: JobsOptions
): Promise<string | null> {
  if (!summaryQueue) {
    console.warn("Summary queue not available (Redis not connected)");
    return null;
  }
  const job = await withinTimeout(
    summaryQueue.add(`summary-${payload.videoId}`, payload, {
      priority: 3,
      ...options,
    })
  );
  return job.id ?? payload.videoId;
}

export async function closeQueues(): Promise<void> {
  if (!initialized) return;
  await Promise.all([
    transcodeQueue?.close(),
    transcriptionQueue?.close(),
    summaryQueue?.close(),
  ].filter(Boolean));
  connection?.disconnect();
}

// True only while Redis is connected: during an outage callers take their
// no-queue path instead of waiting on a connection that is down
export function isQueueAvailable(): boolean {
  return initialized && connection?.status === "ready";
}

export { connection as redisConnection };
