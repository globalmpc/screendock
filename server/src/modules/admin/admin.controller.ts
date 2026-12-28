import type { FastifyRequest, FastifyReply } from "fastify";
import type {
  ApiResponse,
  AdminUserResponse,
  AdminUserUpdateRequest,
  ActivityLogResponse,
  Pagination,
  StorageAnalytics,
} from "../../types/index.js";
import { validate } from "../../utils/validation.js";
import { endAllSessions } from "../desktop/desktop.service.js";
import { adminUserUpdateSchema } from "./admin.schemas.js";
import { findVideoRecord } from "../videos/videos.service.js";
import { addTranscodeJob, isQueueAvailable } from "../../utils/queue.js";
import {
  listAdminUsers,
  findUserById,
  updateUserRole,
  getStorageAnalytics,
  listActivityLogs,
} from "./admin.service.js";

export async function listUsersHandler(
  request: FastifyRequest<{
    Querystring: { page?: string; limit?: string; search?: string };
  }>,
  reply: FastifyReply
) {
  const page = Math.max(1, parseInt(request.query.page ?? "1", 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, parseInt(request.query.limit ?? "50", 10) || 50)
  );
  const search = request.query.search;

  const result = await listAdminUsers(page, limit, search);

  return reply.status(200).send({
    success: true,
    data: result,
  } satisfies ApiResponse<{
    users: AdminUserResponse[];
    pagination: Pagination;
  }>);
}

export async function updateUserHandler(
  request: FastifyRequest<{
    Params: { id: string };
    Body: AdminUserUpdateRequest;
  }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const body = validate(adminUserUpdateSchema, request.body, reply);
  if (!body) return;

  const existingUser = await findUserById(id);
  if (!existingUser) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "User not found",
    } satisfies ApiResponse<null>);
  }

  const updatedUser = await updateUserRole(id, body.role);
  // The role travels in the session token: end the user's sessions so the
  // new role applies now, not when an old token expires
  if (existingUser.role !== body.role) {
    await endAllSessions(id);
  }
  return reply.status(200).send({
    success: true,
    data: updatedUser,
  } satisfies ApiResponse<AdminUserResponse>);
}

export async function retranscodeVideoHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;

  const video = await findVideoRecord(id);
  if (!video) {
    return reply.status(404).send({
      success: false,
      data: null,
      error: "Video not found",
    } satisfies ApiResponse<null>);
  }

  if (!video.originalKey) {
    return reply.status(400).send({
      success: false,
      data: null,
      error: "Video has no source file to re-transcode",
    } satisfies ApiResponse<null>);
  }

  if (!isQueueAvailable()) {
    return reply.status(503).send({
      success: false,
      data: null,
      error: "Processing queue is not available",
    } satisfies ApiResponse<null>);
  }

  const jobId = await addTranscodeJob({
    videoId: video.id,
    originalKey: video.originalKey,
    userId: video.userId,
  });

  return reply.status(202).send({
    success: true,
    data: { jobId, videoId: video.id },
  } satisfies ApiResponse<{ jobId: string | null; videoId: string }>);
}

export async function getStorageHandler(
  _request: FastifyRequest,
  reply: FastifyReply
) {
  const storage = await getStorageAnalytics();
  return reply.status(200).send({
    success: true,
    data: storage,
  } satisfies ApiResponse<StorageAnalytics>);
}

export async function listLogsHandler(
  request: FastifyRequest<{
    Querystring: {
      page?: string;
      limit?: string;
      userId?: string;
      action?: string;
      search?: string;
    };
  }>,
  reply: FastifyReply
) {
  const page = Math.max(1, parseInt(request.query.page ?? "1", 10) || 1);
  const limit = Math.min(
    200,
    Math.max(1, parseInt(request.query.limit ?? "50", 10) || 50)
  );

  const result = await listActivityLogs(page, limit, {
    userId: request.query.userId,
    action: request.query.action,
    search: request.query.search,
  });

  return reply.status(200).send({
    success: true,
    data: result,
  } satisfies ApiResponse<{
    logs: ActivityLogResponse[];
    pagination: Pagination;
  }>);
}
