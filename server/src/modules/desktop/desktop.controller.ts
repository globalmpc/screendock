import type { User } from "@prisma/client";
import type { Readable } from "node:stream";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AuthResponse, DesktopTokenClaims } from "../../types/index.js";
import { env } from "../../config/env.js";
import {
  COMPANY_ACCOUNT_MESSAGE,
  COMPANY_ACCOUNT_REQUIRED,
  CompanyAccountError,
} from "../../lib/companyAccount.js";
import {
  ACCOUNT_DISABLED,
  ACCOUNT_DISABLED_MESSAGE,
  AccountDisabledError,
} from "../../lib/accountStatus.js";
import {
  buildDesktopAuthUrl,
  exchangeCodeForTokens,
  fetchGoogleProfile,
  revokeGoogleTokens,
  saveDriveTokens,
  upsertGoogleUser,
  type GoogleTokens,
} from "../google-auth/googleAuth.service.js";
import { getServerUrl } from "../google-auth/googleAuth.controller.js";
import {
  DESKTOP_CLIENT_ID,
  decodeAuthorizeState,
  encodeAuthorizeState,
  isAllowedRedirectUri,
  isValidChallenge,
} from "./desktopAuth.js";
import {
  createOrReplayVideo,
  exchangeAuthorizationCode,
  getDesktopVideo,
  grantsDriveFile,
  issueAuthorizationCode,
  exchangeOpenCode,
  mintOpenCode,
  refreshDesktopTokens,
  revokeByRefreshToken,
  uploadDesktopVideoFile,
} from "./desktop.service.js";
import { isVideoId, mapVideoStatus } from "./desktopUpload.js";
import { createWebSession } from "../auth/auth.service.js";
import { logActivity } from "../../lib/activityLog.js";
import { parseIdempotencyKey, validateDesktopVideoBody } from "./desktopVideos.js";

// The desktop app's opaque `state` rides inside our signed Google state; keep it bounded
const MAX_STATE_LENGTH = 512;
// A real open code is 43 characters; refuse anything much longer before hashing
const MAX_OPEN_CODE_LENGTH = 256;

export interface AuthorizeQuery {
  client_id?: unknown;
  redirect_uri?: unknown;
  state?: unknown;
  code_challenge?: unknown;
  code_challenge_method?: unknown;
}

export interface CallbackQuery {
  code?: unknown;
  state?: unknown;
  error?: unknown;
}

export interface TokenBody {
  grant_type?: unknown;
  code?: unknown;
  code_verifier?: unknown;
  redirect_uri?: unknown;
  refresh_token?: unknown;
  client_id?: unknown;
}

export interface RevokeBody {
  token?: unknown;
  token_type_hint?: unknown;
  client_id?: unknown;
}

// Contract §2.3 envelope: `code` is always present, null on success
export interface DesktopResponse<T> {
  success: boolean;
  data: T;
  error: string | null;
  code: string | null;
}

export function desktopError(
  reply: FastifyReply,
  status: number,
  code: string,
  error: string
) {
  // Error bodies (OAuth token errors included) must never be cached
  return reply
    .header("Cache-Control", "no-store")
    .status(status)
    .send({
      success: false,
      data: null,
      error,
      code,
    } satisfies DesktopResponse<null>);
}

function callbackUri(request: FastifyRequest): string {
  return `${getServerUrl(request)}/api/desktop/authorize/callback`;
}

// RFC 6749 §4.1.2.1: no redirect to an untrusted URI. Fixed copy, no input echoed.
function sendErrorPage(reply: FastifyReply) {
  return reply
    .status(400)
    .header("Content-Type", "text/html; charset=utf-8")
    .header("Cache-Control", "no-store")
    .send(
      "<!doctype html><html><head><meta charset=\"utf-8\"><title>ScreenDock</title></head>" +
        "<body><h1>Sign-in request not valid</h1>" +
        "<p>Close this tab and start the sign-in again from the ScreenDock app.</p></body></html>"
    );
}

