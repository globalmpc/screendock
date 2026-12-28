const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

/** Who can watch a person's new videos: their own choice in Settings */
export type DefaultVisibility = "PRIVATE" | "WORKSPACE" | "ANYONE_WITH_LINK";

export interface User {
  id: string;
  email: string;
  name: string;
  // The name the server sends: a ready-to-load picture URL, or null
  avatar: string | null;
  role: "ADMIN" | "MEMBER" | "VIEWER";
  workspaceId: string;
  createdAt: string;
  updatedAt: string;
  /** Signs in with a password (not Google only): may change it */
  hasPassword?: boolean;
  /** Invited with a one-time password: must choose their own first */
  mustChangePassword?: boolean;
  /** Who can watch this person's new videos */
  defaultVisibility?: DefaultVisibility;
}

export interface VideoUser {
  id: string;
  name: string;
  avatar: string | null;
}

export interface VideoComment {
  id: string;
  videoId: string;
  userId: string;
  user: VideoUser;
  text: string;
  timestamp: number | null;
  parentId: string | null;
  replies: VideoComment[];
  createdAt: string;
  updatedAt: string;
}

export interface VideoPreviewSprite {
  url: string;
  intervalSeconds: number;
  tileWidth: number;
  tileHeight: number;
  columns: number;
  frameCount: number;
}

export interface Video {
  id: string;
  title: string;
  description: string | null;
  userId: string;
  user: VideoUser;
  folderId: string | null;
  isDriveVideo: boolean;
  // Share API only, PASSWORD videos after the correct password
  sharePass?: string;
  thumbnailUrl: string | null;
  playbackUrl: string | null;
  duration: number | null;
  fileSize: string | null;
  resolution: string | null;
  mimeType: string;
  status: "UPLOADING" | "PROCESSING" | "TRANSCRIBING" | "SUMMARIZING" | "READY" | "FAILED";
  uploadProgress: number;
  transcription: {
    fullText: string;
    segments: Array<{ start: number; end: number; text: string }>;
    language: string;
  } | null;
  summary: string | null;
  chapters: Array<{ time: number; title: string }> | null;
  keyPoints: string[] | null;
  previewSprite: VideoPreviewSprite | null;
  shareId: string;
  visibility: "PRIVATE" | "WORKSPACE" | "ANYONE";
  viewCount: number;
  comments: VideoComment[];
  createdAt: string;
  updatedAt: string;
}

export interface Comment {
  id: string;
  text: string;
  content?: string;
  timestamp: number | null;
  videoId: string;
  userId: string;
  parentId: string | null;
  user: { id: string; name: string; avatar?: string | null; avatarUrl?: string | null };
  replies: Comment[];
  createdAt: string;
  updatedAt: string;
}

export interface Reaction {
  id: string;
  emoji: string;
  timestamp: number;
  videoId: string;
  userId: string;
  user: { id: string; name: string; avatar?: string | null };
  createdAt: string;
}

export interface ShareSettings {
  id: string;
  videoId: string;
  visibility: "PRIVATE" | "WORKSPACE" | "ANYONE_WITH_LINK" | "PASSWORD";
  /** Masked: only tells whether a password is set */
  password: string | null;
  shareId: string;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  workspaceId: string;
  createdBy: string;
  videoCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  storageLimit: number;
  storageUsed: number;
  memberCount: number;
  /** Priced per company, never per seat */
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceMember {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  role: "ADMIN" | "MEMBER" | "VIEWER";
  videoCount: number;
  createdAt: string;
}

export interface VideoAnalytics {
  videoId: string;
  title: string;
  totalViews: number;
  uniqueViewers: number;
  avgWatchedSeconds: number;
  avgCompletionRate: number;
  viewsOverTime: Array<{ date: string; views: number }>;
}

export interface AdminOverview {
  totalVideos: number;
  totalViews: number;
  totalStorageBytes: number;
  totalStorageFormatted: string;
  activeUsers: number;
  avgCompletionRate: number;
}

export interface AdminStorage {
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

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  role: "ADMIN" | "MEMBER" | "VIEWER";
  workspaceId: string | null;
  videoCount: number;
  createdAt: string;
}

export interface AdminLogEntry {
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

export interface Transcript {
  id: string;
  videoId: string;
  segments: Array<{
    start: number;
    end: number;
    text: string;
  }>;
  fullText: string;
}

export interface AiSummary {
  summary: string;
  chapters: Array<{ time: number; title: string }>;
  keyPoints: string[];
}

// ─── Fetch Wrapper ──────────────────────────────────────────────────────────

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    // Machine-readable reason from the server (e.g. "SIGN_IN_REQUIRED")
    public code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// PASSWORD videos: the share API returns a short-lived `sharePass` after the
// correct password; the share page sends it back on that video's calls
function sharePassHeaders(sharePass?: string): Record<string, string> {
  return sharePass ? { "X-Share-Pass": sharePass } : {};
}

async function fetchApi<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const token =
    typeof window !== "undefined" ? localStorage.getItem("screendock_token") : null;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) || {}),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  // Remove Content-Type for FormData or when there's no body
  if (options.body instanceof FormData || !options.body) {
    delete headers["Content-Type"];
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({ message: "Request failed" }));
    // An expired/invalid session must not look like a normal failure — drop the
    // dead token so the app routes back to login instead of silently failing
    // (e.g. a recording would otherwise just download to the user's computer).
    // A password 401 on a share link says nothing about the session — keep it.
    const isPasswordChallenge =
      errorBody.code === "PASSWORD_REQUIRED" ||
      errorBody.code === "INCORRECT_PASSWORD";
    if (
      response.status === 401 &&
      !isPasswordChallenge &&
      token &&
      typeof window !== "undefined" &&
      !endpoint.startsWith("/api/auth/")
    ) {
      localStorage.removeItem("screendock_token");
    }
    throw new ApiError(
      response.status,
      errorBody.error || errorBody.message || `Request failed with status ${response.status}`,
      typeof errorBody.code === "string" ? errorBody.code : undefined,
    );
  }

  return response.json();
}

