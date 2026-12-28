import type { Server as SocketIOServer, Namespace } from "socket.io";

let videoNs: Namespace | null = null;
let notificationNs: Namespace | null = null;

export function initializeNotifications(io: SocketIOServer): void {
  videoNs = io.of("/videos");
  notificationNs = io.of("/notifications");
}

export function notifyVideoReady(
  userId: string,
  videoId: string,
  videoTitle: string
): void {
  if (!notificationNs) {
    console.warn("Notification namespace not initialized");
    return;
  }

  notificationNs.to(`user:${userId}`).emit("video-ready", {
    type: "video-ready",
    videoId,
    title: videoTitle,
    message: `Your video "${videoTitle}" is ready to view`,
    timestamp: new Date().toISOString(),
  });
}

export function notifyVideoProcessingUpdate(
  userId: string,
  videoId: string,
  status: string,
  progress: number
): void {
  if (!notificationNs) {
    console.warn("Notification namespace not initialized");
    return;
  }

  notificationNs.to(`user:${userId}`).emit("processing-update", {
    type: "processing-update",
    videoId,
    status,
    progress,
    timestamp: new Date().toISOString(),
  });
}

export function notifyNewComment(
  videoId: string,
  comment: {
    id: string;
    text: string;
    userId: string;
    userName: string;
    timestamp: number | null;
    createdAt: string;
  }
): void {
  if (!videoNs) {
    console.warn("Video namespace not initialized");
    return;
  }

  videoNs.to(`video:${videoId}`).emit("comment-added", {
    type: "new-comment",
    videoId,
    comment,
    timestamp: new Date().toISOString(),
  });
}

// An edit or a delete: watchers re-read the list through the normal, checked
// API, so no comment text travels here
export function notifyCommentsChanged(videoId: string): void {
  if (!videoNs) return;
  videoNs.to(`video:${videoId}`).emit("comments-changed", { videoId });
}

export function notifyNewReaction(
  videoId: string,
  reaction: {
    id: string;
    emoji: string;
    userId: string;
    userName: string;
    timestamp: number;
  }
): void {
  if (!videoNs) {
    console.warn("Video namespace not initialized");
    return;
  }

  videoNs.to(`video:${videoId}`).emit("reaction-added", {
    type: "new-reaction",
    videoId,
    reaction,
    timestamp: new Date().toISOString(),
  });
}

export function notifyVideoFailed(
  userId: string,
  videoId: string,
  videoTitle: string,
  error: string
): void {
  if (!notificationNs) {
    console.warn("Notification namespace not initialized");
    return;
  }

  notificationNs.to(`user:${userId}`).emit("video-failed", {
    type: "video-failed",
    videoId,
    title: videoTitle,
    error,
    message: `Processing failed for "${videoTitle}": ${error}`,
    timestamp: new Date().toISOString(),
  });
}
