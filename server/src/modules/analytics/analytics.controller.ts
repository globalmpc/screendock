import type { FastifyRequest, FastifyReply } from "fastify";
import type {
  ApiResponse,
  UserPayload,
  AnalyticsOverview,
  StorageAnalytics,
  UsageAnalytics,
  VideoAnalytics,
} from "../../types/index.js";
import {
  findVideoForAnalytics,
  getVideoAnalytics,
  getOverviewAnalytics,
  getStorageAnalytics,
  getUsageAnalytics,
} from "./analytics.service.js";

export async function getVideoAnalyticsHandler(
  request: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
) {
  const { id } = request.params;
  const user = request.user as UserPayload;

  const video = await findVideoForAnalytics(id);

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
      error: "You do not have permission to view analytics for this video",
    } satisfies ApiResponse<null>);
  }

  const analytics = await getVideoAnalytics(video);

  return reply.status(200).send({
    success: true,
    data: analytics,
  } satisfies ApiResponse<VideoAnalytics>);
}

export async function getOverviewAnalyticsHandler(
  _request: FastifyRequest,
  reply: FastifyReply
) {
  const overview = await getOverviewAnalytics();

  return reply.status(200).send({
    success: true,
    data: overview,
  } satisfies ApiResponse<AnalyticsOverview>);
}

export async function getStorageAnalyticsHandler(
  _request: FastifyRequest,
  reply: FastifyReply
) {
  const storage = await getStorageAnalytics();

  return reply.status(200).send({
    success: true,
    data: storage,
  } satisfies ApiResponse<StorageAnalytics>);
}

export async function getUsageAnalyticsHandler(
  _request: FastifyRequest,
  reply: FastifyReply
) {
  const usage = await getUsageAnalytics();

  return reply.status(200).send({
    success: true,
    data: usage,
  } satisfies ApiResponse<UsageAnalytics>);
}
