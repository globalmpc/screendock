import { google } from "googleapis";
import type { Readable } from "stream";
import { driveFolderName, escapeDriveQuery } from "../config/envGuard.js";
import { env } from "../config/env.js";

/**
 * Google Drive upload service for ScreenDock.
 * Provides functions to upload videos, create folders, and manage permissions.
 */

interface DriveUploadResult {
  fileId: string;
  webViewLink: string;
  directLink: string;
}

/**
 * Create an authenticated OAuth2 client from stored tokens.
 */
function createAuthClient(
  accessToken: string,
  refreshToken?: string | null,
  signal?: AbortSignal
) {
  const oauth2Client = new google.auth.OAuth2({
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri:
      process.env.GOOGLE_REDIRECT_URI || "http://localhost:4000/api/auth/google/callback",
    // Every request of this client stops when the caller aborts
    ...(signal ? { transporterOptions: { signal } } : {}),
  });

  oauth2Client.setCredentials({
    access_token: accessToken,
    refresh_token: refreshToken || undefined,
  });

  return oauth2Client;
}

/**
 * Upload a file buffer to Google Drive.
 */
export async function uploadToDrive(
  accessToken: string,
  refreshToken: string | null,
  fileSource: Readable | Buffer,
  fileName: string,
  mimeType: string,
  folderId?: string | null,
  options?: { signal?: AbortSignal }
): Promise<DriveUploadResult> {
  const auth = createAuthClient(accessToken, refreshToken);
  const driveClient = google.drive({ version: "v3", auth });

  const fileMetadata: Record<string, unknown> = {
    name: fileName,
  };

  if (folderId) {
    fileMetadata.parents = [folderId];
  }

  const { Readable: ReadableStream } = await import("stream");
  const body = Buffer.isBuffer(fileSource)
    ? ReadableStream.from(fileSource)
    : fileSource;

  // `signal` is a gaxios option: aborting it ends the outgoing request, which
  // a destroyed source stream alone does not (googleapis feeds it with pipe())
  const response = await driveClient.files.create(
    {
      requestBody: fileMetadata,
      media: {
        mimeType,
        body,
      },
      fields: "id, webViewLink, webContentLink",
    },
    options?.signal ? { signal: options.signal } : undefined
  );

  const fileId = response.data.id!;

  return {
    fileId,
    webViewLink: response.data.webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
    directLink: getDirectPlaybackUrl(fileId),
  };
}

/**
 * Download a Drive file to a local path.
 */
export async function downloadFromDrive(
  accessToken: string,
  refreshToken: string | null,
  fileId: string,
  destinationPath: string
): Promise<void> {
  const auth = createAuthClient(accessToken, refreshToken);
  const driveClient = google.drive({ version: "v3", auth });

  const response = await driveClient.files.get(
    { fileId, alt: "media" },
    { responseType: "stream" }
  );

  const { createWriteStream } = await import("node:fs");
  const { pipeline } = await import("node:stream/promises");
  await pipeline(response.data as Readable, createWriteStream(destinationPath));
}

/**
 * Create a folder in Google Drive. Returns the folder ID.
 */
export async function createFolder(
  accessToken: string,
  refreshToken: string | null,
  folderName: string
): Promise<string> {
  const auth = createAuthClient(accessToken, refreshToken);
  const driveClient = google.drive({ version: "v3", auth });

  const response = await driveClient.files.create({
    requestBody: {
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
    },
    fields: "id",
  });

  return response.data.id!;
}

/**
 * Find an existing folder by name. Returns the folder ID or null.
 */