// The allowlisted redirect URI never carries a query, so `?` is safe
function redirectBack(
  reply: FastifyReply,
  redirectUri: string,
  params: Record<string, string>
) {
  const query = Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return reply.header("Cache-Control", "no-store").redirect(`${redirectUri}?${query}`);
}

// GET /api/desktop/authorize (contract §3.1)
export async function authorizeHandler(
  request: FastifyRequest<{ Querystring: AuthorizeQuery }>,
  reply: FastifyReply
) {
  const q = request.query;
  if (!isAllowedRedirectUri(q.redirect_uri) || q.client_id !== DESKTOP_CLIENT_ID) {
    return sendErrorPage(reply);
  }
  const state = typeof q.state === "string" ? q.state : "";
  // A state too long for Google's URL would strand the desktop app mid-sign-in
  if (
    typeof q.state !== "string" ||
    q.state.length === 0 ||
    q.state.length > MAX_STATE_LENGTH ||
    q.code_challenge_method !== "S256" ||
    !isValidChallenge(q.code_challenge)
  ) {
    return redirectBack(reply, q.redirect_uri, { error: "invalid_request", state });
  }

  const signed = encodeAuthorizeState({
    redirectUri: q.redirect_uri,
    state,
    codeChallenge: q.code_challenge,
  });
  return reply.redirect(buildDesktopAuthUrl(callbackUri(request), signed));
}

// GET /api/desktop/authorize/callback — Google returns here
export async function authorizeCallbackHandler(
  request: FastifyRequest<{ Querystring: CallbackQuery }>,
  reply: FastifyReply
) {
  const { code, error } = request.query;
  const desktop = decodeAuthorizeState(request.query.state);
  if (!desktop) return sendErrorPage(reply);

  const back = (params: Record<string, string>) =>
    redirectBack(reply, desktop.redirectUri, { ...params, state: desktop.state });

  if (error !== undefined) {
    return back({ error: error === "access_denied" ? "access_denied" : "server_error" });
  }
  if (typeof code !== "string" || code.length === 0) {
    return back({ error: "server_error" });
  }

  let tokens: GoogleTokens | null = null;
  try {
    tokens = await exchangeCodeForTokens(code, callbackUri(request));
    if (!tokens.access_token) throw new Error("No access token received from Google");

    const profile = await fetchGoogleProfile(tokens);
    const user = await upsertGoogleUser(profile);

    // Drive tokens only when the employee left drive.file ticked
    const driveGranted = grantsDriveFile(tokens);
    if (driveGranted) await saveDriveTokens(user.id, tokens);

    const desktopCode = await issueAuthorizationCode({
      userId: user.id,
      codeChallenge: desktop.codeChallenge,
      redirectUri: desktop.redirectUri,
      driveGranted,
    });
    return back({ code: desktopCode });
  } catch (err) {
    if (err instanceof CompanyAccountError) {
      // Nothing is stored for a non-company account; hand its grant back
      if (tokens) await revokeGoogleTokens(tokens);
      return back({ error: "company_account_required" });
    }
    // DEP-8: refused before any write; no code and no new Drive tokens
    if (err instanceof AccountDisabledError) return back({ error: "account_disabled" });
    // Error objects from Google may carry the code; log the kind only
    request.log.error(
      { errName: err instanceof Error ? err.name : typeof err },
      "Desktop sign-in callback failed"
    );
    return back({ error: "server_error" });
  }
}

type TokenResponse = DesktopResponse<{
  access_token: string;
  refresh_token: string;
  expires_in: number;
  account: { id: string; email: string };
}>;

