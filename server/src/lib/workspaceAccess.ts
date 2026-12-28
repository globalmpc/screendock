import { prisma } from "./prisma.js";
import type { AccessOptions, AccessVideo, AccessViewer } from "./videoAccess.js";

// WORKSPACE videos: Company Account AND a current member of the owner's
// workspace. Membership is read from the database, not the JWT, so a removed
// member loses access at once. Only queried when it can change the decision.
export async function workspaceAccess(
  video: AccessVideo,
  viewer: AccessViewer | null | undefined
): Promise<Pick<AccessOptions, "sameWorkspace">> {
  if (
    video.visibility !== "WORKSPACE" ||
    !viewer ||
    viewer.id === video.userId
  ) {
    return {};
  }
  const people = await prisma.user.findMany({
    where: { id: { in: [viewer.id, video.userId] } },
    select: { id: true, workspaceId: true },
  });
  const viewerWs = people.find((p) => p.id === viewer.id)?.workspaceId;
  const ownerWs = people.find((p) => p.id === video.userId)?.workspaceId;
  return { sameWorkspace: Boolean(viewerWs && ownerWs && viewerWs === ownerWs) };
}

// The viewer's workspace as stored now (the JWT copy can be stale)
export async function currentWorkspaceId(userId: string): Promise<string | null> {
  const [user] = await prisma.user.findMany({
    where: { id: { in: [userId] } },
    select: { id: true, workspaceId: true },
  });
  return user?.workspaceId ?? null;
}
