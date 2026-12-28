// Leaver revocation (DEP-8), run from the offboarding checklist:
//
//   npm run user:disable <email>   # ends every web, desktop and Open Code credential
//   npm run user:enable <email>    # clears the mark only; the user signs in again
//
// The email matches case-insensitively. Exit 0 on success, 1 for an unknown
// (or ambiguous) email, 2 for bad usage or any other failure.
// Never run against a real database without sign-off.
import { pathToFileURL } from "node:url";
import { prisma } from "../lib/prisma.js";
import { USER_STATUS_TTL_MS } from "../lib/accountStatus.js";
import { disableUser, enableUser } from "../modules/desktop/desktop.service.js";

const USAGE = "Usage: user:disable <email> | user:enable <email>";

export async function runUserStatus(
  argv: readonly string[],
  log: (line: string) => void = console.log
): Promise<number> {
  const [action, email, ...rest] = argv;
  if (
    (action !== "disable" && action !== "enable") ||
    typeof email !== "string" ||
    email.trim().length === 0 ||
    rest.length > 0
  ) {
    log(USAGE);
    return 2;
  }

  const matches = await prisma.user.findMany({
    where: { email: { equals: email.trim(), mode: "insensitive" } },
    select: { id: true, email: true, disabledAt: true },
  });
  const user = matches[0];
  if (!user) {
    log(`No such user: ${email.trim()}. Nothing changed.`);
    return 1;
  }
  if (matches.length > 1) {
    log(
      `More than one user matches ${email.trim()}: ${matches.map((m) => m.email).join(", ")}. Nothing changed.`
    );
    return 1;
  }

  if (action === "enable") {
    await enableUser(user.id);
    log(
      user.disabledAt
        ? `Enabled ${user.email} (${user.id}). Revoked desktop sign-ins and used Open Codes stay dead; the user signs in again.`
        : `${user.email} (${user.id}) was not disabled. Nothing changed.`
    );
    return 0;
  }

  const summary = await disableUser(user.id);
  log(
    [
      summary.alreadyDisabled
        ? `${user.email} (${user.id}) was already disabled since ${summary.disabledAt.toISOString()}.`
        : `Disabled ${user.email} (${user.id}) at ${summary.disabledAt.toISOString()}.`,
      `Revoked desktop sign-ins: ${summary.familiesRevoked}`,
      `Burned unused Open Codes: ${summary.openCodesBurned}`,
      `Web sessions and sockets are refused within ${USER_STATUS_TTL_MS / 1000} s (open sockets stay connected).`,
    ].join("\n")
  );
  return 0;
}

// A failing disconnect must never change the code
async function disconnectQuietly(): Promise<void> {
  try {
    await prisma.$disconnect();
  } catch (err) {
    console.error(err);
  }
}

// Run only as a script, so tests can import runUserStatus
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runUserStatus(process.argv.slice(2))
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
}
