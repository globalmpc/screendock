// One-off backfill (DEP-7): encrypt Google tokens still stored in plain
// text, so nobody has to reconnect Drive.
//
//   npm run tokens:encrypt             # dry run: prints how many users
//   npm run tokens:encrypt -- --apply  # writes the changes
//
// Only columns still in plain text are rewritten; a rerun encrypts 0. Prints
// counts only, never a token or ciphertext. Exit 0 on success, 1 for bad
// usage or any failure (a DB error included).
//
// Refuses to run unless GOOGLE_TOKEN_KEY is set in the shell: outside
// production env.ts falls back to the public dev key, and nothing here loads
// .env. Refuses to write if any existing v1: value doesn't decrypt under the
// key (a key mismatch would mix two keys in one table).
// Never run --apply against a real database without sign-off.
import { pathToFileURL } from "node:url";
import { prisma } from "../lib/prisma.js";
import {
  encryptLegacyGoogleTokens,
  isEncryptedGoogleToken,
  isReadableGoogleToken,
} from "../lib/googleTokens.js";

const USAGE = "Usage: tokens:encrypt [--apply]";

export async function runEncryptGoogleTokens(
  argv: readonly string[],
  log: (line: string) => void = console.log
): Promise<number> {
  if (argv.some((arg) => arg !== "--apply")) {
    log(USAGE);
    return 1;
  }
  const apply = argv.includes("--apply");
  if (!process.env.GOOGLE_TOKEN_KEY) {
    log(
      "GOOGLE_TOKEN_KEY is not set in this shell. Set it to the server's key (the dev fallback key must never encrypt real tokens). Nothing changed."
    );
    return 1;
  }
  try {
    return await encryptPending(apply, log);
  } catch (err) {
    console.error(describeFailure(err));
    return 1;
  }
}

async function encryptPending(
  apply: boolean,
  log: (line: string) => void
): Promise<number> {
  const users = await prisma.user.findMany({
    where: {
      OR: [{ googleAccessToken: { not: null } }, { googleRefreshToken: { not: null } }],
    },
    select: { id: true, googleAccessToken: true, googleRefreshToken: true },
  });

  // Key check first, before any write: each user lands in exactly one count
  const plan = users.map(({ id, ...stored }) => ({
    id,
    stored,
    undecryptable: (["googleAccessToken", "googleRefreshToken"] as const).some(
      (column) =>
        isEncryptedGoogleToken(stored[column]) && !isReadableGoogleToken(id, column, stored[column])
    ),
    data: encryptLegacyGoogleTokens(id, stored),
  }));
  const undecryptable = plan.filter((p) => p.undecryptable).length;
  const pending = plan.filter((p) => !p.undecryptable && p.data).length;
  const already = users.length - undecryptable - pending;

  if (undecryptable > 0) {
    log(
      `${apply ? "APPLY" : "DRY RUN"} — ${undecryptable} users undecryptable (key mismatch?), ${pending} still plain, ${already} already encrypted.`
    );
    log("Check GOOGLE_TOKEN_KEY matches the server's key. Nothing changed.");
    return 1;
  }

  let encrypted = 0;
  let changed = 0;
  for (const { id, stored, data } of plan) {
    if (!data || !apply) continue;
    // Compare-and-set on both columns as read: a refresh write-back that
    // landed since then wins (it is already encrypted)
    const { count } = await prisma.user.updateMany({
      where: { id, ...stored },
      data,
    });
    if (count === 1) encrypted++;
    else changed++;
  }

  if (!apply) {
    log(`DRY RUN — would encrypt ${pending} users (${already} already encrypted).`);
    if (pending > 0) log("Re-run with --apply to write.");
    return 0;
  }
  log(`APPLY — encrypted ${encrypted} users (${already} already encrypted).`);
  if (changed > 0) {
    log(`${changed} users changed during the run and were skipped; re-run to check them.`);
  }
  return 0;
}

// A Prisma "invalid invocation" message can echo the query arguments, which
// hold token values; report the error kind only
export function describeFailure(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  const kind = err instanceof Error ? err.name : typeof err;
  return `tokens:encrypt failed (${typeof code === "string" ? code : kind}); nothing printed from the error, as it may hold token values`;
}

// A failing disconnect must never change the code
async function disconnectQuietly(): Promise<void> {
  try {
    await prisma.$disconnect();
  } catch (err) {
    console.error(describeFailure(err));
  }
}

// Run only as a script, so tests can import runEncryptGoogleTokens
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runEncryptGoogleTokens(process.argv.slice(2))
    .then(
      async (code) => {
        await disconnectQuietly();
        process.exit(code);
      },
      async (err) => {
        console.error(describeFailure(err));
        await disconnectQuietly();
        process.exit(1);
      }
    )
    .catch(() => process.exit(1));
}
