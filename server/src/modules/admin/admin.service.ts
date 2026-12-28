import type { Role, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type {
  AdminUserResponse,
  ActivityLogResponse,
  Pagination,
  StorageAnalytics,
} from "../../types/index.js";

const adminUserSelect = {
  id: true,
  email: true,
  name: true,
  avatar: true,
  role: true,
  workspaceId: true,
  createdAt: true,
  _count: { select: { videos: true } },
} as const;

type AdminUserRecord = {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  role: Role;
  workspaceId: string | null;
  createdAt: Date;
  _count: { videos: number };
};

function formatAdminUser(user: AdminUserRecord): AdminUserResponse {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatar: user.avatar,
    role: user.role,
    workspaceId: user.workspaceId,
    videoCount: user._count.videos,
    createdAt: user.createdAt.toISOString(),
  };
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const idx = Math.min(i, sizes.length - 1);
  return `${(bytes / Math.pow(1024, idx)).toFixed(2)} ${sizes[idx]}`;
}

export async function listAdminUsers(
  page: number,
  limit: number,
  search?: string
): Promise<{ users: AdminUserResponse[]; pagination: Pagination }> {
  const where = search
    ? {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { email: { contains: search, mode: "insensitive" as const } },
        ],
      }
    : {};

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: adminUserSelect,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.user.count({ where }),
  ]);

  return {
    users: users.map(formatAdminUser),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
}

export async function findUserById(id: string) {
  return prisma.user.findUnique({ where: { id } });
}

export async function updateUserRole(
  id: string,
  role: Role
): Promise<AdminUserResponse> {
  const user = await prisma.user.update({
    where: { id },
    data: { role },
    select: adminUserSelect,
  });
  return formatAdminUser(user);
}

export async function getStorageAnalytics(): Promise<StorageAnalytics> {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      videos: { select: { fileSize: true } },
    },
  });

  let totalBytes = 0;
  const byUser = users
    .map((user) => {
      const bytes = user.videos.reduce(
        (sum, video) => sum + Number(video.fileSize ?? 0),
        0
      );
      totalBytes += bytes;
      return {
        userId: user.id,
        userName: user.name,
        bytes,
        formatted: formatBytes(bytes),
        videoCount: user.videos.length,
      };
    })
    .filter((user) => user.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);

  return {
    totalBytes,
    formatted: formatBytes(totalBytes),
    byUser,
  };
}

export async function listActivityLogs(
  page: number,
  limit: number,
  filters: { userId?: string; action?: string; search?: string }
): Promise<{ logs: ActivityLogResponse[]; pagination: Pagination }> {
  const where: Prisma.ActivityLogWhereInput = {};

  if (filters.userId) {
    where.userId = filters.userId;
  }
  if (filters.action) {
    where.action = filters.action;
  }
  if (filters.search) {
    where.user = {
      OR: [
        { name: { contains: filters.search, mode: "insensitive" } },
        { email: { contains: filters.search, mode: "insensitive" } },
      ],
    };
  }

  const [logs, total] = await Promise.all([
    prisma.activityLog.findMany({
      where,
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.activityLog.count({ where }),
  ]);

  return {
    logs: logs.map((log) => ({
      id: log.id,
      userId: log.userId,
      userName: log.user?.name ?? null,
      userEmail: log.user?.email ?? null,
      action: log.action,
      targetId: log.targetId,
      metadata: log.metadata as Record<string, unknown> | null,
      ipAddress: log.ipAddress,
      userAgent: log.userAgent,
      createdAt: log.createdAt.toISOString(),
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
}