export async function findFolder(
  accessToken: string,
  refreshToken: string | null,
  folderName: string
): Promise<string | null> {
  const auth = createAuthClient(accessToken, refreshToken);
  const driveClient = google.drive({ version: "v3", auth });

  const response = await driveClient.files.list({
    q: `name='${escapeDriveQuery(folderName)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fields: "files(id, name)",
    spaces: "drive",
  });

  const files = response.data.files;
  if (!files || files.length === 0) {
    return null;
  }
  const firstFile = files[0];
  if (!firstFile) {
    return null;
  }
  return firstFile.id!;
}

/**
 * Get or create the recordings folder ("ScreenDock" unless
 * GOOGLE_DRIVE_FOLDER_NAME overrides it) in the user's Drive.
 */
export async function getOrCreateScreenDockFolder(
  accessToken: string,
  refreshToken: string | null,
  existingFolderId?: string | null
): Promise<string> {
  // If we already have a folder ID stored, verify it still exists
  if (existingFolderId) {
    try {
      const auth = createAuthClient(accessToken, refreshToken);
      const driveClient = google.drive({ version: "v3", auth });
      const response = await driveClient.files.get({
        fileId: existingFolderId,
        fields: "id, trashed",
      });
      if (response.data.id && !response.data.trashed) {
        return existingFolderId;
      }
    } catch {
      // Folder doesn't exist anymore, create a new one
    }
  }

  // Try to find existing folder
  const folderName = driveFolderName();
  const existing = await findFolder(accessToken, refreshToken, folderName);
  if (existing) {
    return existing;
  }

  // Create new folder
  return createFolder(accessToken, refreshToken, folderName);
}

/**
 * Generate a direct playback URL for a Google Drive file.
 * This URL can be used in a video player.
 */
export function getDirectPlaybackUrl(fileId: string): string {
  return `https://drive.google.com/uc?export=download&id=${fileId}`;
}

/**
 * Get a streaming-friendly preview URL for a Google Drive file.
 */
export function getStreamingUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/preview`;
}

export interface DomainPermission {
  role: "reader";
  type: "domain";
  domain: string;
  allowFileDiscovery: false;
}

export interface ExistingPermission {
  id?: string | null;
  type?: string | null;
  role?: string | null;
  domain?: string | null;
  allowFileDiscovery?: boolean | null;
  // Drive sets `inherited: true` on grants that come from a parent folder or
  // shared drive; those can't be deleted on the file itself
  permissionDetails?: Array<{ inherited?: boolean | null }> | null;
}

export interface PermissionPlan {
  add: DomainPermission[];
  // Permission IDs to delete: link-open (type anyone) grants, and company-domain
  // grants that are not a hidden reader grant (replaced by a correct one)
  remove: string[];
  // Left unchanged, for a human to look at: grants to domains outside the
  // company list, and inherited grants that would otherwise be removed
  needsAttention: string[];
}

/**
 * One reader grant per company domain, hidden from Drive search (DEP-3).
 * Files are never shared with "anyone with the link".
 */
export function buildCompanyDomainPermissions(
  domains: readonly string[]
): DomainPermission[] {
  return [...new Set(domains.map((d) => d.trim().toLowerCase()))]
    .filter((domain) => domain.length > 0)
    .map((domain) => ({
      role: "reader",
      type: "domain",
      domain,
      allowFileDiscovery: false,
    }));
}

function isCorrectDomainGrant(p: ExistingPermission): boolean {
  return p.role === "reader" && p.allowFileDiscovery === false;
}

// Any inherited part means the grant can't be fully removed on the file
function isInherited(p: ExistingPermission): boolean {
  return p.permissionDetails?.some((d) => d.inherited === true) ?? false;
}

function describePermission(p: ExistingPermission): string {
  const target = p.domain ? ` ${p.domain}` : "";
  return `${p.type ?? "unknown"}${target} (${p.role ?? "unknown role"}, id ${p.id ?? "?"})`;
}

/**
 * Diff a file's current permissions against the company-only target:
 * remove every link-open grant; a company-domain grant counts as correct only
 * when it is a reader grant hidden from search — any other one (writer,
 * discoverable, unknown discovery) is replaced (deleted, correct one added).
 * Never deleted: user/group grants and grants to non-company domains (the
 * latter are reported), and inherited grants (reported; their domain is not
 * re-added either, since the file can't override what its parent grants).
 */
export function planPermissionChanges(
  existing: readonly ExistingPermission[],
  domains: readonly string[]
): PermissionPlan {
  const target = buildCompanyDomainPermissions(domains);
  const targetDomains = new Set(target.map((p) => p.domain));
  const companyGrants = existing.filter(
    (p) =>
      p.type === "domain" &&
      p.domain &&
      targetDomains.has(p.domain.toLowerCase())
  );
  const correctDomains = new Set(
    companyGrants
      .filter(isCorrectDomainGrant)
      .map((p) => p.domain!.toLowerCase())
  );

  const remove: string[] = [];
  const needsAttention: string[] = [];
  const blockedDomains = new Set<string>();
  for (const p of [
    ...existing.filter((p) => p.type === "anyone"),
    ...companyGrants.filter((p) => !isCorrectDomainGrant(p)),
  ]) {
    if (isInherited(p)) {
      needsAttention.push(
        `inherited ${describePermission(p)} — change it on the parent folder or shared drive`
      );
      if (p.domain) blockedDomains.add(p.domain.toLowerCase());
    } else if (p.id) {
      remove.push(p.id);
    }
  }
  for (const p of existing) {
    if (
      p.type === "domain" &&
      p.domain &&
      !targetDomains.has(p.domain.toLowerCase())
    ) {
      needsAttention.push(
        `non-company domain grant ${describePermission(p)} — not changed`
      );
    }
  }

  return {
    add: target.filter(
      (p) => !correctDomains.has(p.domain) && !blockedDomains.has(p.domain)
    ),
    remove,
    needsAttention,
  };
}

/**
 * Share a file with the company domain(s) only. Each domain is tried on its
 * own; if any fail, one error naming every failed domain is thrown. Callers
 * log and continue, leaving the file owner-only for those domains.
 */
export async function shareFileWithCompanyDomains(
  accessToken: string,
  refreshToken: string | null,
  fileId: string,
  domains: readonly string[] = env.COMPANY_EMAIL_DOMAINS,
  createPermission: PermissionCreator = driveCreatePermission(
    accessToken,
    refreshToken
  )
): Promise<void> {
  const failures: string[] = [];
  for (const permission of buildCompanyDomainPermissions(domains)) {
    try {
      await createPermission(fileId, permission);
    } catch (err) {
      failures.push(
        `${permission.domain}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Domain sharing failed for ${failures.length} domain(s): ${failures.join("; ")}`
    );
  }
}

export type PermissionCreator = (
  fileId: string,
  permission: DomainPermission
) => Promise<void>;

function driveCreatePermission(
  accessToken: string,
  refreshToken: string | null
): PermissionCreator {
  return async (fileId, permission) => {
    const auth = createAuthClient(accessToken, refreshToken);
    const driveClient = google.drive({ version: "v3", auth });
    await driveClient.permissions.create({
      fileId,
      requestBody: permission,
      supportsAllDrives: true,
    });
  };
}

type Warn = (message: string, detail: unknown) => void;

// the desktop app DEP-3: never fall back to link-open sharing. On failure the file stays
// owner-only (company viewers still stream via the owner's token) and the
// upload continues.
export async function shareWithCompanyOrWarn(
  accessToken: string,
  refreshToken: string | null,
  fileId: string,
  share: (
    accessToken: string,
    refreshToken: string | null,
    fileId: string
  ) => Promise<void> = shareFileWithCompanyDomains,
  warn: Warn = console.warn
): Promise<void> {
  try {
    await share(accessToken, refreshToken, fileId);
  } catch (err) {
    warn(
      `Drive domain sharing failed for file ${fileId}; it stays owner-only:`,
      err instanceof Error ? err.message : err
    );
  }
}

/**
 * List all of a file's permissions, following nextPageToken (used by the
 * permission migration script).
 */
export async function listFilePermissions(
  accessToken: string,
  refreshToken: string | null,
  fileId: string
): Promise<ExistingPermission[]> {
  const auth = createAuthClient(accessToken, refreshToken);
  const driveClient = google.drive({ version: "v3", auth });

  const permissions: ExistingPermission[] = [];
  let pageToken: string | undefined;
  do {
    const response = await driveClient.permissions.list({
      fileId,
      supportsAllDrives: true,
      pageSize: 100,
      pageToken,
      fields:
        "nextPageToken, permissions(id, type, role, domain, allowFileDiscovery, permissionDetails)",
    });
    permissions.push(...(response.data.permissions ?? []));
    pageToken = response.data.nextPageToken ?? undefined;
  } while (pageToken);
  return permissions;
}

export interface PermissionClient {
  remove(fileId: string, permissionId: string): Promise<void>;
  create(fileId: string, permission: DomainPermission): Promise<void>;
}

function drivePermissionClient(
  accessToken: string,
  refreshToken: string | null
): PermissionClient {
  const auth = createAuthClient(accessToken, refreshToken);
  const driveClient = google.drive({ version: "v3", auth });
  return {
    async remove(fileId, permissionId) {
      await driveClient.permissions.delete({
        fileId,
        permissionId,
        supportsAllDrives: true,
      });
    },
    async create(fileId, permission) {
      await driveClient.permissions.create({
        fileId,
        requestBody: permission,
        supportsAllDrives: true,
      });
    },
  };
}

/**
 * Apply a permission plan: delete the link-open and incorrect domain grants,
 * then create the correct domain grants. Each step is attempted on its own;
 * the returned list names every change that did not apply (empty = all done).
 * If a create fails the file is left owner-only for that domain (the safe
 * side); app playback is unaffected because the stream route reads with the
 * owner's token.
 */
export async function applyPermissionPlan(
  accessToken: string,
  refreshToken: string | null,
  fileId: string,
  plan: PermissionPlan,
  client: PermissionClient = drivePermissionClient(accessToken, refreshToken)
): Promise<string[]> {
  const failures: string[] = [];
  const message = (err: unknown) =>
    err instanceof Error ? err.message : String(err);

  // A wrong grant for the same domain is deleted before its replacement is
  // created: Drive keeps one domain permission per domain, so creating first
  // could just update or conflict with the old one
  for (const permissionId of plan.remove) {
    try {
      await client.remove(fileId, permissionId);
    } catch (err) {
      failures.push(`delete ${permissionId}: ${message(err)}`);
    }
  }
  for (const permission of plan.add) {
    try {
      await client.create(fileId, permission);
    } catch (err) {
      failures.push(`add domain ${permission.domain}: ${message(err)}`);
    }
  }
  return failures;
}

/**
 * Delete a file from Google Drive.
 */
export async function deleteFromDrive(
  accessToken: string,
  refreshToken: string | null,
  fileId: string
): Promise<void> {
  const auth = createAuthClient(accessToken, refreshToken);
  const driveClient = google.drive({ version: "v3", auth });

  await driveClient.files.delete({ fileId });
}

type RefreshedTokens = {
  accessToken: string;
  refreshToken: string | null;
  updated: boolean;
};

/**
 * Refresh tokens if there is a refresh token; a refresh failure throws (the
 * permission migration needs to tell a revoked token apart).
 */
export async function refreshTokensOrThrow(
  accessToken: string,
  refreshToken: string | null,
  signal?: AbortSignal
): Promise<RefreshedTokens> {
  if (!refreshToken) {
    return { accessToken, refreshToken, updated: false };
  }

  const auth = createAuthClient(accessToken, refreshToken, signal);
  const { credentials } = await auth.refreshAccessToken();
  if (credentials.access_token && credentials.access_token !== accessToken) {
    return {
      accessToken: credentials.access_token,
      refreshToken: credentials.refresh_token || refreshToken,
      updated: true,
    };
  }

  return { accessToken, refreshToken, updated: false };
}

/**
 * Refresh tokens if needed and return updated credentials.
 */
export async function refreshTokensIfNeeded(
  accessToken: string,
  refreshToken: string | null
): Promise<RefreshedTokens> {
  try {
    return await refreshTokensOrThrow(accessToken, refreshToken);
  } catch {
    // Token refresh failed — return original tokens
    return { accessToken, refreshToken, updated: false };
  }
}
