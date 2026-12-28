import type { FastifyRequest, FastifyReply } from "fastify";
import type {
  ApiResponse,
  UserPayload,
  WorkspaceResponse,
  WorkspaceUpdateRequest,
} from "../../types/index.js";
import { validate } from "../../utils/validation.js";
import { generateTempPassword } from "../../lib/password.js";
import { endAllSessions } from "../desktop/desktop.service.js";
import { env } from "../../config/env.js";
import {
  COMPANY_ACCOUNT_REQUIRED,
  isCompanyEmail,
} from "../../lib/companyAccount.js";
import {
  inviteMemberSchema,
  workspaceUpdateSchema,
} from "./workspaces.schemas.js";
import {
  getWorkspaceById,
  isSlugTaken,
  updateWorkspace,
  listWorkspaceMembers,
  findUserByEmail,
  addExistingUserToWorkspace,
  createInvitedUser,
  updateMemberRole,
  findMemberInWorkspace,
} from "./workspaces.service.js";
import type { WorkspaceMemberResponse } from "./workspaces.service.js";


export async function getCurrentWorkspaceHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const user = request.user as UserPayload;

  if (!user.workspaceId) {
    return reply.status(200).send({
      success: true,
      data: null,
    } satisfies ApiResponse<null>);
  }

  const workspace = await getWorkspaceById(user.workspaceId);
  if (!workspace) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Workspace not found",
    } satisfies ApiResponse<null>);
  }

  return reply.status(200).send({
    success: true,
    data: workspace,
  } satisfies ApiResponse<WorkspaceResponse>);
}

export async function updateWorkspaceHandler(
  request: FastifyRequest<{
    Params: { id: string };
    Body: WorkspaceUpdateRequest;
  }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  if (user.workspaceId !== id) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not belong to this workspace",
    } satisfies ApiResponse<null>);
  }

  if (user.role !== "ADMIN") {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "Only admins can update workspace settings",
    } satisfies ApiResponse<null>);
  }

  const body = validate(workspaceUpdateSchema, request.body, reply);
  if (!body) return;

  if (body.slug && (await isSlugTaken(body.slug, id))) {
    return reply.status(409).send({
      success: false,
      data: null,
      error: "This slug is already taken",
    } satisfies ApiResponse<null>);
  }

  const workspace = await updateWorkspace(id, body);
  return reply.status(200).send({
    success: true,
    data: workspace,
  } satisfies ApiResponse<WorkspaceResponse>);
}

export async function listCurrentMembersHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const user = request.user as UserPayload;

  if (!user.workspaceId) {
    return reply.status(200).send({
      success: true,
      data: [],
    } satisfies ApiResponse<never[]>);
  }

  const members = await listWorkspaceMembers(user.workspaceId);
  return reply.status(200).send({
    success: true,
    data: members,
  } satisfies ApiResponse<WorkspaceMemberResponse[]>);
}

export async function inviteMemberHandler(
  request: FastifyRequest<{
    Body: { email: string; name: string; role?: string };
  }>,
  reply: FastifyReply
) {
  const user = request.user as UserPayload;

  if (user.role !== "ADMIN") {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "Only admins can invite members",
    } satisfies ApiResponse<null>);
  }

  if (!user.workspaceId) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "You are not part of a workspace",
    } satisfies ApiResponse<null>);
  }

  const body = validate(inviteMemberSchema, request.body, reply);
  if (!body) return;

  const { name } = body;
  // Stored lowercase so a later Google sign-in finds this invited user
  const email = body.email.trim().toLowerCase();
  const role = body.role ?? "MEMBER";

  if (!isCompanyEmail(email, env.COMPANY_EMAIL_DOMAINS)) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "Only company email addresses can be invited",
      code: COMPANY_ACCOUNT_REQUIRED,
    } satisfies ApiResponse<null>);
  }

  const existing = await findUserByEmail(email);
  if (existing) {
    if (!existing.workspaceId) {
      const updated = await addExistingUserToWorkspace(
        existing.id,
        user.workspaceId,
        role
      );
      return reply.status(200).send({
        success: true,
        data: { ...updated, message: "Existing user added to workspace" },
      });
    }
    return reply.status(409).send({
      success: false,
      data: null,
      error: "A user with this email already exists in a workspace",
    } satisfies ApiResponse<null>);
  }

  // A new random one-time password per invite, returned only in this
  // response: the admin passes it on, the member replaces it at first sign-in
  const tempPassword = generateTempPassword();
  const newUser = await createInvitedUser({
    email,
    name,
    role,
    workspaceId: user.workspaceId,
    tempPassword,
  });

  return reply.status(201).send({
    success: true,
    data: {
      ...newUser,
      createdAt: newUser.createdAt.toISOString(),
      tempPassword,
      message: `Invited ${name}. Share the one-time password with them; they choose their own at first sign-in.`,
    },
  });
}

export async function changeMemberRoleHandler(
  request: FastifyRequest<{
    Params: { memberId: string };
    Body: { role: string };
  }>,
  reply: FastifyReply
) {
  const user = request.user as UserPayload;
  const { memberId } = request.params;
  const role = (request.body as { role?: unknown } | undefined)?.role;

  if (user.role !== "ADMIN") {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "Only admins can change roles",
    } satisfies ApiResponse<null>);
  }

  if (typeof role !== "string" || !["ADMIN", "MEMBER", "VIEWER"].includes(role)) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "Invalid role",
    } satisfies ApiResponse<null>);
  }

  // Only members of the admin's own workspace (an unknown id and another
  // workspace's user look the same)
  const member = await findMemberInWorkspace(memberId, user.workspaceId);
  if (!member) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Member not found",
    } satisfies ApiResponse<null>);
  }

  const updated = await updateMemberRole(
    memberId,
    role as "ADMIN" | "MEMBER" | "VIEWER"
  );
  // The role travels in the session token: end the member's sessions so the
  // new role applies now, not when an old token expires
  if (member.role !== role) {
    await endAllSessions(memberId);
  }

  return reply.status(200).send({
    success: true,
    data: updated,
  });
}

export async function listWorkspaceMembersHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  if (user.workspaceId !== id) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not belong to this workspace",
    } satisfies ApiResponse<null>);
  }

  const members = await listWorkspaceMembers(id);
  return reply.status(200).send({
    success: true,
    data: members,
  } satisfies ApiResponse<WorkspaceMemberResponse[]>);
}
