import type { FastifyRequest, FastifyReply } from "fastify";
import {
  sendTooManyAttempts,
  sharePasswordByIp,
  sharePasswordByVideo,
} from "../../lib/attemptLimiter.js";
import type {
  ApiResponse,
  UserPayload,
  ShareSettings,
  ShareSettingsUpdate,
  SharePreview,
  VideoResponse,
} from "../../types/index.js";
import { validate } from "../../utils/validation.js";
import { logActivity } from "../../lib/activityLog.js";
import { ANONYMOUS_VIEWER, logViewerAccess } from "../../lib/viewerAccessLog.js";
import { shareSettingsSchema } from "./sharing.schemas.js";
import {
  decideVideoAccess,
  sendAccessDenied,
  INCORRECT_PASSWORD,
  PASSWORD_REQUIRED,
} from "../../lib/videoAccess.js";
import { workspaceAccess } from "../../lib/workspaceAccess.js";
import {
  findVideoShareInfo,
  findVideoById,
  toShareSettings,
  applyShareSettings,
  findVideoByShareId,
  verifySharePassword,
  formatSharedVideo,
  findSharePreview,
} from "./sharing.service.js";
import { signSharePass } from "../../lib/streamUrl.js";

export async function getShareSettingsHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  const video = await findVideoShareInfo(id);
  if (!video) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  if (video.userId !== user.id) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have permission to view share settings",
    } satisfies ApiResponse<null>);
  }

  return reply.status(200).send({
    success: true,
    data: toShareSettings(video),
  } satisfies ApiResponse<ShareSettings>);
}

export async function updateShareSettingsHandler(
  request: FastifyRequest<{ Params: { id: string }; Body: ShareSettingsUpdate }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;
  const body = validate(shareSettingsSchema, request.body, reply);
  if (!body) return;

  const video = await findVideoById(id);
  if (!video) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  if (video.userId !== user.id) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have permission to update share settings",
    } satisfies ApiResponse<null>);
  }

  // "Password protected" with no password would lock everyone out
  if (body.visibility === "PASSWORD" && !body.password && !video.password) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "Set a password to protect this video",
      code: "PASSWORD_NEEDED",
    } satisfies ApiResponse<null>);
  }

  const settings = await applyShareSettings(
    id,
    body.visibility,
    body.password,
    video.password,
    video.visibility
  );

  return reply.status(200).send({
    success: true,
    data: settings,
  } satisfies ApiResponse<ShareSettings>);
}

const SHARE_PASSWORD_HEADER = "x-share-password";

// Percent-encoded by the browser (a header cannot carry every character)
function sharePasswordHeader(value: string | string[] | undefined): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

export async function getSharedVideoHandler(
  request: FastifyRequest<{
    Params: { shareId: string };
    Querystring: { password?: string | string[] };
  }>,
  reply: FastifyReply
) {
  const { shareId } = request.params;
  // The web app sends the password in a header, so it stays out of
  // addresses and access logs. ?password= still works for older clients; a
  // repeated one arrives as an array and counts as no password
  const password =
    sharePasswordHeader(request.headers[SHARE_PASSWORD_HEADER]) ??
    (typeof request.query.password === "string"
      ? request.query.password
      : undefined);
  const viewer = (request.user as UserPayload | null | undefined) ?? null;

  const video = await findVideoByShareId(shareId);
  if (!video) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  // PASSWORD with no stored hash can never be unlocked: report it instead of
  // a password prompt nobody can satisfy. Owner/ADMIN still get through.
  if (
    video.visibility === "PASSWORD" &&
    !video.password &&
    !decideVideoAccess(video, viewer).allowed
  ) {
    request.log.error(
      { videoId: video.id },
      "PASSWORD video has no stored password hash"
    );
    return reply.status(500).send({
      success: false,
      data: null,
      error: "Video password configuration error",
      code: "VIDEO_MISCONFIGURED",
    } satisfies ApiResponse<null>);
  }

  // The share API is the one path that accepts a password. Wrong guesses
  // are counted per video and address, and per video overall.
  const guessing = video.visibility === "PASSWORD" && Boolean(password) && Boolean(video.password);
  const guessKey = `${video.id}:${request.ip}`;
  if (guessing) {
    const wait = Math.max(
      sharePasswordByIp.retryAfterMs(guessKey),
      sharePasswordByVideo.retryAfterMs(video.id)
    );
    if (wait > 0) return sendTooManyAttempts(reply, wait);
  }
  const passwordVerified = guessing
    ? await verifySharePassword(password!, video.password!)
    : false;
  if (guessing && !passwordVerified) {
    sharePasswordByIp.fail(guessKey);
    sharePasswordByVideo.fail(video.id);
  } else if (passwordVerified) {
    sharePasswordByIp.reset(guessKey);
  }

  const decision = decideVideoAccess(video, viewer, {
    passwordVerified,
    ...(await workspaceAccess(video, viewer)),
  });
  const logShare = (outcome: string) => {
    // DEP-11: never awaited
    void logViewerAccess(
      {
        videoId: video.id,
        visibility: video.visibility,
        viewer: request.accessViewer ?? ANONYMOUS_VIEWER,
        path: "SHARE",
        outcome,
      },
      request.log
    );
  };

  if (!decision.allowed) {
    const code =
      decision.code === PASSWORD_REQUIRED && password
        ? INCORRECT_PASSWORD
        : decision.code;
    logShare(code);
    return sendAccessDenied(reply, code);
  }

  logActivity({
    action: "video.shared_view",
    targetId: video.id,
    metadata: { shareId },
    request,
  });

  const response = await formatSharedVideo(video);
  // A correct password earns a short-lived pass for this video's companion
  // calls (reactions, comments, view heartbeat, socket join)
  if (video.visibility === "PASSWORD" && passwordVerified) {
    response.sharePass = signSharePass(video);
  }
  // DEP-11: the grant counts only once the response is built
  logShare("ALLOWED");
  return reply.status(200).send({
    success: true,
    data: response,
  } satisfies ApiResponse<VideoResponse>);
}

// Public, lightweight, and not logged as a view: called by the web app to
// render link previews (Open Graph tags + preview image) for Slack/KakaoTalk
export async function getSharePreviewHandler(
  request: FastifyRequest<{ Params: { shareId: string } }>,
  reply: FastifyReply
) {
  const preview = await findSharePreview(request.params.shareId);
  if (!preview) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  return reply.status(200).send({
    success: true,
    data: preview,
  } satisfies ApiResponse<SharePreview>);
}