// iat and exp are fixed by `issuedAt`, so the same inputs sign the same bytes.
// Claims come from the current user row: a grace retry is byte-identical
// unless the user's email, role or workspace changed in between.
function signAccessToken(
  request: FastifyRequest,
  user: User,
  familyId: string,
  issuedAt: Date
): string {
  const iat = Math.floor(issuedAt.getTime() / 1000);
  const claims: DesktopTokenClaims & { iat: number; exp: number } = {
    id: user.id,
    email: user.email,
    role: user.role,
    workspaceId: user.workspaceId ?? null,
    fam: familyId,
    typ: "desktop",
    iat,
    exp: iat + env.DESKTOP_ACCESS_TTL_SECONDS,
  };
  // The plugin types every payload as the web UserPayload; this one is desktop-only
  return request.server.jwt.desktop.sign(
    claims as unknown as Parameters<typeof request.server.jwt.desktop.sign>[0]
  );
}

function sendTokens(
  request: FastifyRequest,
  reply: FastifyReply,
  issued: { user: User; familyId: string; refreshToken: string; issuedAt: Date }
) {
  const { user, familyId, refreshToken, issuedAt } = issued;
  return reply
    .header("Cache-Control", "no-store")
    .status(200)
    .send({
      success: true,
      data: {
        access_token: signAccessToken(request, user, familyId, issuedAt),
        refresh_token: refreshToken,
        expires_in: env.DESKTOP_ACCESS_TTL_SECONDS,
        account: { id: user.id, email: user.email },
      },
      error: null,
      code: null,
    } satisfies TokenResponse);
}

// POST /api/desktop/token (contract §4.1, §4.2)
export async function tokenHandler(
  request: FastifyRequest<{ Body: TokenBody }>,
  reply: FastifyReply
) {
  const body = (request.body ?? {}) as TokenBody;
  if (body.grant_type === "refresh_token") return refreshGrant(request, reply, body);
  if (body.grant_type !== "authorization_code") {
    return desktopError(reply, 400, "UNSUPPORTED_GRANT_TYPE", "Unsupported grant type");
  }
  if (
    body.client_id !== DESKTOP_CLIENT_ID ||
    typeof body.code !== "string" ||
    body.code.length === 0
  ) {
    return desktopError(reply, 400, "INVALID_GRANT", "Invalid authorization code");
  }

  const result = await exchangeAuthorizationCode({
    code: body.code,
    codeVerifier: body.code_verifier,
    redirectUri: body.redirect_uri,
  });

  if (result.kind === "invalid-grant") {
    return desktopError(reply, 400, "INVALID_GRANT", "Invalid authorization code");
  }
  if (result.kind === "drive-not-granted") {
    return desktopError(reply, 403, "DRIVE_NOT_GRANTED", "Google Drive access was not granted");
  }
  if (result.kind === "company-account-required") {
    return desktopError(reply, 403, COMPANY_ACCOUNT_REQUIRED, COMPANY_ACCOUNT_MESSAGE);
  }
  if (result.kind === "account-disabled") {
    return desktopError(reply, 403, ACCOUNT_DISABLED, ACCOUNT_DISABLED_MESSAGE);
  }

  return sendTokens(request, reply, { ...result, issuedAt: new Date() });
}

// grant_type=refresh_token (contract §3.4, §4.2)
async function refreshGrant(
  request: FastifyRequest,
  reply: FastifyReply,
  body: TokenBody
) {
  if (
    body.client_id !== DESKTOP_CLIENT_ID ||
    typeof body.refresh_token !== "string" ||
    body.refresh_token.length === 0
  ) {
    return desktopError(reply, 400, "INVALID_GRANT", "Invalid refresh token");
  }

  const result = await refreshDesktopTokens(body.refresh_token);
  if (result.kind === "invalid-grant") {
    return desktopError(reply, 400, "INVALID_GRANT", "Invalid refresh token");
  }
  if (result.kind === "drive-grant-revoked") {
    return desktopError(reply, 403, "DRIVE_GRANT_REVOKED", "Google Drive access was revoked");
  }
  if (result.kind === "account-disabled") {
    return desktopError(reply, 403, ACCOUNT_DISABLED, ACCOUNT_DISABLED_MESSAGE);
  }
  return sendTokens(request, reply, result);
}

