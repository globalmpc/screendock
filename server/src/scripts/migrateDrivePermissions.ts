// One-off migration (DEP-3): move existing Drive files from "anyone with
// the link" to company-domain-only sharing.
//
//   npm run drive:migrate-permissions             # dry run: prints the plan
//   npm run drive:migrate-permissions -- --apply  # writes the changes
//
// Uses each video owner's stored Google tokens. Files whose owner has no
// token or a token that no longer refreshes, files referenced by videos of
// more than one owner, files Drive can't find (404) or fails on, changes that
// did not apply, and grants left for a human (non-company domains, inherited
// grants) are listed in their own sections and make the script exit with
// code 2 (0 when all is done).
// Never run against a real database or Drive without sign-off.
import { prisma } from "../lib/prisma.js";
import { googleTokenData, readGoogleTokens } from "../lib/googleTokens.js";
import { env } from "../config/env.js";
import {
  applyPermissionPlan,
  listFilePermissions,
  planPermissionChanges,
  refreshTokensOrThrow,
} from "../services/driveService.js";
import {
  MIGRATION_OUTCOMES,
  cacheOwnerTokens,
  groupDriveFiles,
  isDriveNotFound,
  migrationExitCode,
  type DriveFile,
  type MigrationOutcome as Outcome,
  type OwnerTokens,
} from "./migrationReport.js";

async function collectDriveFiles() {
  const videos = await prisma.video.findMany({
    select: {
      id: true,
      userId: true,
      originalKey: true,
      processedKey: true,
      thumbnailKey: true,
      previewSprite: true,
    },
  });
  return groupDriveFiles(videos);
}

