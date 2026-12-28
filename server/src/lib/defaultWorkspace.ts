import { randomUUID } from "node:crypto";
import { prisma } from "./prisma.js";

// A new account (first Google sign-in, sign-up page) joins the server's
// workspace; a fresh server without one gets it here
export async function findOrCreateDefaultWorkspaceId(): Promise<string> {
  const existing = await prisma.workspace.findFirst();
  if (existing) return existing.id;
  const created = await prisma.workspace.create({
    data: {
      name: "My Workspace",
      slug: "workspace-" + randomUUID().slice(0, 8),
    },
  });
  return created.id;
}
