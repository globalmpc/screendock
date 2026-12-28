// Re-run processing for videos stuck as FAILED, e.g. browser recordings that
// failed on the thumbnail step before the duration fix:
//
//   npm run videos:reprocess-failed          # lists them, changes nothing
//   npm run videos:reprocess-failed -- --yes # queues a transcode for each
//
// Each video goes back through the normal transcode job, so it ends READY
// (with or without a transcript) or FAILED again if its source is broken.
// Exit 0 on success, 2 for bad usage or any other failure.
import { pathToFileURL } from "node:url";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { addTranscodeJob, closeQueues, initQueues } from "../utils/queue.js";

const USAGE = "Usage: videos:reprocess-failed [--yes]";

export interface FailedVideo {
  id: string;
  userId: string;
  originalKey: string | null;
}

export async function runReprocessFailed(
  argv: readonly string[],
  deps: {
    findFailed: () => Promise<FailedVideo[]>;
    queue: (video: FailedVideo & { originalKey: string }) => Promise<string | null>;
  },
  log: (line: string) => void = console.log
): Promise<number> {
  const confirm = argv[0] === "--yes";
  if (argv.length > 1 || (argv.length === 1 && !confirm)) {
    log(USAGE);
    return 2;
  }

  const failed = await deps.findFailed();
  const withSource = failed.filter(
    (v): v is FailedVideo & { originalKey: string } => Boolean(v.originalKey)
  );
  const skipped = failed.length - withSource.length;
  log(`FAILED videos: ${failed.length} (${withSource.length} with a source file)`);
  if (skipped > 0) log(`Skipped ${skipped} with no source file to reprocess.`);

  if (!confirm) {
    log("Nothing changed. Run again with --yes to queue them.");
    return 0;
  }

  let queued = 0;
  for (const video of withSource) {
    if (await deps.queue(video)) queued += 1;
  }
  log(`Queued ${queued} of ${withSource.length} for reprocessing.`);
  return queued === withSource.length ? 0 : 2;
}

// Run only as a script, so tests can import runReprocessFailed
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    const wantsQueue = process.argv.includes("--yes");
    if (wantsQueue && !(await initQueues(env.REDIS_URL))) {
      console.error("Redis is not reachable: nothing queued.");
      return 2;
    }
    return runReprocessFailed(process.argv.slice(2), {
      findFailed: () =>
        prisma.video.findMany({
          where: { status: "FAILED" },
          select: { id: true, userId: true, originalKey: true },
        }),
      queue: (video) =>
        addTranscodeJob({
          videoId: video.id,
          originalKey: video.originalKey,
          userId: video.userId,
        }),
    });
  })()
    .catch((err) => {
      console.error(err);
      return 2;
    })
    .then(async (code) => {
      await closeQueues().catch(() => undefined);
      await prisma.$disconnect().catch(() => undefined);
      process.exit(code);
    });
}
