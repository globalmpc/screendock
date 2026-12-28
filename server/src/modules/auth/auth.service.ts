import { forgetUserStatus } from "../../lib/accountStatus.js";
import bcrypt from "bcryptjs";
import { newPasswordProblem } from "../../lib/password.js";
import type { User } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import type { AuthResponse, UserPayload } from "../../types/index.js";
import { prisma } from "../../lib/prisma.js";
import { uploadToS3 } from "../../utils/s3.js";
import { resolveAvatarUrl } from "../../lib/avatarUrl.js";
import { findOrCreateDefaultWorkspaceId } from "../../lib/defaultWorkspace.js";
import { newVideoVisibility, type DefaultVisibility } from "../../lib/defaultVisibility.js";

export async function findUserByEmail(email: string): Promise<User | null> {
  return prisma.user.findUnique({ where: { email } });
}

// A person signing up on their own (only on a server with open sign-in).
// They join the server's workspace as a member, like a first Google sign-in.
// Returns null when the email already has an account.
export async function createSelfRegisteredUser(data: {
  email: string;
  name: string;
  password: string;
}): Promise<User | null> {
  // Stored in lower case, like invites and Google accounts
  const typed = data.email.trim();
  const email = typed.toLowerCase();
  const existing =
    (await prisma.user.findUnique({ where: { email } })) ??
    (typed !== email ? await prisma.user.findUnique({ where: { email: typed } }) : null);
  if (existing) return null;

  const workspaceId = await findOrCreateDefaultWorkspaceId();
  try {
    return await prisma.user.create({
      data: {
        email,
        name: data.name,
        password: await bcrypt.hash(data.password, 12),
        role: "MEMBER",
        workspaceId,
        selfRegistered: true,
      },
    });
  } catch (err) {
    // Two sign-ups for one email at the same moment: the second loses
    if ((err as { code?: string }).code === "P2002") return null;
    throw err;
  }
}

export async function verifyCredentials(
  email: string,
  password: string
): Promise<User | null> {
  // Emails are stored in lower case (invites, Google); try the typed form
  // first for any older row that is not
  const typed = email.trim();
  const lower = typed.toLowerCase();
  const user =
    (await prisma.user.findUnique({ where: { email: typed } })) ??
    (lower !== typed
      ? await prisma.user.findUnique({ where: { email: lower } })
      : null);
  if (!user || !user.password) return null;

  const isValid = await bcrypt.compare(password, user.password);
  if (!isValid) return null;

  return user;
}

export async function getUserWithWorkspace(id: string) {
  return prisma.user.findUnique({
    where: { id },
    include: {
      workspace: {
        select: {
          id: true,
          name: true,
          slug: true,
          logo: true,
        },
      },
    },
  });
}

export { resolveAvatarUrl };

// The web session email login returns: a default-expiry JWT plus the user shape
export async function createWebSession(
  fastify: FastifyInstance,
  user: User
): Promise<AuthResponse> {
  const payload: UserPayload = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    workspaceId: user.workspaceId,
  };
  const token = fastify.jwt.sign(payload);
  // A broken avatar lookup must not cost the user their sign-in (an Open Code
  // is already spent by now)
  const avatarUrl = await resolveAvatarUrl(user.avatar).catch(() => null);
  return {
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      avatar: avatarUrl,
      role: user.role,
      defaultVisibility: newVideoVisibility(user.defaultVisibility),
      workspaceId: user.workspaceId,
      hasPassword: Boolean(user.password),
      mustChangePassword: user.mustChangePassword === true,
    },
  };
}

export async function saveAvatar(
  userId: string,
  buffer: Buffer,
  mimetype: string
): Promise<string> {
  const avatarKey = `avatars/${userId}/avatar.jpg`;
  await uploadToS3(avatarKey, buffer, mimetype);

  const avatarUrl = `s3:${avatarKey}`;
  await prisma.user.update({
    where: { id: userId },
    data: { avatar: avatarUrl },
  });

  return avatarUrl;
}

export async function updateUserProfile(
  userId: string,
  changes: { name?: string; defaultVisibility?: DefaultVisibility }
) {
  return prisma.user.update({
    where: { id: userId },
    data: changes,
    select: {
      id: true,
      name: true,
      email: true,
      avatar: true,
      role: true,
      defaultVisibility: true,
    },
  });
}

export type ChangePasswordResult =
  | { ok: true }
  | { ok: false; code: "PASSWORD_NOT_SET" | "INVALID_CURRENT_PASSWORD" | "WEAK_PASSWORD"; message: string };

// Only accounts that already have a password can change it: a stolen web
// session must not be able to add a password to a Google-only account
export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<ChangePasswordResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, password: true },
  });
  if (!user?.password) {
    return {
      ok: false,
      code: "PASSWORD_NOT_SET",
      message: "This account signs in with Google and has no password",
    };
  }
  if (!(await bcrypt.compare(currentPassword, user.password))) {
    return {
      ok: false,
      code: "INVALID_CURRENT_PASSWORD",
      message: "Current password is incorrect",
    };
  }
  const problem = newPasswordProblem(newPassword, {
    email: user.email,
    current: currentPassword,
  });
  if (problem) return { ok: false, code: "WEAK_PASSWORD", message: problem };

  await prisma.user.update({
    where: { id: userId },
    data: {
      password: await bcrypt.hash(newPassword, 12),
      mustChangePassword: false,
    },
  });
  // The "must change password" answer is cached per user
  forgetUserStatus(userId);
  return { ok: true };
}
