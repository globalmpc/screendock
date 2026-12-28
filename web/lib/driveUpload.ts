import { getToken } from "./auth";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

// The server never returns Drive file ids or Drive URLs; playback URLs come
// from the video API (signed)
interface DriveUploadResult {
  videoId: string;
  status: "READY";
}

/**
 * Upload a video blob to Google Drive via the server API.
 * The server handles OAuth tokens, folder creation, and Drive API calls.
 */
export function uploadToDrive(
  file: Blob,
  videoId: string,
  onProgress: (percent: number) => void,
  durationSeconds?: number,
): Promise<DriveUploadResult> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    if (durationSeconds && durationSeconds > 0) {
      formData.append("durationSeconds", String(Math.round(durationSeconds)));
    }
    formData.append("file", file, "recording.webm");

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/api/videos/${videoId}/upload/drive`);
    const token = getToken();
    if (token) {
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const body = JSON.parse(xhr.responseText) as {
            data: DriveUploadResult;
          };
          onProgress(100);
          resolve(body.data);
        } catch {
          reject(new Error("Invalid Drive upload response"));
        }
      } else {
        try {
          const body = JSON.parse(xhr.responseText) as { error?: string };
          reject(
            new Error(
              body.error || `Drive upload failed with status ${xhr.status}`,
            ),
          );
        } catch {
          reject(new Error(`Drive upload failed with status ${xhr.status}`));
        }
      }
    };

    xhr.onerror = () => reject(new Error("Network error during Drive upload"));
    xhr.send(formData);
  });
}

/**
 * Check if the current user has Google Drive connected.
 */
export interface StorageStatus {
  connected: boolean;
  hasDriveFolder: boolean;
  // False on a server that stores recordings on Google Drive only
  s3Configured: boolean;
  // False on a server without the Google keys: no Google Drive there
  googleConfigured: boolean;
}

// When the server can't be asked, S3 is assumed: the upload itself then
// reports what is really wrong
const UNKNOWN_STATUS: StorageStatus = {
  connected: false,
  hasDriveFolder: false,
  s3Configured: true,
  googleConfigured: true,
};

export async function checkDriveStatus(): Promise<StorageStatus> {
  const token = getToken();
  if (!token) {
    return UNKNOWN_STATUS;
  }

  try {
    const response = await fetch(`${API_BASE}/api/auth/google/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      return UNKNOWN_STATUS;
    }

    const data = await response.json();
    return { ...UNKNOWN_STATUS, ...data.data };
  } catch {
    return UNKNOWN_STATUS;
  }
}
