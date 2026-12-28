// Pure helpers for migrateDrivePermissions.ts (kept apart so they can be
// tested without running the script).

export type MigrationOutcome =
  | "changed"
  | "planned"
  | "already-ok"
  | "skipped-no-owner-token"
  | "skipped-owner-token-invalid"
  | "error-ambiguous-owner"
  | "error-not-found"
  | "error";

export const MIGRATION_OUTCOMES: readonly MigrationOutcome[] = [
  "changed",
  "planned",
  "already-ok",
  "skipped-no-owner-token",
  "skipped-owner-token-invalid",
  "error-ambiguous-owner",
  "error-not-found",
  "error",
];

// Outcomes a human must look at: the file still has its old sharing
const NEEDS_ATTENTION: ReadonlySet<MigrationOutcome> = new Set([
  "skipped-no-owner-token",
  "skipped-owner-token-invalid",
  "error-ambiguous-owner",
  "error-not-found",
  "error",
]);

export function needsAttention(outcome: MigrationOutcome): boolean {
  return NEEDS_ATTENTION.has(outcome);
}

// 0 when every file is done (or planned, on a dry run); 2 when any file was
// skipped or errored, or has grants the migration leaves for a human
// (non-company domains, inherited), so a wrapper can't mistake a partial run
// for success
export function migrationExitCode(
  counts: Readonly<Record<MigrationOutcome, number>>,
  filesWithGrantsNeedingAttention = 0
): 0 | 2 {
  return filesWithGrantsNeedingAttention > 0 ||
    MIGRATION_OUTCOMES.some((o) => needsAttention(o) && counts[o] > 0)
    ? 2
    : 0;
}

export interface DriveFile {
  fileId: string;
  ownerId: string;
  videoId: string;
}

export interface AmbiguousDriveFile {
  fileId: string;
  ownerIds: string[];
  videoIds: string[];
}

export interface VideoDriveKeys {
  id: string;
  userId: string;
  originalKey: unknown;
  processedKey: unknown;
  thumbnailKey: unknown;
  previewSprite: unknown;
}

const DRIVE_PREFIX = "gdrive:";

export function driveFileId(key: unknown): string | null {
  return typeof key === "string" && key.startsWith(DRIVE_PREFIX)
    ? key.slice(DRIVE_PREFIX.length)
    : null;
}

// One entry per Drive file referenced by any video key (original, processed,
// thumbnail, sprite). A file referenced by videos of more than one owner is
// never assigned to either: whose tokens to use can't be decided safely.
export function groupDriveFiles(videos: readonly VideoDriveKeys[]): {
  files: DriveFile[];
  ambiguous: AmbiguousDriveFile[];
} {
  const byFile = new Map<
    string,
    { ownerIds: Set<string>; videoIds: Set<string>; first: DriveFile }
  >();
  for (const video of videos) {
    const sprite = video.previewSprite as { key?: unknown } | null;
    const keys = [
      video.originalKey,
      video.processedKey,
      video.thumbnailKey,
      sprite && typeof sprite === "object" ? sprite.key : undefined,
    ];
    for (const key of keys) {
      const fileId = driveFileId(key);
      if (!fileId) continue;
      const entry = byFile.get(fileId) ?? {
        ownerIds: new Set<string>(),
        videoIds: new Set<string>(),
        first: { fileId, ownerId: video.userId, videoId: video.id },
      };
      entry.ownerIds.add(video.userId);
      entry.videoIds.add(video.id);
      byFile.set(fileId, entry);
    }
  }

  const files: DriveFile[] = [];
  const ambiguous: AmbiguousDriveFile[] = [];
  for (const [fileId, entry] of byFile) {
    if (entry.ownerIds.size > 1) {
      ambiguous.push({
        fileId,
        ownerIds: [...entry.ownerIds],
        videoIds: [...entry.videoIds],
      });
    } else {
      files.push(entry.first);
    }
  }
  return { files, ambiguous };
}

// googleapis (gaxios) errors carry the HTTP status in `code`, `status` or
// `response.status` depending on the version
export function isDriveNotFound(err: unknown): boolean {
  const e = err as {
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown };
  } | null;
  return [e?.code, e?.status, e?.response?.status].some(
    (s) => s === 404 || s === "404"
  );
}

export type OwnerTokens =
  | { kind: "ok"; accessToken: string; refreshToken: string | null }
  | { kind: "no-token" }
  | { kind: "token-invalid"; detail: string };

// Each owner's tokens are resolved once per run — a failed refresh included,
// so a revoked token is not retried for every one of that owner's files
export function cacheOwnerTokens(
  load: (ownerId: string) => Promise<OwnerTokens>
): (ownerId: string) => Promise<OwnerTokens> {
  const cache = new Map<string, Promise<OwnerTokens>>();
  return (ownerId) => {
    let tokens = cache.get(ownerId);
    if (!tokens) {
      tokens = load(ownerId);
      cache.set(ownerId, tokens);
    }
    return tokens;
  };
}
