import { google } from "googleapis";
import type { User } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import {
  CompanyAccountError,
  DriveAccountMismatchError,
  isCompanyGoogleProfile,
} from "../../lib/companyAccount.js";
import { AccountDisabledError, forgetUserStatus } from "../../lib/accountStatus.js";
import { encodeDriveState } from "../../lib/driveState.js";
import { googleTokenData, readGoogleTokens } from "../../lib/googleTokens.js";
import { encodeLoginState } from "../../lib/returnTo.js";
import { findOrCreateDefaultWorkspaceId } from "../../lib/defaultWorkspace.js";
import { endAllSessions } from "../desktop/desktop.service.js";

type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

export type GoogleTokens = Parameters<OAuth2Client["setCredentials"]>[0];

export interface GoogleProfile {
  email: string;
  name: string;
  avatar: string | null;
  // Workspace domain claim; absent for personal Google accounts
  hd: string | null;
  verifiedEmail: boolean;
}

function createOAuth2Client(redirectUri?: string): OAuth2Client {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri ||
      process.env.GOOGLE_REDIRECT_URI ||
      "http://localhost:4000/api/auth/google/callback"
  );
}

export function buildDriveConnectAuthUrl(userId: string): string {
  const oauth2Client = createOAuth2Client();
  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    // openid + email so the callback can confirm a Company Account
    scope: ["openid", "email", "https://www.googleapis.com/auth/drive.file"],
    state: encodeDriveState(userId),
  });
}

// A safe returnTo (a share page) and the browser's sign-in challenge ride
// along in a signed state
export function buildLoginAuthUrl(
  redirectUri: string,
  returnTo: string | null | undefined,
  challenge: string
): string {
  const oauth2Client = createOAuth2Client(redirectUri);
  const domains = env.COMPANY_EMAIL_DOMAINS;
  // Identity scopes only; Drive access comes from the Drive-connect flow
  return oauth2Client.generateAuthUrl({
    prompt: "select_account",
    scope: ["openid", "email", "profile"],
    state: encodeLoginState(returnTo, challenge),
    ...(domains.length === 1 ? { hd: domains[0] } : {}),
  });
}

export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

// Desktop sign-in (DEP-5): identity + Drive in one consent, offline so
// the Drive refresh token is issued
export function buildDesktopAuthUrl(redirectUri: string, state: string): string {
  const oauth2Client = createOAuth2Client(redirectUri);
  const domains = env.COMPANY_EMAIL_DOMAINS;
  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: ["openid", "email", "profile", DRIVE_FILE_SCOPE],
    state,
    ...(domains.length === 1 ? { hd: domains[0] } : {}),
  });
}

export async function exchangeCodeForTokens(
  code: string,
  redirectUri?: string
): Promise<GoogleTokens> {
  const oauth2Client = createOAuth2Client(redirectUri);
  const { tokens } = await oauth2Client.getToken(code);
  return tokens;
}

export async function fetchGoogleProfile(
  tokens: GoogleTokens
): Promise<GoogleProfile> {
  const oauth2Client = createOAuth2Client();
  oauth2Client.setCredentials(tokens);
  const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
  const userInfo = await oauth2.userinfo.get();

  // Lowercase so the case-sensitive user lookup matches invited emails
  const email = userInfo.data.email?.trim().toLowerCase();
  const name = userInfo.data.name || userInfo.data.given_name || "User";
  const avatar = userInfo.data.picture || null;
  const hd = userInfo.data.hd || null;
  const verifiedEmail = userInfo.data.verified_email === true;

  if (!email) throw new Error("No email received from Google");

  return { email, name, avatar, hd, verifiedEmail };
}

// Throws CompanyAccountError unless the profile is a verified Company Account
export function assertCompanyGoogleProfile(profile: GoogleProfile): void {
  if (!isCompanyGoogleProfile(profile, env.COMPANY_EMAIL_DOMAINS)) {
    throw new CompanyAccountError();
  }
}

// Throws DriveAccountMismatchError unless the Google account's email is the
// user's own ScreenDock email (a missing user counts as a mismatch), and
// AccountDisabledError for a disabled user (DEP-8)
export async function assertDriveAccountMatchesUser(
  userId: string,
  profile: GoogleProfile
): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  const normalize = (email: string | null | undefined) =>
    (email ?? "").trim().toLowerCase();
  if (!user || normalize(user.email) === "" || normalize(user.email) !== normalize(profile.email)) {
    throw new DriveAccountMismatchError();
  }
  if (user.disabledAt) throw new AccountDisabledError();
}

// Sign-in only: never writes the Drive token fields, so a returning user's
// Drive connection is left exactly as it was. Throws AccountDisabledError for
// a disabled user.
export async function upsertGoogleUser(profile: GoogleProfile): Promise<User> {
  assertCompanyGoogleProfile(profile);

  let user = await prisma.user.findUnique({ where: { email: profile.email } });
  // DEP-8: a disabled user is refused before anything is written
  if (user?.disabledAt) throw new AccountDisabledError();

  if (!user) {
    user = await prisma.user.create({
      data: {
        email: profile.email,
        name: profile.name,
        avatar: profile.avatar,
        role: "MEMBER",
        workspaceId: await findOrCreateDefaultWorkspaceId(),
      },
    });
  } else {
    // An account made on the sign-up page: its email was typed, never
    // proven, so someone else may have made it. Google has now proven who
    // owns the email. That person takes the account over: the password and
    // every session from before stop working.
    const takeOver = user.selfRegistered;
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        avatar: profile.avatar || user.avatar,
        // An invited member who signs in with Google never needs the
        // one-time password: drop it, so the password the admin saw stops
        // working and they are not asked to change it
        ...(user.mustChangePassword || takeOver
          ? { password: null, mustChangePassword: false }
          : {}),
        ...(takeOver ? { selfRegistered: false } : {}),
      },
    });
    if (takeOver) await endAllSessions(user.id);
    forgetUserStatus(user.id);
  }

  return user;
}

// A refused Drive grant is handed back so it doesn't stay live at Google.
// Best effort: a failed revoke never changes the refusal.
export async function revokeGoogleTokens(tokens: GoogleTokens): Promise<void> {
  const token = tokens.access_token ?? tokens.refresh_token;
  if (!token) return;
  try {
    await createOAuth2Client().revokeToken(token);
  } catch {
    // Expires on its own
  }
}

export async function saveDriveTokens(
  userId: string,
  tokens: GoogleTokens
): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: googleTokenData(userId, {
      accessToken: tokens.access_token ?? null,
      refreshToken: tokens.refresh_token || null,
    }),
  });
}

// Tokens that don't decrypt count as not connected (DEP-7)
export async function getDriveStatus(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      googleAccessToken: true,
      googleRefreshToken: true,
      googleDriveFolder: true,
    },
  });
  if (!user) return null;
  return {
    connected: readGoogleTokens(userId, user) !== null,
    googleDriveFolder: user.googleDriveFolder,
  };
}

export async function disconnectDrive(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: {
      googleAccessToken: null,
      googleRefreshToken: null,
      googleDriveFolder: null,
    },
  });
}