async function loadOwnerTokens(
  ownerId: string,
  apply: boolean
): Promise<OwnerTokens> {
  const owner = await prisma.user.findUnique({
    where: { id: ownerId },
    select: { googleAccessToken: true, googleRefreshToken: true },
  });
  const tokens = readGoogleTokens(ownerId, owner);
  if (!tokens) return { kind: "no-token" };

  let refreshed;
  try {
    refreshed = await refreshTokensOrThrow(
      tokens.accessToken,
      tokens.refreshToken
    );
  } catch (err) {
    return {
      kind: "token-invalid",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
  // A dry run writes nothing, not even refreshed tokens
  if (apply && refreshed.updated) {
    await prisma.user.update({
      where: { id: ownerId },
      data: googleTokenData(ownerId, refreshed),
    });
  }
  return {
    kind: "ok",
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken,
  };
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const domains = env.COMPANY_EMAIL_DOMAINS;
  if (domains.length === 0) {
    console.log(
      "COMPANY_EMAIL_DOMAINS is empty: files are not shared with any domain, so there is nothing to migrate."
    );
    return;
  }
  console.log(
    `${apply ? "APPLY" : "DRY RUN"} — target domains: ${domains.join(", ")}`
  );

  const { files, ambiguous } = await collectDriveFiles();
  console.log(
    `Found ${files.length + ambiguous.length} Drive file(s) referenced by videos.\n`
  );

  const ownerTokens = cacheOwnerTokens((ownerId) =>
    loadOwnerTokens(ownerId, apply)
  );
  const counts = Object.fromEntries(
    MIGRATION_OUTCOMES.map((o) => [o, 0])
  ) as Record<Outcome, number>;
  const skipped: Array<DriveFile & { outcome: Outcome; detail: string }> = [];
  const errored: Array<DriveFile & { outcome: Outcome; detail: string }> = [];
  const attention: Array<DriveFile & { notes: string[] }> = [];

  // Never pick one owner's tokens for a file several owners' videos reference
  counts["error-ambiguous-owner"] = ambiguous.length;
  for (const file of ambiguous) {
    console.log(
      `${"error-ambiguous-owner".padEnd(28)} file=${file.fileId} owners=${file.ownerIds.join(",")}`
    );
  }

  for (const file of files) {
    let outcome: Outcome;
    let detail = "";
    try {
      const tokens = await ownerTokens(file.ownerId);
      if (tokens.kind === "no-token") {
        outcome = "skipped-no-owner-token";
      } else if (tokens.kind === "token-invalid") {
        outcome = "skipped-owner-token-invalid";
        detail = `token refresh failed: ${tokens.detail}`;
      } else {
        const existing = await listFilePermissions(
          tokens.accessToken,
          tokens.refreshToken,
          file.fileId
        );
        const plan = planPermissionChanges(existing, domains);
        if (plan.needsAttention.length > 0) {
          attention.push({ ...file, notes: plan.needsAttention });
        }
        if (plan.add.length === 0 && plan.remove.length === 0) {
          outcome = "already-ok";
        } else {
          detail = `add ${plan.add.map((p) => p.domain).join(",") || "-"}; remove ${plan.remove.length} anyone/incorrect domain grant(s)`;
          if (apply) {
            const failures = await applyPermissionPlan(
              tokens.accessToken,
              tokens.refreshToken,
              file.fileId,
              plan
            );
            if (failures.length > 0) {
              outcome = "error";
              detail = `${detail}; NOT applied: ${failures.join("; ")}`;
            } else {
              outcome = "changed";
            }
          } else {
            outcome = "planned";
          }
        }
      }
    } catch (err) {
      outcome = isDriveNotFound(err) ? "error-not-found" : "error";
      detail = err instanceof Error ? err.message : String(err);
    }

    counts[outcome] += 1;
    if (
      outcome === "skipped-no-owner-token" ||
      outcome === "skipped-owner-token-invalid"
    ) {
      skipped.push({ ...file, outcome, detail });
    }
    if (outcome === "error" || outcome === "error-not-found") {
      errored.push({ ...file, outcome, detail });
    }
    console.log(
      `${outcome.padEnd(28)} file=${file.fileId} video=${file.videoId}${detail ? ` — ${detail}` : ""}`
    );
  }

  console.log("\nSummary:");
  for (const [outcome, count] of Object.entries(counts)) {
    console.log(`  ${outcome.padEnd(28)} ${count}`);
  }
  console.log(`  ${"files needing attention".padEnd(28)} ${attention.length}`);
  if (!apply && counts.planned > 0) {
    console.log("\nDry run only — re-run with --apply to write these changes.");
  }

  if (skipped.length > 0) {
    console.log(
      `\n=== SKIPPED: owner has no Drive token or it no longer refreshes (${skipped.length}) — sharing NOT changed, needs attention ===`
    );
    for (const file of skipped) {
      console.log(
        `  ${file.outcome.padEnd(28)} file=${file.fileId} video=${file.videoId} owner=${file.ownerId}${file.detail ? ` — ${file.detail}` : ""}`
      );
    }
  }
  if (ambiguous.length > 0) {
    console.log(
      `\n=== AMBIGUOUS OWNER: file referenced by videos of more than one owner (${ambiguous.length}) — sharing NOT changed, needs attention ===`
    );
    for (const file of ambiguous) {
      console.log(
        `  file=${file.fileId} owners=${file.ownerIds.join(",")} videos=${file.videoIds.join(",")}`
      );
    }
  }
  if (errored.length > 0) {
    console.log(
      `\n=== ERRORS: Drive refused, could not find the file, or some changes did not apply (${errored.length}) — needs attention ===`
    );
    for (const file of errored) {
      console.log(
        `  ${file.outcome.padEnd(16)} file=${file.fileId} video=${file.videoId} owner=${file.ownerId} — ${file.detail}`
      );
    }
  }
  if (attention.length > 0) {
    console.log(
      `\n=== NEEDS ATTENTION: grants the migration does not change (${attention.length} file(s)) ===`
    );
    for (const file of attention) {
      console.log(`  file=${file.fileId} video=${file.videoId} owner=${file.ownerId}`);
      for (const note of file.notes) console.log(`    - ${note}`);
    }
  }

  process.exitCode = migrationExitCode(counts, attention.length);
  if (process.exitCode !== 0) {
    console.log(
      "\nExit code 2: some files were skipped, errored or need attention (see above)."
    );
  }
}

main()
  .catch((err) => {
    console.error("Permission migration failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