// POST /api/desktop/revoke (contract §4.3, RFC 7009): 200 whether or not
// the token was known
export async function revokeHandler(
  request: FastifyRequest<{ Body: RevokeBody }>,
  reply: FastifyReply
) {
  const body = (request.body ?? {}) as RevokeBody;
  if (
    body.client_id !== DESKTOP_CLIENT_ID ||
    typeof body.token !== "string" ||
    body.token.length === 0
  ) {
    return desktopError(reply, 400, "INVALID_REQUEST", "Invalid request");
  }

  await revokeByRefreshToken(body.token);
  return reply
    .header("Cache-Control", "no-store")
    .status(200)
    .send({
      success: true,
      data: {},
      error: null,
      code: null,
    } satisfies DesktopResponse<Record<string, never>>);
}

// POST /api/desktop/videos (contract §2.5, §4.4). Validated by hand: the
// route plugin's error handler would turn any 4xx into INVALID_REQUEST.
export async function createVideoHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const key = parseIdempotencyKey(request.headers["idempotency-key"]);
  if (!key) {
    return desktopError(reply, 400, "VALIDATION_FAILED", "Idempotency-Key must be a UUID");
  }
  const parsed = validateDesktopVideoBody(request.body);
  if (!parsed.ok) {
    return parsed.reason === "too-large"
      ? desktopError(reply, 413, "FILE_TOO_LARGE", "Video is too large")
      : desktopError(reply, 400, "VALIDATION_FAILED", "Invalid video details");
  }

  // authenticateDesktop sets desktop claims, typed as the web payload
  const user = request.user as unknown as DesktopTokenClaims;
  const result = await createOrReplayVideo(user.id, key, parsed.input);
  if (result.kind === "reused") {
    return desktopError(
      reply,
      422,
      "IDEMPOTENCY_KEY_REUSED",
      "Idempotency-Key was used with different video details"
    );
  }

  const { video } = result;
  // A replay made no new video, so only a fresh create is logged
  if (result.kind === "created") {
    logActivity({
      userId: user.id,
      action: "video.create",
      targetId: video.id,
      metadata: { title: video.title, source: "desktop" },
      request,
    });
  }
  return reply
    .header("Cache-Control", "no-store")
    .status(result.kind === "created" ? 201 : 200)
    .send({
      success: true,
      data: {
        video_id: video.id,
        share_id: video.shareId,
        share_url: `${env.CLIENT_URL}/share/${video.shareId}`,
      },
      error: null,
      code: null,
    } satisfies DesktopResponse<{ video_id: string; share_id: string; share_url: string }>);
}

interface VideoIdParams {
  id: string;
}

function sendStatus(reply: FastifyReply, status: "processing" | "ready" | "failed") {
  return reply
    .header("Cache-Control", "no-store")
    .status(200)
    .send({
      success: true,
      data: { status },
      error: null,
      code: null,
    } satisfies DesktopResponse<{ status: string }>);
}

// GET /api/desktop/videos/:id/status (contract §4.6)
export async function videoStatusHandler(
  request: FastifyRequest<{ Params: VideoIdParams }>,
  reply: FastifyReply
) {
  const user = request.user as unknown as DesktopTokenClaims;
  const video = isVideoId(request.params.id)
    ? await getDesktopVideo(user.id, request.params.id)
    : null;
  if (!video) return desktopError(reply, 404, "VIDEO_NOT_FOUND", "Video not found");
  return sendStatus(reply, mapVideoStatus(video.status));
}

