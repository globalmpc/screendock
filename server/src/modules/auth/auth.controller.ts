import type { FastifyRequest, FastifyReply } from "fastify";
import type {
  ApiResponse,
  AuthResponse,
  UserPayload,
  RegisterRequest,
  LoginRequest,
} from "../../types/index.js";
import { validate } from "../../utils/validation.js";
import { logActivity } from "../../lib/activityLog.js";
import { env } from "../../config/env.js";
import { s3Configured } from "../../config/aws.js";
import {
  COMPANY_ACCOUNT_MESSAGE,
  COMPANY_ACCOUNT_REQUIRED,
  isCompanyEmail,
  isSignInOpen,
} from "../../lib/companyAccount.js";
import { ACCOUNT_DISABLED, ACCOUNT_DISABLED_MESSAGE } from "../../lib/accountStatus.js";
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from "./auth.schemas.js";
import { newVideoVisibility } from "../../lib/defaultVisibility.js";
import { newPasswordProblem } from "../../lib/password.js";
import { endAllSessions } from "../desktop/desktop.service.js";
import { AVATAR_MAX_BYTES, readImageUpload } from "../../lib/imageUpload.js";
import {
  loginByAccount,
  loginByIp,
  passwordChangeByUser,
  sendTooManyAttempts,
  signUpByIp,
} from "../../lib/attemptLimiter.js";
import {
  createSelfRegisteredUser,
  createWebSession,
  verifyCredentials,
  getUserWithWorkspace,
  resolveAvatarUrl,
  saveAvatar,
  updateUserProfile,
  changePassword,
} from "./auth.service.js";

export const REGISTRATION_DISABLED = "REGISTRATION_DISABLED";
export const REGISTRATION_DISABLED_MESSAGE =
  "Sign-up is off on this server. Sign in with your company Google account, or ask your admin for an invite.";
export const EMAIL_TAKEN = "EMAIL_TAKEN";

// Whether people may create their own account. Only on a server with open
// sign-in (no company email domain): the server cannot prove that someone
// owns the email they type, so on a company server accounts still come from
// company Google sign-in or an admin invite.
export function isSignUpOpen(): boolean {
  return isSignInOpen(env.COMPANY_EMAIL_DOMAINS);
}

export async function registerHandler(
  request: FastifyRequest<{ Body: RegisterRequest }>,
  reply: FastifyReply
) {
  if (!isSignUpOpen()) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: REGISTRATION_DISABLED_MESSAGE,
      code: REGISTRATION_DISABLED,
    } satisfies ApiResponse<null>);
  }

  const ipKey = request.ip;
  const wait = signUpByIp.retryAfterMs(ipKey);
  if (wait > 0) return sendTooManyAttempts(reply, wait);

  const body = validate(registerSchema, request.body, reply);
  if (!body) return;

  const problem = newPasswordProblem(body.password, { email: body.email });
  if (problem) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: problem,
      code: "WEAK_PASSWORD",
    } satisfies ApiResponse<null>);
  }

  // Every complete try counts, whether or not the email was free
  signUpByIp.fail(ipKey);

  const user = await createSelfRegisteredUser(body);
  if (!user) {
    return reply.status(409).send({
      success: false,
      data: null,
      error: "An account with this email already exists. Sign in instead.",
      code: EMAIL_TAKEN,
    } satisfies ApiResponse<null>);
  }

  const session = await createWebSession(request.server, user);
  logActivity({ userId: user.id, action: "auth.register", request });

  return reply.status(201).send({
    success: true,
    data: session,
  } satisfies ApiResponse<AuthResponse>);
}

export async function loginHandler(
  request: FastifyRequest<{ Body: LoginRequest }>,
  reply: FastifyReply
) {
  const body = validate(loginSchema, request.body, reply);
  if (!body) return;

  // Checked before the password, so a blocked guesser gets no answer at all
  const accountKey = body.email.trim().toLowerCase();
  const ipKey = request.ip;
  const wait = Math.max(
    loginByAccount.retryAfterMs(accountKey),
    loginByIp.retryAfterMs(ipKey)
  );
  if (wait > 0) {
    logActivity({
      action: "auth.login_blocked",
      metadata: { email: body.email },
      request,
    });
    return sendTooManyAttempts(reply, wait);
  }

  const user = await verifyCredentials(body.email, body.password);
  if (!user) {
    loginByAccount.fail(accountKey);
    loginByIp.fail(ipKey);
    logActivity({
      action: "auth.login_failed",
      metadata: { email: body.email },
      request,
    });
    return reply.status(401).send({
      success: false,
      data: null,
      error: "Invalid email or password",
    } satisfies ApiResponse<null>);
  }

  loginByAccount.reset(accountKey);

  // Checked only after a valid password so the response never reveals
  // whether an account exists
  if (!isCompanyEmail(user.email, env.COMPANY_EMAIL_DOMAINS)) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: COMPANY_ACCOUNT_MESSAGE,
      code: COMPANY_ACCOUNT_REQUIRED,
    } satisfies ApiResponse<null>);
  }
  // DEP-8: also only after a valid password
  if (user.disabledAt) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: ACCOUNT_DISABLED_MESSAGE,
      code: ACCOUNT_DISABLED,
    } satisfies ApiResponse<null>);
  }

  const session = await createWebSession(request.server, user);
  logActivity({ userId: user.id, action: "auth.login", request });

  return reply.status(200).send({
    success: true,
    data: session,
  } satisfies ApiResponse<AuthResponse>);
}

