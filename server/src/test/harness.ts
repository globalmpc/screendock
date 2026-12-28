// Route test harness: a bare Fastify app with the real auth plugin and the
// real route modules under test. Prisma delegates are swapped per test with
// Object.defineProperty (mock.method can't patch the generated delegates).
import "./setupEnv.js";
import { createHash } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import type { Role, Visibility } from "@prisma/client";
import authPlugin from "../plugins/auth.js";
import { prisma } from "../lib/prisma.js";
import type { UserPayload } from "../types/index.js";

type RouteModule = (fastify: FastifyInstance) => Promise<void>;

export async function buildApp(
  ...routes: RouteModule[]
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(authPlugin);
  for (const route of routes) {
    await app.register(route);
  }
  await app.ready();
  return app;
}

export function stubPrisma(model: string, delegate: Record<string, unknown>) {
  Object.defineProperty(prisma, model, {
    value: delegate,
    configurable: true,
    writable: true,
  });
}

// DEP-8: every authenticated request looks up the user's status. Default:
// any user exists and is not disabled. Tests that stub "user" replace this.
// Workspace membership: by default every user is in the owner's workspace.
export function sameWorkspaceUsers(workspaceId: string | null = "ws-1") {
  return async ({ where }: { where: { id: { in: string[] } } }) =>
    where.id.in.map((id) => ({ id, workspaceId }));
}
stubPrisma("user", {
  findUnique: async () => ({ disabledAt: null }),
  findMany: sameWorkspaceUsers(),
});

// Activity logging is fire-and-forget; keep it off the (absent) database
export function stubActivityLog() {
  stubPrisma("activityLog", { create: async () => ({}) });
}

export const OWNER_ID = "owner-1";

export function userPayload(overrides: Partial<UserPayload> = {}): UserPayload {
  return {
    id: "viewer-1",
    email: "viewer@example.com",
    name: "Viewer",
    role: "MEMBER" as Role,
    workspaceId: "ws-1",
    ...overrides,
  };
}

export function signToken(
  app: FastifyInstance,
  overrides: Partial<UserPayload> = {}
): string {
  return app.jwt.sign(userPayload(overrides));
}

export function bearer(token: string) {
  return { authorization: `Bearer ${token}` };
}

export const SECRET_TITLE = "Quarterly secret roadmap";
export const DRIVE_FILE_ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";

// A fully-populated video row (VideoWithRelations shape) stored on Drive
export function videoRow(
  overrides: Partial<{
    id: string;
    userId: string;
    visibility: Visibility;
    password: string | null;
    shareId: string;
    originalKey: string;
    processedKey: string | null;
    thumbnailKey: string | null;
    previewSprite: unknown;
    folderId: string | null;
    title: string;
  }> = {}
) {
  const now = new Date("2026-10-01T00:00:00Z");
  return {
    id: "video-1",
    title: SECRET_TITLE,
    description: "Internal only",
    userId: OWNER_ID,
    user: { id: OWNER_ID, name: "Owner Person", avatar: null },
    folderId: null,
    originalKey: `gdrive:${DRIVE_FILE_ID}`,
    processedKey: `gdrive:${DRIVE_FILE_ID}`,
    thumbnailKey: "gdrive:1ThumbFileIdXXXXXXXXXXXXXXXXXXXXX",
    duration: 42,
    fileSize: BigInt(1000),
    resolution: "1920x1080",
    mimeType: "video/mp4",
    status: "READY",
    uploadProgress: 100,
    transcription: null,
    summary: null,
    chapters: null,
    keyPoints: null,
    previewSprite: {
      key: "gdrive:1SpriteFileIdXXXXXXXXXXXXXXXXXXXX",
      intervalSeconds: 2,
      tileWidth: 160,
      tileHeight: 90,
      columns: 10,
      frameCount: 21,
    },
    shareId: "share-abc",
    visibility: "WORKSPACE" as Visibility,
    password: null,
    viewCount: 7,
    comments: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

// Deny bodies must carry nothing but the error envelope
export function assertNoVideoLeak(body: string) {
  if (body.includes(SECRET_TITLE) || body.includes("Owner Person")) {
    throw new Error(`Response leaked video metadata: ${body}`);
  }
  const parsed = JSON.parse(body) as Record<string, unknown>;
  const keys = Object.keys(parsed).sort().join(",");
  if (keys !== "code,data,error,success" || parsed.data !== null) {
    throw new Error(`Unexpected deny body shape: ${body}`);
  }
}

// In-memory evaluation of the listing filter shapes produced by
// visibleVideosWhere (folderId, OR of userId / visibility / owner workspace)
export type ListingWhere = {
  folderId?: string;
  OR?: Array<{
    userId?: string;
    visibility?: Visibility;
    user?: { workspaceId: string };
  }>;
};

export function matchesListing(
  row: { folderId: string | null; userId: string; visibility: Visibility },
  where: ListingWhere,
  workspaceOf: (userId: string) => string | null
): boolean {
  if (where.folderId !== undefined && row.folderId !== where.folderId) return false;
  if (!where.OR) return true;
  return where.OR.some((c) => {
    if (c.userId !== undefined) return c.userId === row.userId;
    if (c.visibility !== row.visibility) return false;
    return !c.user || workspaceOf(row.userId) === c.user.workspaceId;
  });
}

// The video the stream tests sign Drive URLs for. A stubbed video row must
// carry the same access settings, or the URL is refused as minted under
// settings that have since changed.
export const STREAM_VIDEO = {
  id: "stream-video-1",
  visibility: "WORKSPACE",
  password: null,
} as const;

export function streamVideoRow(userId: string) {
  return { ...STREAM_VIDEO, userId };
}

// Google sign-in (lib/loginCode.ts): the secret a browser keeps, and the
// hash of it that travels through Google
export const LOGIN_VERIFIER = "v".repeat(43);
export const LOGIN_CHALLENGE = createHash("sha256")
  .update(LOGIN_VERIFIER)
  .digest("base64url");
