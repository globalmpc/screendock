import type { FastifyRequest, FastifyReply } from "fastify";
import type {
  ApiResponse,
  UserPayload,
  FolderResponse,
  FolderCreateRequest,
  FolderUpdateRequest,
  VideoListResponse,
} from "../../types/index.js";
import { validate } from "../../utils/validation.js";
import { bearerToken } from "../../utils/request.js";
import { folderCreateSchema, folderUpdateSchema } from "./folders.schemas.js";
import {
  listUserFolders,
  findFolderById,
  createFolder,
  renameFolder,
  deleteFolderWithChildren,
  getFolderVideos,
} from "./folders.service.js";
import { currentWorkspaceId } from "../../lib/workspaceAccess.js";

// Workspace is read from the database, not the 7-day JWT, so a member who was
// removed or moved loses folder access at once
async function inFolderWorkspace(
  folder: { workspaceId: string },
  userId: string
): Promise<boolean> {
  const workspaceId = await currentWorkspaceId(userId);
  return Boolean(workspaceId) && folder.workspaceId === workspaceId;
}

// Renaming, deleting and adding sub-folders are for the folder's owner only.
// Other workspace members may open a folder (they see only the videos they
// are allowed to see), never change it
async function canChangeFolder(
  folder: { workspaceId: string; userId: string },
  userId: string
): Promise<boolean> {
  return folder.userId === userId && (await inFolderWorkspace(folder, userId));
}

export async function listFoldersHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const user = request.user as UserPayload;
  const workspaceId = await currentWorkspaceId(user.id);

  if (!workspaceId) {
    return reply.status(200).send({
      success: true,
      data: [],
    } satisfies ApiResponse<FolderResponse[]>);
  }

  const folders = await listUserFolders(user, workspaceId);
  return reply.status(200).send({
    success: true,
    data: folders,
  } satisfies ApiResponse<FolderResponse[]>);
}

export async function createFolderHandler(
  request: FastifyRequest<{ Body: FolderCreateRequest }>,
  reply: FastifyReply
) {
  const user = request.user as UserPayload;
  const body = validate(folderCreateSchema, request.body, reply);
  if (!body) return;

  const workspaceId = await currentWorkspaceId(user.id);
  if (!workspaceId) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "You must belong to a workspace to create folders",
    } satisfies ApiResponse<null>);
  }

  if (body.parentId) {
    const parent = await findFolderById(body.parentId);
    // A sub-folder goes under one of the caller's own folders only
    if (!parent || parent.workspaceId !== workspaceId || parent.userId !== user.id) {
      return reply.status(400).send({
        success: false,
        data: null,
        error: "Parent folder not found",
      } satisfies ApiResponse<null>);
    }
  }

  const folder = await createFolder({
    name: body.name,
    parentId: body.parentId ?? null,
    userId: user.id,
    workspaceId,
  }, user);

  return reply.status(201).send({
    success: true,
    data: folder,
  } satisfies ApiResponse<FolderResponse>);
}

export async function updateFolderHandler(
  request: FastifyRequest<{ Params: { id: string }; Body: FolderUpdateRequest }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;
  const body = validate(folderUpdateSchema, request.body, reply);
  if (!body) return;

  const folder = await findFolderById(id);
  if (!folder) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Folder not found",
    } satisfies ApiResponse<null>);
  }
  if (!(await canChangeFolder(folder, user.id))) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have access to this folder",
    } satisfies ApiResponse<null>);
  }

  const updated = await renameFolder(id, body.name, user);
  return reply.status(200).send({
    success: true,
    data: updated,
  } satisfies ApiResponse<FolderResponse>);
}

export async function deleteFolderHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  const folder = await findFolderById(id);
  if (!folder) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Folder not found",
    } satisfies ApiResponse<null>);
  }
  if (!(await canChangeFolder(folder, user.id))) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have access to this folder",
    } satisfies ApiResponse<null>);
  }

  await deleteFolderWithChildren(id);
  return reply.status(200).send({
    success: true,
    data: { message: "Folder deleted successfully" },
  } satisfies ApiResponse<{ message: string }>);
}

export async function getFolderVideosHandler(
  request: FastifyRequest<{
    Params: { id: string };
    Querystring: { page?: string; limit?: string };
  }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;
  const page = Math.max(1, parseInt(request.query.page ?? "1", 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, parseInt(request.query.limit ?? "20", 10) || 20)
  );

  const folder = await findFolderById(id);
  if (!folder) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Folder not found",
    } satisfies ApiResponse<null>);
  }
  if (!(await inFolderWorkspace(folder, user.id))) {
    return reply.status(403).send({
      success: false,
      data: null,
      error: "You do not have access to this folder",
    } satisfies ApiResponse<null>);
  }

  const result = await getFolderVideos(
    id,
    user,
    page,
    limit,
    bearerToken(request)
  );
  return reply.status(200).send({
    success: true,
    data: result,
  } satisfies ApiResponse<VideoListResponse>);
}