// ─── Auth ───────────────────────────────────────────────────────────────────

export const authApi = {
  login(email: string, password: string) {
    return fetchApi<ApiResponse<{ user: User; token: string }>>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },

  // Only works on a server that allows sign-up (see /api/auth/providers)
  register(name: string, email: string, password: string) {
    return fetchApi<ApiResponse<{ user: User; token: string }>>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password }),
    });
  },

  getMe() {
    return fetchApi<ApiResponse<User>>("/api/auth/me");
  },

  // The person's own name and their own default for new videos
  updateProfile(changes: { name?: string; defaultVisibility?: DefaultVisibility }) {
    return fetchApi<ApiResponse<{ name: string; defaultVisibility: DefaultVisibility }>>(
      "/api/auth/profile",
      { method: "PUT", body: JSON.stringify(changes) },
    );
  },

  changePassword(currentPassword: string, newPassword: string) {
    // Ends every other session; `token` replaces this browser's session
    return fetchApi<ApiResponse<{ changed: boolean; token: string }>>("/api/auth/password", {
      method: "PUT",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  signOutOtherDevices() {
    return fetchApi<ApiResponse<{ token: string }>>("/api/auth/sign-out-other-devices", {
      method: "POST",
    });
  },
};

// ─── Desktop ─────────────────────────────────────────────────────────

export const desktopApi = {
  // Public: the one-time code from /desktop/open is the credential
  exchangeOpenCode(code: string) {
    return fetchApi<
      ApiResponse<{ user: User; token: string; video_id: string }>
    >("/api/desktop/open-codes/exchange", {
      method: "POST",
      body: JSON.stringify({ code }),
    });
  },
};

// ─── Videos ─────────────────────────────────────────────────────────────────

export const videosApi = {
  async list(params?: { page?: number; limit?: number; sort?: string; folderId?: string; search?: string }) {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set("page", String(params.page));
    if (params?.limit) searchParams.set("limit", String(params.limit));
    if (params?.sort) {
      // Map frontend sort names to server sortBy + sortOrder
      const sortMap: Record<string, { sortBy: string; sortOrder: string }> = {
        newest: { sortBy: "createdAt", sortOrder: "desc" },
        oldest: { sortBy: "createdAt", sortOrder: "asc" },
        most_viewed: { sortBy: "viewCount", sortOrder: "desc" },
        longest: { sortBy: "duration", sortOrder: "desc" },
      };
      const mapped = sortMap[params.sort];
      if (mapped) {
        searchParams.set("sortBy", mapped.sortBy);
        searchParams.set("sortOrder", mapped.sortOrder);
      }
    }
    if (params?.folderId) searchParams.set("folderId", params.folderId);
    if (params?.search) searchParams.set("search", params.search);
    const qs = searchParams.toString();
    // Server returns { success, data: { videos: Video[], pagination } }
    const response = await fetchApi<ApiResponse<{ videos: Video[]; pagination: PaginatedResponse<Video>["pagination"] }>>(`/api/videos${qs ? `?${qs}` : ""}`);
    return {
      success: response.success,
      data: response.data.videos,
      pagination: response.data.pagination,
    } as PaginatedResponse<Video>;
  },

  get(id: string) {
    return fetchApi<ApiResponse<Video>>(`/api/videos/${id}`);
  },

  async listShared(params?: { page?: number; limit?: number; search?: string }) {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set("page", String(params.page));
    if (params?.limit) searchParams.set("limit", String(params.limit));
    if (params?.search) searchParams.set("search", params.search);
    const qs = searchParams.toString();
    const response = await fetchApi<ApiResponse<{ videos: Video[]; pagination: PaginatedResponse<Video>["pagination"] }>>(`/api/shared-videos${qs ? `?${qs}` : ""}`);
    return {
      data: response.data.videos,
      pagination: response.data.pagination,
    } as PaginatedResponse<Video>;
  },

  create(data: { title: string; description?: string; folderId?: string; mimeType?: string }) {
    return fetchApi<ApiResponse<Video>>("/api/videos", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  update(id: string, data: { title?: string; description?: string; folderId?: string | null }) {
    return fetchApi<ApiResponse<Video>>(`/api/videos/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },

  delete(id: string) {
    return fetchApi<ApiResponse<null>>(`/api/videos/${id}`, {
      method: "DELETE",
    });
  },

  recordView(
    id: string,
    data: { watchedSeconds: number; completionRate?: number },
    sharePass?: string,
  ) {
    return fetchApi<ApiResponse<null>>(`/api/videos/${id}/view`, {
      method: "POST",
      headers: sharePassHeaders(sharePass),
      body: JSON.stringify({ watchedSeconds: data.watchedSeconds, completionRate: data.completionRate ?? 0 }),
    });
  },
};

// ─── Upload (multipart S3) ──────────────────────────────────────────────────

export const uploadApi = {
  initiateUpload(videoId: string, data: { filename: string; contentType?: string }) {
    return fetchApi<ApiResponse<{ uploadId: string; key: string }>>(
      `/api/videos/${videoId}/upload/initiate`,
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    );
  },

  getPresignedUrl(videoId: string, data: { key: string; uploadId: string; partNumber: number }) {
    return fetchApi<ApiResponse<{ presignedUrl: string }>>(
      `/api/videos/${videoId}/upload/presign`,
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    );
  },

  completeUpload(
    videoId: string,
    data: { key: string; uploadId: string; parts: Array<{ PartNumber: number; ETag: string }>; duration?: number; fileSize?: number },
  ) {
    return fetchApi<ApiResponse<{ message: string }>>(
      `/api/videos/${videoId}/upload/complete`,
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    );
  },
};

// ─── Comments ───────────────────────────────────────────────────────────────

export const commentsApi = {
  list(videoId: string, sharePass?: string) {
    return fetchApi<ApiResponse<Comment[]>>(`/api/videos/${videoId}/comments`, {
      headers: sharePassHeaders(sharePass),
    });
  },

  create(
    videoId: string,
    data: { text: string; timestamp?: number; parentId?: string },
    sharePass?: string,
  ) {
    return fetchApi<ApiResponse<Comment>>(`/api/videos/${videoId}/comments`, {
      method: "POST",
      headers: sharePassHeaders(sharePass),
      body: JSON.stringify(data),
    });
  },

  update(videoId: string, commentId: string, data: { content: string }) {
    return fetchApi<ApiResponse<Comment>>(`/api/comments/${commentId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },

  delete(videoId: string, commentId: string) {
    return fetchApi<ApiResponse<null>>(`/api/comments/${commentId}`, {
      method: "DELETE",
    });
  },

  reply(
    videoId: string,
    parentId: string,
    data: { content: string; timestamp?: number },
    sharePass?: string,
  ) {
    return fetchApi<ApiResponse<Comment>>(`/api/comments/${parentId}/replies`, {
      method: "POST",
      headers: sharePassHeaders(sharePass),
      body: JSON.stringify(data),
    });
  },
};

// ─── Reactions ──────────────────────────────────────────────────────────────

export const reactionsApi = {
  list(videoId: string, sharePass?: string) {
    return fetchApi<ApiResponse<Reaction[]>>(`/api/videos/${videoId}/reactions`, {
      headers: sharePassHeaders(sharePass),
    });
  },

  create(
    videoId: string,
    data: { emoji: string; timestamp: number },
    sharePass?: string,
  ) {
    return fetchApi<ApiResponse<Reaction>>(`/api/videos/${videoId}/reactions`, {
      method: "POST",
      headers: sharePassHeaders(sharePass),
      body: JSON.stringify(data),
    });
  },

  delete(videoId: string, reactionId: string) {
    return fetchApi<ApiResponse<null>>(`/api/videos/${videoId}/reactions/${reactionId}`, {
      method: "DELETE",
    });
  },
};

// ─── Sharing ────────────────────────────────────────────────────────────────

export const sharingApi = {
  getSettings(videoId: string) {
    return fetchApi<ApiResponse<ShareSettings>>(`/api/videos/${videoId}/share-settings`);
  },

  updateSettings(
    videoId: string,
    data: {
      visibility?: string;
      password?: string | null;
    },
  ) {
    return fetchApi<ApiResponse<ShareSettings>>(`/api/videos/${videoId}/share-settings`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },

  getByShareId(shareId: string, password?: string) {
    // In a header, not the address, so it stays out of logs. Encoded because
    // a header cannot carry every character.
    return fetchApi<ApiResponse<Video>>(`/api/share/${shareId}`, {
      headers: password
        ? { "X-Share-Password": encodeURIComponent(password) }
        : {},
    });
  },
};

// ─── Folders ────────────────────────────────────────────────────────────────

export const foldersApi = {
  list() {
    return fetchApi<ApiResponse<Folder[]>>("/api/folders");
  },

  create(data: { name: string; parentId?: string }) {
    return fetchApi<ApiResponse<Folder>>("/api/folders", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },

  update(id: string, data: { name: string }) {
    return fetchApi<ApiResponse<Folder>>(`/api/folders/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },

  delete(id: string) {
    return fetchApi<ApiResponse<null>>(`/api/folders/${id}`, {
      method: "DELETE",
    });
  },

  async getVideos(id: string) {
    const response = await fetchApi<ApiResponse<{ videos: Video[]; pagination: { total: number } }>>(`/api/folders/${id}/videos`);
    return { ...response, data: response.data.videos } as ApiResponse<Video[]>;
  },
};

// ─── Workspaces ─────────────────────────────────────────────────────────────

export const workspacesApi = {
  get(id?: string) {
    return fetchApi<ApiResponse<Workspace>>(id ? `/api/workspaces/${id}` : "/api/workspaces/current");
  },

  update(id: string, data: { name?: string; slug?: string }) {
    return fetchApi<ApiResponse<Workspace>>(`/api/workspaces/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },

  getMembers() {
    return fetchApi<ApiResponse<WorkspaceMember[]>>("/api/workspaces/members");
  },

  inviteMember(data: { email: string; name: string; role?: string }) {
    return fetchApi<
      ApiResponse<{
        id: string;
        email: string;
        name: string;
        role: string;
        message: string;
        /** Only for a newly created member: shown once, never stored here */
        tempPassword?: string;
      }>
    >(
      "/api/workspaces/invite",
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    );
  },

  changeRole(memberId: string, role: string) {
    return fetchApi<ApiResponse<{ id: string; name: string; role: string }>>(
      `/api/workspaces/members/${memberId}/role`,
      {
        method: "PUT",
        body: JSON.stringify({ role }),
      },
    );
  },
};

// ─── Analytics ──────────────────────────────────────────────────────────────

export const analyticsApi = {
  videoAnalytics(videoId: string) {
    return fetchApi<ApiResponse<VideoAnalytics>>(`/api/videos/${videoId}/analytics`);
  },

  adminOverview() {
    return fetchApi<ApiResponse<AdminOverview>>("/api/admin/analytics/overview");
  },

  adminStorage() {
    return fetchApi<ApiResponse<AdminStorage>>("/api/admin/analytics/storage");
  },
};

// ─── Admin ──────────────────────────────────────────────────────────────────

export const adminApi = {
  listUsers(params?: { page?: number; limit?: number; search?: string }) {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set("page", String(params.page));
    if (params?.limit) searchParams.set("limit", String(params.limit));
    if (params?.search) searchParams.set("search", params.search);
    const qs = searchParams.toString();
    return fetchApi<ApiResponse<{ users: AdminUser[]; pagination: PaginatedResponse<User>["pagination"] }>>(
      `/api/admin/users${qs ? `?${qs}` : ""}`,
    );
  },

  updateUser(userId: string, data: { role?: string }) {
    return fetchApi<ApiResponse<User>>(`/api/admin/users/${userId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  },

  getStorage() {
    return fetchApi<ApiResponse<AdminStorage>>("/api/admin/storage");
  },

  listLogs(params?: { page?: number; limit?: number; action?: string; search?: string }) {
    const searchParams = new URLSearchParams();
    if (params?.page) searchParams.set("page", String(params.page));
    if (params?.limit) searchParams.set("limit", String(params.limit));
    if (params?.action) searchParams.set("action", params.action);
    if (params?.search) searchParams.set("search", params.search);
    const qs = searchParams.toString();
    return fetchApi<ApiResponse<{ logs: AdminLogEntry[]; pagination: PaginatedResponse<AdminLogEntry>["pagination"] }>>(
      `/api/admin/logs${qs ? `?${qs}` : ""}`,
    );
  },
};
