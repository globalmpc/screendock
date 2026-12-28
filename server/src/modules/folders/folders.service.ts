import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type {
  FolderResponse,
  Pagination,
  UserPayload,
  VideoListResponse,
} from "../../types/index.js";
import { formatVideo, videoInclude } from "../videos/videos.formatter.js";
import { visibleVideosWhere as accessWhere } from "../../lib/videoAccess.js";
import { currentWorkspaceId } from "../../lib/workspaceAccess.js";

type FolderViewer = Pick<UserPayload, "id" | "role">;

// Video counts use the same access filter as the folder video list, so a
// folder never reveals how many hidden videos it holds
async function folderInclude(viewer: FolderViewer) {
  const videos = { where: await visibleVideosWhere(viewer) };
  return {
    _count: { select: { videos } },
    children: {
      include: { _count: { select: { videos } } },
      orderBy: { name: "asc" },
    },
  } satisfies Prisma.FolderInclude;
}

type FolderWithRelations = Prisma.FolderGetPayload<{
  include: Awaited<ReturnType<typeof folderInclude>>;
}>;

function formatFolder(folder: FolderWithRelations): FolderResponse {
  return {
    id: folder.id,
    name: folder.name,
    parentId: folder.parentId,
    workspaceId: folder.workspaceId,
    videoCount: folder._count.videos,
    children: folder.children.map((child) => ({
      id: child.id,
      name: child.name,
      parentId: child.parentId,
      workspaceId: child.workspaceId,
      videoCount: child._count.videos,
      children: [],
      createdAt: child.createdAt.toISOString(),
    })),
    createdAt: folder.createdAt.toISOString(),
  };
}

export async function listUserFolders(
  viewer: FolderViewer,
  workspaceId: string
): Promise<FolderResponse[]> {
  const folders = await prisma.folder.findMany({
    where: { workspaceId, userId: viewer.id, parentId: null },
    include: await folderInclude(viewer),
    orderBy: { name: "asc" },
  });
  return folders.map(formatFolder);
}

export async function findFolderById(id: string) {
  return prisma.folder.findUnique({ where: { id } });
}

export async function createFolder(
  data: {
    name: string;
    parentId: string | null;
    userId: string;
    workspaceId: string;
  },
  viewer: FolderViewer
): Promise<FolderResponse> {
  const folder = await prisma.folder.create({
    data,
    include: await folderInclude(viewer),
  });
  return formatFolder(folder);
}

export async function renameFolder(
  id: string,
  name: string,
  viewer: FolderViewer
): Promise<FolderResponse> {
  const folder = await prisma.folder.update({
    where: { id },
    data: { name },
    include: await folderInclude(viewer),
  });
  return formatFolder(folder);
}

export async function deleteFolderWithChildren(id: string): Promise<void> {
  const folder = await prisma.folder.findUnique({
    where: { id },
    include: { children: { select: { id: true } } },
  });
  if (!folder) return;

  await prisma.$transaction(async (tx) => {
    await tx.video.updateMany({
      where: { folderId: id },
      data: { folderId: null },
    });

    for (const child of folder.children) {
      await tx.video.updateMany({
        where: { folderId: child.id },
        data: { folderId: null },
      });
      await tx.folder.delete({ where: { id: child.id } });
    }

    await tx.folder.delete({ where: { id } });
  });
}

// Folder listings follow the single access rule (lib/videoAccess.ts):
// other users' PRIVATE and PASSWORD videos are hidden, and WORKSPACE videos
// only show to current members of the owner's workspace
export async function visibleVideosWhere(
  viewer: FolderViewer
): Promise<Prisma.VideoWhereInput> {
  return accessWhere(viewer, await currentWorkspaceId(viewer.id));
}

export async function folderVideosWhere(
  folderId: string,
  viewer: FolderViewer
): Promise<Prisma.VideoWhereInput> {
  return { folderId, ...(await visibleVideosWhere(viewer)) };
}

export async function getFolderVideos(
  folderId: string,
  viewer: FolderViewer,
  page: number,
  limit: number,
  authToken?: string
): Promise<VideoListResponse> {
  const where = await folderVideosWhere(folderId, viewer);
  const [videos, total] = await Promise.all([
    prisma.video.findMany({
      where,
      include: videoInclude,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.video.count({ where }),
  ]);

  const pagination: Pagination = {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
  };

  return {
    videos: await Promise.all(
      videos.map((video) => formatVideo(video))
    ),
    pagination,
  };
}
