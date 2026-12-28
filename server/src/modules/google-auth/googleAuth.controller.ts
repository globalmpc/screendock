import type { FastifyRequest, FastifyReply } from "fastify";
import type { User } from "@prisma/client";
import type { ApiResponse, UserPayload } from "../../types/index.js";
import { env } from "../../config/env.js";
import { s3Configured } from "../../config/aws.js";
import {
  COMPANY_ACCOUNT_MESSAGE,
  COMPANY_ACCOUNT_REQUIRED,
  CompanyAccountError,
  DRIVE_ACCOUNT_MISMATCH,
  DriveAccountMismatchError,
  isSignInOpen,
} from "../../lib/companyAccount.js";
import {
  assertCompanyGoogleProfile,
  assertDriveAccountMatchesUser,
  buildDriveConnectAuthUrl,
  buildLoginAuthUrl,
  exchangeCodeForTokens,
  fetchGoogleProfile,
  upsertGoogleUser,
  saveDriveTokens,
  getDriveStatus,
  disconnectDrive,
  revokeGoogleTokens,
  type GoogleTokens,
} from "./googleAuth.service.js";
import {
  ACCOUNT_DISABLED,
  ACCOUNT_DISABLED_MESSAGE,
  AccountDisabledError,
  isUserDisabledUncached,
} from "../../lib/accountStatus.js";
import { decodeDriveState } from "../../lib/driveState.js";
import { decodeLoginState, isSafeReturnTo } from "../../lib/returnTo.js";
import { isLoginChallenge, mintLoginCode, redeemLoginCode } from "../../lib/loginCode.js";
import { isGoogleConfigured } from "../../lib/googleConfig.js";
import { prisma } from "../../lib/prisma.js";

export function getServerUrl(request: FastifyRequest): string {
  const host = request.headers.host || request.hostname;
  return `${request.protocol}://${host}`;
}

function getClientUrl(): string {
  return process.env.CLIENT_URL || "http://localhost:3000";
}

export const SIGN_IN_RESTART_MESSAGE = "Sign-in could not be completed. Please try again.";
export const LOGIN_CODE_INVALID = "LOGIN_CODE_INVALID";
export const GOOGLE_NOT_CONFIGURED = "GOOGLE_NOT_CONFIGURED";
export const GOOGLE_SIGN_IN_OFF_MESSAGE =
  "Google sign-in is not set up on this server. Sign in with your email and password.";
export const GOOGLE_DRIVE_OFF_MESSAGE = "Google Drive is not set up on this server.";

export type LoginOutcome =
  | { kind: "success"; code: string }
  | { kind: "company-account-required" }
  | { kind: "error"; message: string };

// Where a login callback sends the browser:
// - success → /login with a one-time code (never the session itself); the
//   web app trades it for the session, then goes to returnTo (re-checked
//   there) or "/"
// - a non-company account with a signed share-page returnTo → back to that
//   share page with ?signin=failed only (it shows fixed "company account
//   required" copy; no free text travels in the URL)
// - anything else (Google `error=`, missing code, exchange failures, a
//   non-company account without returnTo) → /login?error=… (plus the safe
//   returnTo, if the state carried one, so a retry from /login comes back)
export function buildLoginRedirect(
  outcome: LoginOutcome,
  returnTo: string | null,
  clientUrl: string
): string {
  const safeReturnTo = isSafeReturnTo(returnTo) ? returnTo : null;
  // Carried on every /login redirect so a retry from /login still comes back
  const back = safeReturnTo
    ? `&returnTo=${encodeURIComponent(safeReturnTo)}`
    : "";
  if (outcome.kind === "success") {
    return `${clientUrl}/login?code=${encodeURIComponent(outcome.code)}&google=success${back}`;
  }
  if (outcome.kind === "company-account-required") {
    if (safeReturnTo) return `${clientUrl}${safeReturnTo}?signin=failed`;
    return `${clientUrl}/login?error=${encodeURIComponent(COMPANY_ACCOUNT_MESSAGE)}`;
  }
  return `${clientUrl}/login?error=${encodeURIComponent(outcome.message)}${back}`;
}

// A disabled account (upsertGoogleUser refuses it, DEP-8) gets
// /login?error=<the message>, as any other error
function loginErrorOutcome(err: unknown, fallback: string): LoginOutcome {
  if (err instanceof CompanyAccountError) {
    return { kind: "company-account-required" };
  }
  return {
    kind: "error",
    message: err instanceof Error ? err.message : fallback,
  };
}

function toUserPayload(user: User): UserPayload {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    workspaceId: user.workspaceId ?? null,
  };
}

