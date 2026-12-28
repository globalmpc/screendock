import type { Role, Visibility, VideoStatus } from "@prisma/client";


export interface ApiResponse<T> {
  success: boolean;
  data: T;
  error?: string;
  // Machine-readable error code for clients that branch on the failure
  code?: string;
}


export interface UserPayload {
  id: string;
  email: string;
  name: string;
  role: Role;
  workspaceId: string | null;
}

// Desktop access token claims; signed with the desktop key only
export interface DesktopTokenClaims {
  id: string;
  email: string;
  role: Role;
  workspaceId: string | null;
  // Refresh-token family this sign-in opened
  fam: string;
  typ: "desktop";
}

export interface RegisterRequest {
  email: string;
  name: string;
  password: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthResponse {
  token: string;
  user: {
    id: string;
    email: string;
    name: string;
    avatar: string | null;
    role: Role;
    workspaceId: string | null;
    // Signs in with a password (not Google only): may change it
    hasPassword: boolean;
    // Invited with a one-time password: must choose their own first
    mustChangePassword: boolean;
    // Who can watch this person's new videos (never PASSWORD)
    defaultVisibility: "PRIVATE" | "WORKSPACE" | "ANYONE_WITH_LINK";
  };
}

// ─── Videos ──────────────────────────────────────────────────────────────────

export interface VideoUploadRequest {
  title: string;
  description?: string;
  folderId?: string;
  mimeType?: string;
  fileSize?: number;
}

export interface VideoUpdateRequest {
  title?: string;
  description?: string;
  folderId?: string | null;
}

export interface ActivityLogResponse {
  id: string;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  action: string;
  targetId: string | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface VideoPreviewSprite {
  url: string;
  intervalSeconds: number;
  tileWidth: number;
  tileHeight: number;
  columns: number;
  frameCount: number;
}

export interface StoredPreviewSprite {
  key: string;
  intervalSeconds: number;
  tileWidth: number;
  tileHeight: number;
  columns: number;
  frameCount: number;
}

export interface VideoResponse {
  id: string;
  title: string;
  description: string | null;
  userId: string;
  user: {
    id: string;
    name: string;
    avatar: string | null;
  };
  folderId: string | null;
  // Storage keys are never exposed (DEP-4); clients only need the kind
  isDriveVideo: boolean;
  thumbnailUrl: string | null;
  playbackUrl: string | null;
  duration: number | null;
  fileSize: string | null;
  resolution: string | null;
  mimeType: string;
  status: VideoStatus;
  uploadProgress: number;
  transcription: {
    fullText: string;
    segments: TranscriptionSegment[];
    language: string;
  } | null;
  summary: string | null;
  chapters: ChapterMarker[] | null;
  keyPoints: string[] | null;
  previewSprite: VideoPreviewSprite | null;
  shareId: string;
  visibility: Visibility;
  viewCount: number;
  comments: CommentResponse[];
  createdAt: string;
  updatedAt: string;
  // Share API only, PASSWORD videos after a correct password: send back as
  // X-Share-Pass on reactions, comments, replies and the view heartbeat
  sharePass?: string;
}

export interface VideoListQuery {
  page?: number;
  limit?: number;
  folderId?: string;
  status?: VideoStatus;
  search?: string;
  sortBy?: "createdAt" | "title" | "viewCount" | "duration";
  sortOrder?: "asc" | "desc";
}

export interface VideoListResponse {
  videos: VideoResponse[];
  pagination: Pagination;
}

// ─── Comments ────────────────────────────────────────────────────────────────

export interface CommentRequest {
  text: string;
  timestamp?: number;
  parentId?: string;
}

export interface CommentResponse {
  id: string;
  videoId: string;
  userId: string;
  user: {
    id: string;
    name: string;
    avatar: string | null;
  };
  text: string;
  timestamp: number | null;
  parentId: string | null;
  replies: CommentResponse[];
  createdAt: string;
  updatedAt: string;
}

// ─── Reactions ───────────────────────────────────────────────────────────────

export interface ReactionRequest {
  emoji: string;
  timestamp: number;
}

export interface ReactionResponse {
  id: string;
  videoId: string;
  userId: string;
  user: {
    id: string;
    name: string;
    avatar: string | null;
  };
  emoji: string;
  timestamp: number;
  createdAt: string;
}

// ─── Sharing ─────────────────────────────────────────────────────────────────

/**
 * Link-preview data for a share link (Slack/KakaoTalk unfurls). Only videos
 * shared with "anyone with the link" expose a title or thumbnail; everything
 * else returns `isPublic: false` and nothing more.
 */
export type SharePreview =
  | {
      isPublic: true;
      title: string;
      durationSeconds: number | null;
      thumbnailUrl: string | null;
    }
  | { isPublic: false };

export interface ShareSettings {
  visibility: Visibility;
  password: string | null;
  shareId: string;
  shareUrl: string;
}

export interface ShareSettingsUpdate {
  visibility: Visibility;
  password?: string | null;
}

// ─── Transcription ───────────────────────────────────────────────────────────

export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
}

// ─── Chapters ────────────────────────────────────────────────────────────────

export interface ChapterMarker {
  time: number;
  title: string;
}

// ─── Pagination ──────────────────────────────────────────────────────────────

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

// ─── Analytics ───────────────────────────────────────────────────────────────

export interface AnalyticsOverview {
  totalVideos: number;
  totalViews: number;
  totalStorageBytes: number;
  totalStorageFormatted: string;
  activeUsers: number;
  avgCompletionRate: number;
}

export interface StorageAnalytics {
  totalBytes: number;
  formatted: string;
  byUser: Array<{
    userId: string;
    userName: string;
    bytes: number;
    formatted: string;
    videoCount: number;
  }>;
}

export interface UsageAnalytics {
  recordingsPerDay: Array<{
    date: string;
    count: number;
  }>;
  viewsPerDay: Array<{
    date: string;
    count: number;
  }>;
  topCreators: Array<{
    userId: string;
    userName: string;
    videoCount: number;
    totalViews: number;
  }>;
}

export interface VideoAnalytics {
  videoId: string;
  title: string;
  totalViews: number;
  uniqueViewers: number;
  avgWatchedSeconds: number;
  avgCompletionRate: number;
  viewsOverTime: Array<{
    date: string;
    views: number;
  }>;
}

// ─── Workspace ───────────────────────────────────────────────────────────────

export interface WorkspaceResponse {
  id: string;
  name: string;
  slug: string;
  logo: string | null;
  memberCount: number;
  createdAt: string;
}

export interface WorkspaceUpdateRequest {
  name?: string;
  slug?: string;
  logo?: string;
}

// ─── Folder ──────────────────────────────────────────────────────────────────

export interface FolderResponse {
  id: string;
  name: string;
  parentId: string | null;
  workspaceId: string;
  videoCount: number;
  children: FolderResponse[];
  createdAt: string;
}

export interface FolderCreateRequest {
  name: string;
  parentId?: string;
}

export interface FolderUpdateRequest {
  name: string;
}

// ─── Admin ───────────────────────────────────────────────────────────────────

export interface AdminUserResponse {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  role: Role;
  workspaceId: string | null;
  videoCount: number;
  createdAt: string;
}

export interface AdminUserUpdateRequest {
  role: Role;
}

// ─── View Heartbeat ──────────────────────────────────────────────────────────

export interface ViewHeartbeatRequest {
  watchedSeconds: number;
  completionRate: number;
}

// ─── Queue Job Payloads ──────────────────────────────────────────────────────

export interface TranscodeJobPayload {
  videoId: string;
  originalKey: string;
  userId: string;
}

export interface TranscriptionJobPayload {
  videoId: string;
  audioKey: string;
  userId: string;
}

export interface SummaryJobPayload {
  videoId: string;
  userId: string;
}

// ─── Fastify Augmentation ────────────────────────────────────────────────────

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: UserPayload;
    user: UserPayload;
  }
}