export async function meHandler(request: FastifyRequest, reply: FastifyReply) {
  const userPayload = request.user as UserPayload;

  const user = await getUserWithWorkspace(userPayload.id);
  if (!user) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "User not found",
    } satisfies ApiResponse<null>);
  }

  const avatarUrl = await resolveAvatarUrl(user.avatar);

  return reply.status(200).send({
    success: true,
    data: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatar: avatarUrl,
      role: user.role,
      workspaceId: user.workspaceId,
      workspace: user.workspace,
      hasPassword: Boolean(user.password),
      mustChangePassword: user.mustChangePassword,
      // Who can watch this person's new videos (Settings → Sharing)
      defaultVisibility: newVideoVisibility(user.defaultVisibility),
      createdAt: user.createdAt.toISOString(),
    },
  } satisfies ApiResponse<Record<string, unknown>>);
}

export async function uploadAvatarHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const userPayload = request.user as UserPayload;

  const upload = await readImageUpload(request, AVATAR_MAX_BYTES);
  if (!upload.ok) {
    return reply.status(upload.status).send({
      success: false,
      data: null,
      error: upload.error,
      code: upload.code,
    } satisfies ApiResponse<null>);
  }

  if (!s3Configured) {
    return reply.status(409).send({
      success: false,
      data: null,
      error: "Profile pictures need S3 storage, which is not set up on this server.",
      code: "STORAGE_NOT_CONFIGURED",
    } satisfies ApiResponse<null>);
  }

  try {
    // Stored with the type its bytes prove, never the one the browser sent
    const avatarUrl = await saveAvatar(userPayload.id, upload.buffer, upload.type);

    return reply.status(200).send({
      success: true,
      data: { avatarUrl },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to upload avatar";
    return reply.status(500).send({
      success: false,
      data: null,
      error: message,
    } satisfies ApiResponse<null>);
  }
}

export async function updateProfileHandler(
  request: FastifyRequest<{ Body: { name?: string; defaultVisibility?: string } }>,
  reply: FastifyReply
) {
  const userPayload = request.user as UserPayload;
  const body = validate(updateProfileSchema, request.body ?? {}, reply);
  if (!body) return;

  // Only the person's own name and their own default for new videos
  const user = await updateUserProfile(userPayload.id, {
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.defaultVisibility !== undefined
      ? { defaultVisibility: body.defaultVisibility }
      : {}),
  });

  return reply.status(200).send({
    success: true,
    data: user,
  });
}

export async function changePasswordHandler(
  request: FastifyRequest<{ Body: { currentPassword?: string; newPassword?: string } }>,
  reply: FastifyReply
) {
  const userPayload = request.user as UserPayload;
  const body = validate(changePasswordSchema, request.body, reply);
  if (!body) return;

  const wait = passwordChangeByUser.retryAfterMs(userPayload.id);
  if (wait > 0) return sendTooManyAttempts(reply, wait);

  const result = await changePassword(
    userPayload.id,
    body.currentPassword,
    body.newPassword
  );
  if (!result.ok) {
    if (result.code === "INVALID_CURRENT_PASSWORD") {
      passwordChangeByUser.fail(userPayload.id);
      logActivity({ userId: userPayload.id, action: "auth.password_change_failed", request });
    }
    // 400, not 401: a wrong current password must not end the session
    return reply.status(400).send({
      success: false,
      data: null,
      error: result.message,
      code: result.code,
    } satisfies ApiResponse<null>);
  }

  passwordChangeByUser.reset(userPayload.id);
  // Every other web and desktop sign-in ends; this browser gets a new token
  const token = await endSessionsKeepingThisOne(request);
  logActivity({ userId: userPayload.id, action: "auth.password_changed", request });
  return reply.status(200).send({
    success: true,
    data: { changed: true, token },
  } satisfies ApiResponse<{ changed: boolean; token: string }>);
}

// "Sign out of other devices": ends every web and desktop session of the
// user except the one making this request, which gets a new token
export async function signOutOtherDevicesHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const userPayload = request.user as UserPayload;
  const token = await endSessionsKeepingThisOne(request);
  logActivity({ userId: userPayload.id, action: "auth.signed_out_other_devices", request });
  return reply.status(200).send({
    success: true,
    data: { token },
  } satisfies ApiResponse<{ token: string }>);
}

async function endSessionsKeepingThisOne(request: FastifyRequest): Promise<string> {
  const { id, email, name, role, workspaceId } = request.user as UserPayload;
  await endAllSessions(id);
  // Signed after the revocation second, so it survives it (isTokenRevoked)
  return request.server.jwt.sign({ id, email, name, role, workspaceId } satisfies UserPayload);
}