// Both Drive entry points: the Google account must be the user's own Company
// Account; a refused grant is revoked before the refusal goes out
async function assertOwnCompanyDrive(
  userId: string,
  tokens: GoogleTokens
): Promise<void> {
  const profile = await fetchGoogleProfile(tokens);
  try {
    assertCompanyGoogleProfile(profile);
    await assertDriveAccountMatchesUser(userId, profile);
  } catch (err) {
    await revokeGoogleTokens(tokens);
    throw err;
  }
}

// The web app asks for the Google consent URL with its session in the
// Authorization header, then sends the browser there. The session never
// travels in a URL.
export async function driveConnectUrlHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  if (!isGoogleConfigured()) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: GOOGLE_DRIVE_OFF_MESSAGE,
      code: GOOGLE_NOT_CONFIGURED,
    } satisfies ApiResponse<null>);
  }
  const userPayload = request.user as UserPayload;
  return reply.status(200).send({
    success: true,
    data: { url: buildDriveConnectAuthUrl(userPayload.id) },
  });
}

export async function googleCallbackHandler(
  request: FastifyRequest<{
    Querystring: { code?: string; state?: string; error?: string };
  }>,
  reply: FastifyReply
) {
  const { code, state, error } = request.query;
  const clientUrl = getClientUrl();
  // "login" or a signed "login.<returnTo>.<sig>"; anything else is Drive-connect
  const { isLogin: isLoginFlow, returnTo, challenge } = decodeLoginState(state);

  if (error) {
    return reply.redirect(
      isLoginFlow
        ? buildLoginRedirect({ kind: "error", message: error }, returnTo, clientUrl)
        : `${clientUrl}/settings?google_drive=error&message=${encodeURIComponent(error)}`
    );
  }

  if (!code) {
    return reply.redirect(
      isLoginFlow
        ? buildLoginRedirect(
            { kind: "error", message: "Missing authorization code" },
            returnTo,
            clientUrl
          )
        : `${clientUrl}/settings?google_drive=error&message=Missing+authorization+code`
    );
  }

  // Sign-in must have been started by this browser through /login: without
  // its challenge there is nobody who could trade the code in
  if (isLoginFlow && !challenge) {
    return reply.redirect(
      buildLoginRedirect(
        { kind: "error", message: SIGN_IN_RESTART_MESSAGE },
        returnTo,
        clientUrl
      )
    );
  }

  // Drive-connect: the signed state is checked before Google sees the code
  const driveUserId = isLoginFlow ? null : decodeDriveState(state);
  if (!isLoginFlow && !driveUserId) {
    return reply.redirect(
      `${clientUrl}/settings?google_drive=error&code=DRIVE_STATE_INVALID`
    );
  }

  try {
    const serverUrl = getServerUrl(request);
    const tokens = await exchangeCodeForTokens(
      code,
      `${serverUrl}/api/auth/google/callback`
    );

    if (!tokens.access_token) {
      throw new Error("No access token received from Google");
    }

    if (isLoginFlow && challenge) {
      const profile = await fetchGoogleProfile(tokens);
      const user = await upsertGoogleUser(profile);
      return reply.redirect(
        buildLoginRedirect(
          { kind: "success", code: mintLoginCode(user.id, challenge) },
          returnTo,
          clientUrl
        )
      );
    }

    if (!driveUserId) throw new Error("Missing user ID");

    // Drive may only be granted by the user's own Company Account
    await assertOwnCompanyDrive(driveUserId, tokens);
    await saveDriveTokens(driveUserId, tokens);
    return reply.redirect(`${clientUrl}/settings?google_drive=success`);
  } catch (err) {
    const message = err instanceof Error ? err.message : "OAuth failed";
    if (isLoginFlow) {
      // Only the company-account refusal goes back to the share page
      return reply.redirect(
        buildLoginRedirect(loginErrorOutcome(err, "OAuth failed"), returnTo, clientUrl)
      );
    }
    if (err instanceof DriveAccountMismatchError) {
      return reply.redirect(
        `${clientUrl}/settings?google_drive=error&code=${DRIVE_ACCOUNT_MISMATCH}`
      );
    }
    // DEP-8: a disabled user connects no Drive; the grant was handed back
    if (err instanceof AccountDisabledError) {
      return reply.redirect(
        `${clientUrl}/settings?google_drive=error&code=${ACCOUNT_DISABLED}`
      );
    }
    return reply.redirect(
      `${clientUrl}/settings?google_drive=error&message=${encodeURIComponent(message)}`
    );
  }
}

