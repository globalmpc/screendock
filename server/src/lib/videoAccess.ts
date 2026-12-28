import type { FastifyReply } from "fastify";
import type { Prisma, Role, Visibility } from "@prisma/client";
import type { ApiResponse } from "../types/index.js";

// Video access rule (DEP-2/DEP-4, NFR-2): one pure decision applied on
// every read path. Viewers passed in are Company Accounts only — callers turn
// anonymous and non-company tokens into `null` first.

export const SIGN_IN_REQUIRED = "SIGN_IN_REQUIRED";
export const VIDEO_FORBIDDEN = "VIDEO_FORBIDDEN";
export const PASSWORD_REQUIRED = "PASSWORD_REQUIRED";
export const INCORRECT_PASSWORD = "INCORRECT_PASSWORD";
export const STREAM_FORBIDDEN = "STREAM_FORBIDDEN";

export type AccessDenyCode =
  | typeof SIGN_IN_REQUIRED
  | typeof VIDEO_FORBIDDEN
  | typeof PASSWORD_REQUIRED
  | typeof INCORRECT_PASSWORD
  | typeof STREAM_FORBIDDEN;

export type AccessDecision =
  | { allowed: true }
  | { allowed: false; code: AccessDenyCode };

export interface AccessVideo {
  userId: string;
  visibility: Visibility;
}

export interface AccessViewer {
  id: string;
  role: Role;
}

export interface AccessOptions {
  // The share API checks the password; companion paths accept the signed
  // share pass it issues instead (`true` when valid). `undefined` means no
  // password or pass was proven (PASSWORD → owner only); `false` means
  // the share API was given a wrong or missing password. It only ever affects
  // PASSWORD videos — it grants nothing for PRIVATE or WORKSPACE.
  passwordVerified?: boolean;
  // WORKSPACE videos also need the viewer in the owner's workspace (read from
  // the database by `workspaceAccess`). Anything but `true` denies.
  sameWorkspace?: boolean;
}

const ALLOW: AccessDecision = { allowed: true };

function deny(code: AccessDenyCode): AccessDecision {
  return { allowed: false, code };
}

export function decideVideoAccess(
  video: AccessVideo,
  viewer: AccessViewer | null | undefined,
  options: AccessOptions = {}
): AccessDecision {
  // Only the owner always sees their video. Admins follow the same rule as
  // everyone else: they manage users and storage, not other people's videos
  if (viewer && viewer.id === video.userId) {
    return ALLOW;
  }

  switch (video.visibility) {
    case "ANYONE_WITH_LINK":
      return ALLOW;
    case "WORKSPACE":
      if (!viewer) return deny(SIGN_IN_REQUIRED);
      return options.sameWorkspace === true ? ALLOW : deny(VIDEO_FORBIDDEN);
    case "PASSWORD":
      if (options.passwordVerified === true) return ALLOW;
      if (options.passwordVerified === false) return deny(PASSWORD_REQUIRED);
      return viewer ? deny(VIDEO_FORBIDDEN) : deny(SIGN_IN_REQUIRED);
    case "PRIVATE":
    default:
      // Anonymous viewers get SIGN_IN_REQUIRED so visibility is not revealed
      return viewer ? deny(VIDEO_FORBIDDEN) : deny(SIGN_IN_REQUIRED);
  }
}

// The same rule as a Prisma filter, for listings that can't decide row by
// row. `viewerWorkspaceId` must come from the database (currentWorkspaceId).
// Matches decideVideoAccess without a password or share pass.
export function visibleVideosWhere(
  viewer: AccessViewer,
  viewerWorkspaceId: string | null
): Prisma.VideoWhereInput {
  const or: Prisma.VideoWhereInput[] = [
    { userId: viewer.id },
    { visibility: "ANYONE_WITH_LINK" },
  ];
  if (viewerWorkspaceId) {
    or.push({ visibility: "WORKSPACE", user: { workspaceId: viewerWorkspaceId } });
  }
  return { OR: or };
}

const DENIALS: Record<AccessDenyCode, { status: number; message: string }> = {
  SIGN_IN_REQUIRED: {
    status: 401,
    message: "Sign in with your company account to view this video",
  },
  VIDEO_FORBIDDEN: {
    status: 403,
    message: "You do not have access to this video",
  },
  PASSWORD_REQUIRED: {
    status: 401,
    message: "Password required to view this video",
  },
  INCORRECT_PASSWORD: { status: 401, message: "Incorrect password" },
  STREAM_FORBIDDEN: {
    status: 403,
    message: "This stream link is invalid or has expired",
  },
};

// Deny bodies never carry video fields (title, thumbnail, owner, counts)
export function sendAccessDenied(reply: FastifyReply, code: AccessDenyCode) {
  const { status, message } = DENIALS[code];
  return reply.status(status).send({
    success: false,
    data: null,
    error: message,
    code,
  } satisfies ApiResponse<null>);
}
