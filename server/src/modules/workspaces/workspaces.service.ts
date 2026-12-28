import type { Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { prisma } from "../../lib/prisma.js";
import type {
  WorkspaceResponse,
  WorkspaceUpdateRequest,
} from "../../types/index.js";

export interface WorkspaceMemberResponse {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  role: Role;
  videoCount: number;
  createdAt: string;
}

const workspaceInclude = {
  _count: { select: { members: true } },
};

function formatWorkspace(workspace: {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  createdAt: Date;
  _count: { members: number };
}): WorkspaceResponse {
  return {
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
    logo: workspace.logo,
    memberCount: workspace._count.members,
    createdAt: workspace.createdAt.toISOString(),
  };
}

export async function getWorkspaceById(
  id: string
): Promise<WorkspaceResponse | null> {
  const workspace = await prisma.workspace.findUnique({
    where: { id },
    include: workspaceInclude,
  });
  return workspace ? formatWorkspace(workspace) : null;
}

export async function isSlugTaken(
  slug: string,
  excludeWorkspaceId: string
): Promise<boolean> {
  const existing = await prisma.workspace.findFirst({
    where: { slug, id: { not: excludeWorkspaceId } },
  });
  return existing !== null;
}

export async function updateWorkspace(
  id: string,
  data: WorkspaceUpdateRequest
): Promise<WorkspaceResponse> {
  const workspace = await prisma.workspace.update({
    where: { id },
    data,
    include: workspaceInclude,
  });
  return formatWorkspace(workspace);
}

export async function listWorkspaceMembers(
  workspaceId: string
): Promise<WorkspaceMemberResponse[]> {
  const members = await prisma.user.findMany({
    where: { workspaceId },
    select: {
      id: true,
      email: true,
      name: true,
      avatar: true,
      role: true,
      createdAt: true,
      _count: { select: { videos: true } },
    },
    orderBy: { name: "asc" },
  });

  return members.map((member) => ({
    id: member.id,
    email: member.email,
    name: member.name,
    avatar: member.avatar,
    role: member.role,
    videoCount: member._count.videos,
    createdAt: member.createdAt.toISOString(),
  }));
}

export async function findUserByEmail(email: string) {
  return prisma.user.findUnique({ where: { email } });
}

export async function addExistingUserToWorkspace(
  userId: string,
  workspaceId: string,
  role: Role
) {
  return prisma.user.update({
    where: { id: userId },
    data: { workspaceId, role },
    select: { id: true, email: true, name: true, role: true },
  });
}

export async function createInvitedUser(data: {
  email: string;
  name: string;
  role: Role;
  workspaceId: string;
  tempPassword: string;
}) {
  const password = await bcrypt.hash(data.tempPassword, 12);
  return prisma.user.create({
    data: {
      email: data.email,
      name: data.name,
      password,
      mustChangePassword: true,
      role: data.role,
      workspaceId: data.workspaceId,
    },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      createdAt: true,
    },
  });
}

export async function findMemberInWorkspace(
  memberId: string,
  workspaceId: string | null
): Promise<{ id: string; role: Role } | null> {
  if (!workspaceId) return null;
  const member = await prisma.user.findUnique({
    where: { id: memberId },
    select: { id: true, role: true, workspaceId: true },
  });
  return member && member.workspaceId === workspaceId
    ? { id: member.id, role: member.role }
    : null;
}

export async function updateMemberRole(memberId: string, role: Role) {
  return prisma.user.update({
    where: { id: memberId },
    data: { role },
    select: { id: true, name: true, role: true },
  });
}
