// Read-only SM-5 report (DEP-11): playbacks of Workspace videos by
// non-company viewers, from ViewerAccessLog.
//
//   npm run report:sm5                       # all time
//   npm run report:sm5 -- --since=2026-10-01
//
// Prints the SM-5 count, then allowed/denied counts by path x viewer kind for
// WORKSPACE videos. Exit 1 when SM-5 > 0, else 0.
// Never run against a real database without sign-off.
import { prisma } from "../lib/prisma.js";
import {
  formatReport,
  parseSince,
  sm5ExitCode,
  sm5Where,
  workspaceWhere,
} from "./sm5Report.js";

async function main(): Promise<number> {
  const since = parseSince(process.argv.slice(2));
  const [sm5Count, grouped] = await Promise.all([
    prisma.viewerAccessLog.count({ where: sm5Where(since) }),
    prisma.viewerAccessLog.groupBy({
      by: ["path", "viewerKind", "outcome"],
      where: workspaceWhere(since),
      _count: { _all: true },
    }),
  ]);

  console.log(
    formatReport(
      sm5Count,
      grouped.map((g) => ({
        path: g.path,
        viewerKind: g.viewerKind,
        outcome: g.outcome,
        count: g._count._all,
      })),
      since
    )
  );
  return sm5ExitCode(sm5Count);
}

// The SM-5 result (0/1) wins; any other failure is 2. A failing disconnect
// must never change the code or surface as an unhandled rejection.
async function disconnectQuietly(): Promise<void> {
  try {
    await prisma.$disconnect();
  } catch (err) {
    console.error(err);
  }
}

main()
  .then(
    async (code) => {
      await disconnectQuietly();
      process.exit(code);
    },
    async (err) => {
      console.error(err);
      await disconnectQuietly();
      process.exit(2);
    }
  )
  .catch(() => process.exit(2));