// PUT /api/desktop/videos/:id/file (contract §4.5). The body is the raw
// stream handed over by the route's content-type parser.
export async function uploadVideoFileHandler(
  request: FastifyRequest<{ Params: VideoIdParams }>,
  reply: FastifyReply
) {
  // An unread body closes the connection (onSend hook in desktop.routes.ts)
  const refuse = desktopError.bind(null, reply);

  const user = request.user as unknown as DesktopTokenClaims;
  if (!isVideoId(request.params.id)) {
    return refuse(404, "VIDEO_NOT_FOUND", "Video not found");
  }

  const result = await uploadDesktopVideoFile({
    userId: user.id,
    videoId: request.params.id,
    headers: request.headers,
    body: request.body as Readable | undefined,
  });

  switch (result.kind) {
    case "ready":
      logActivity({
        userId: user.id,
        action: "video.upload_complete",
        targetId: result.video.id,
        metadata: { fileSize: Number(result.video.fileSize), storage: "drive", source: "desktop" },
        request,
      });
      return sendStatus(reply, "ready");
    case "not-found":
      return refuse(404, "VIDEO_NOT_FOUND", "Video not found");
    case "already-ready":
      return refuse(409, "VIDEO_ALREADY_READY", "Video is already uploaded");
    case "rejected":
      return refuse(result.status, result.code, result.message);
    case "grant-revoked":
      return refuse(403, "DRIVE_GRANT_REVOKED", "Google Drive access was revoked");
    case "drive-full":
      return refuse(507, "DRIVE_FULL", "Google Drive is full");
    case "length-mismatch":
      return refuse(400, "LENGTH_MISMATCH", "Body length does not match Content-Length");
    default:
      return refuse(500, "SERVER_ERROR", "Internal server error");
  }
}

export interface OpenCodeBody {
  video_id?: unknown;
}

export interface OpenCodeExchangeBody {
  code?: unknown;
}

// POST /api/desktop/open-codes (contract §4.8). The code goes back only as
// part of the URL the desktop app opens; it is never logged or stored in plain.
export async function mintOpenCodeHandler(
  request: FastifyRequest<{ Body: OpenCodeBody | undefined }>,
  reply: FastifyReply
) {
  const user = request.user as unknown as DesktopTokenClaims;
  const videoId = request.body?.video_id;
  const minted = isVideoId(videoId) ? await mintOpenCode(user.id, videoId, user.fam) : null;
  if (!minted) return desktopError(reply, 404, "VIDEO_NOT_FOUND", "Video not found");
  return reply
    .header("Cache-Control", "no-store")
    .status(201)
    .send({
      success: true,
      data: {
        open_url: new URL(`/desktop/open?code=${minted.code}`, env.CLIENT_URL).toString(),
        expires_in: minted.expiresIn,
      },
      error: null,
      code: null,
    } satisfies DesktopResponse<{ open_url: string; expires_in: number }>);
}

// POST /api/desktop/open-codes/exchange (no auth: the code is the credential).
// The video to land on comes from the code's own row, never from the request.
export async function exchangeOpenCodeHandler(
  request: FastifyRequest<{ Body: OpenCodeExchangeBody | undefined }>,
  reply: FastifyReply
) {
  const code = request.body?.code;
  const result =
    typeof code === "string" && code.length > 0 && code.length <= MAX_OPEN_CODE_LENGTH
      ? await exchangeOpenCode(code)
      : ({ kind: "invalid" } as const);
  switch (result.kind) {
    case "invalid":
      return desktopError(
        reply,
        400,
        "OPEN_CODE_INVALID",
        "This link expired or was already used"
      );
    case "company-account-required":
      return desktopError(
        reply,
        403,
        COMPANY_ACCOUNT_REQUIRED,
        COMPANY_ACCOUNT_MESSAGE
      );
    case "ok": {
      const session = await createWebSession(request.server, result.user);
      return reply
        .header("Cache-Control", "no-store")
        .status(200)
        .send({
          success: true,
          data: { ...session, video_id: result.videoId },
          error: null,
          code: null,
        } satisfies DesktopResponse<AuthResponse & { video_id: string }>);
    }
  }
}