export async function driveConnectHandler(
  request: FastifyRequest<{ Body: { code: string } }>,
  reply: FastifyReply
) {
  const userPayload = request.user as UserPayload;
  const { code } = request.body;

  if (!code) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "Authorization code is required",
    } satisfies ApiResponse<null>);
  }

  try {
    const tokens = await exchangeCodeForTokens(code);

    if (!tokens.access_token) {
      return reply.status(400).send({
        success: false,
        data: null,
        error: "No access token received from Google",
      } satisfies ApiResponse<null>);
    }

    await assertOwnCompanyDrive(userPayload.id, tokens);
    await saveDriveTokens(userPayload.id, tokens);

    return reply.status(200).send({
      success: true,
      data: { connected: true },
    });
  } catch (err) {
    if (err instanceof CompanyAccountError) {
      return reply.status(403).send({
        success: false,
        data: null,
        error: err.message,
        code: COMPANY_ACCOUNT_REQUIRED,
      } satisfies ApiResponse<null>);
    }
    if (err instanceof DriveAccountMismatchError) {
      return reply.status(403).send({
        success: false,
        data: null,
        error: err.message,
        code: DRIVE_ACCOUNT_MISMATCH,
      } satisfies ApiResponse<null>);
    }
    if (err instanceof AccountDisabledError) {
      return reply.status(403).send({
        success: false,
        data: null,
        error: err.message,
        code: ACCOUNT_DISABLED,
      } satisfies ApiResponse<null>);
    }
    const message =
      err instanceof Error ? err.message : "Failed to connect Google Drive";
    return reply.status(500).send({
      success: false,
      data: null,
      error: message,
    } satisfies ApiResponse<null>);
  }
}

export async function driveStatusHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const userPayload = request.user as UserPayload;

  const user = await getDriveStatus(userPayload.id);
  if (!user) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "User not found",
    } satisfies ApiResponse<null>);
  }

  return reply.status(200).send({
    success: true,
    data: {
      connected: user.connected,
      hasDriveFolder: !!user.googleDriveFolder,
      // Lets the web app hide S3-only choices on a Drive-only server
      s3Configured,
      // ...and the Google Drive choices on a server without the Google keys
      googleConfigured: isGoogleConfigured(),
    },
  });
}

export async function driveDisconnectHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const userPayload = request.user as UserPayload;

  await disconnectDrive(userPayload.id);

  return reply.status(200).send({
    success: true,
    data: { connected: false },
  });
}

export async function loginRedirectHandler(
  request: FastifyRequest<{ Querystring: { returnTo?: string; cc?: string } }>,
  reply: FastifyReply
) {
  const clientUrl = getClientUrl();
  // Without the Google keys Google would only show its own error page
  if (!isGoogleConfigured()) {
    return reply.redirect(
      buildLoginRedirect(
        { kind: "error", message: GOOGLE_SIGN_IN_OFF_MESSAGE },
        request.query.returnTo ?? null,
        clientUrl
      )
    );
  }
  // The browser's sign-in challenge; see lib/loginCode.ts
  if (!isLoginChallenge(request.query.cc)) {
    return reply.redirect(
      buildLoginRedirect(
        { kind: "error", message: SIGN_IN_RESTART_MESSAGE },
        request.query.returnTo ?? null,
        clientUrl
      )
    );
  }
  const serverUrl = getServerUrl(request);
  // Unsafe returnTo values are dropped
  return reply.redirect(
    buildLoginAuthUrl(
      `${serverUrl}/api/auth/google/callback`,
      request.query.returnTo,
      request.query.cc
    )
  );
}

// Public: which sign-in choices the web app should show on this server
export async function signInProvidersHandler(
  _request: FastifyRequest,
  reply: FastifyReply
) {
  return reply.status(200).send({
    success: true,
    data: {
      google: isGoogleConfigured(),
      signUp: isSignInOpen(env.COMPANY_EMAIL_DOMAINS),
    },
  });
}

// Trades the one-time code from the sign-in redirect for the session. Only
// the browser that started the sign-in holds the matching verifier.
export async function loginSessionHandler(
  request: FastifyRequest<{ Body: { code?: unknown; verifier?: unknown } }>,
  reply: FastifyReply
) {
  const userId = redeemLoginCode(request.body?.code, request.body?.verifier);
  if (!userId) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: SIGN_IN_RESTART_MESSAGE,
      code: LOGIN_CODE_INVALID,
    } satisfies ApiResponse<null>);
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: SIGN_IN_RESTART_MESSAGE,
      code: LOGIN_CODE_INVALID,
    } satisfies ApiResponse<null>);
  }
  if (await isUserDisabledUncached(user.id)) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: ACCOUNT_DISABLED_MESSAGE,
      code: ACCOUNT_DISABLED,
    } satisfies ApiResponse<null>);
  }

  const payload = toUserPayload(user);
  const token = request.server.jwt.sign(payload, { expiresIn: "7d" });
  return reply.status(200).send({ success: true, data: { token, user: payload } });
}
