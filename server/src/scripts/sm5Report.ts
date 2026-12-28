// Pure helpers for reportSm5.ts (kept apart so they can be tested without a
// database). SM-5 (DEP-11): ALLOWED playbacks of WORKSPACE videos by a
// viewer who is not a Company Account.
import type { AccessLogPath, Prisma, ViewerKind } from "@prisma/client";

export const SM5_PATHS: readonly AccessLogPath[] = ["SHARE", "OWNER", "HLS"];
export const SM5_KINDS: readonly ViewerKind[] = [
  "COMPANY",
  "NON_COMPANY",
  "ANONYMOUS",
];

// `--since=YYYY-MM-DD` (UTC midnight); no flag → all rows. Anything else
// (unknown flags, `--since 2026-10-01`) is an error, not silently ignored.
export function parseSince(args: readonly string[]): Date | null {
  const unknown = args.find((a) => !a.startsWith("--since="));
  if (unknown !== undefined) {
    throw new Error(`Unknown argument "${unknown}" (expected --since=YYYY-MM-DD)`);
  }
  const arg = args.find((a) => a.startsWith("--since="));
  if (!arg) return null;
  const value = arg.slice("--since=".length);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new Error(`Invalid --since "${value}" (expected YYYY-MM-DD)`);
  }
  return date;
}

function sinceFilter(since: Date | null) {
  return since ? { createdAt: { gte: since } } : {};
}

export function sm5Where(since: Date | null): Prisma.ViewerAccessLogWhereInput {
  return {
    outcome: "ALLOWED",
    visibility: "WORKSPACE",
    viewerKind: { not: "COMPANY" },
    ...sinceFilter(since),
  };
}

export function workspaceWhere(
  since: Date | null
): Prisma.ViewerAccessLogWhereInput {
  return { visibility: "WORKSPACE", ...sinceFilter(since) };
}

export interface OutcomeGroup {
  path: AccessLogPath;
  viewerKind: ViewerKind;
  outcome: string;
  count: number;
}

export type PathKindCounts = Record<AccessLogPath, Record<ViewerKind, number>>;

function emptyCounts(): PathKindCounts {
  return Object.fromEntries(
    SM5_PATHS.map((p) => [
      p,
      Object.fromEntries(SM5_KINDS.map((k) => [k, 0])),
    ])
  ) as PathKindCounts;
}

// Allowed vs denied counts by path × viewer kind
export function summarizeGroups(groups: readonly OutcomeGroup[]) {
  const allowed = emptyCounts();
  const denied = emptyCounts();
  for (const g of groups) {
    const target = g.outcome === "ALLOWED" ? allowed : denied;
    target[g.path][g.viewerKind] += g.count;
  }
  return { allowed, denied };
}

// The metric is a threshold of zero: any SM-5 row fails the run
export function sm5ExitCode(sm5Count: number): 0 | 1 {
  return sm5Count > 0 ? 1 : 0;
}

function table(title: string, counts: PathKindCounts): string[] {
  return [
    title,
    ...SM5_PATHS.map(
      (p) =>
        `  ${p.padEnd(6)}` +
        SM5_KINDS.map((k) => `${k}=${counts[p][k]}`).join("  ")
    ),
  ];
}

export function formatReport(
  sm5Count: number,
  groups: readonly OutcomeGroup[],
  since: Date | null
): string {
  const { allowed, denied } = summarizeGroups(groups);
  return [
    `Since: ${since ? since.toISOString().slice(0, 10) : "all time"}`,
    `SM-5 (ALLOWED, WORKSPACE, non-company): ${sm5Count}`,
    "",
    ...table("WORKSPACE allowed, by path x viewer kind", allowed),
    "",
    ...table("WORKSPACE denied, by path x viewer kind", denied),
  ].join("\n");
}
