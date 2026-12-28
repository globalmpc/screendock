"use client";

import { create } from "zustand";
import { videosApi } from "./api";
import { getToken } from "./auth";
import { uploadVideo } from "./upload";
import { uploadToDrive, checkDriveStatus } from "./driveUpload";
import { generateThumbnail } from "./thumbnail";

export type UploadStatus = "uploading" | "done" | "error";

export interface ActiveUpload {
  videoId: string;
  progress: number;
  status: UploadStatus;
  errorMessage: string | null;
}

interface StartUploadOptions {
  blob: Blob;
  videoId: string;
  durationSeconds: number;
  postUploadUpdate?: { title: string; description: string };
}

interface UploadStore {
  activeUpload: ActiveUpload | null;
  startRecordingUpload: (options: StartUploadOptions) => void;
  clearUpload: () => void;
}

async function resolveUseDrive(): Promise<boolean> {
  const storagePreference =
    localStorage.getItem("screendock_storage_preference") || "drive";
  const status = await checkDriveStatus();

  // A Drive-only server: Drive is the one place a recording can go, whatever
  // an old saved preference says
  if (!status.s3Configured) {
    if (!status.googleConfigured) {
      throw new Error(
        "No storage is set up on this server. Ask your admin to add Google Drive or S3.",
      );
    }
    if (!status.connected) {
      throw new Error(
        "Connect Google Drive in Settings → Storage to save recordings.",
      );
    }
    return true;
  }

  return storagePreference === "drive" && status.connected;
}

async function uploadThumbnail(blob: Blob, videoId: string): Promise<void> {
  try {
    const thumbnailBlob = await generateThumbnail(blob);
    if (!thumbnailBlob) return;
    const formData = new FormData();
    formData.append("file", thumbnailBlob, "thumb.jpg");
    const token = getToken();
    await fetch(
      `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"}/api/videos/${videoId}/thumbnail`,
      {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      },
    );
  } catch {
    return;
  }
}

export const useUploadStore = create<UploadStore>((set, get) => ({
  activeUpload: null,

  startRecordingUpload: ({ blob, videoId, durationSeconds, postUploadUpdate }) => {
    set({
      activeUpload: {
        videoId,
        progress: 0,
        status: "uploading",
        errorMessage: null,
      },
    });

    const updateProgress = (percent: number) => {
      const current = get().activeUpload;
      if (current?.videoId !== videoId) return;
      set({ activeUpload: { ...current, progress: percent } });
    };

    (async () => {
      try {
        const useDrive = await resolveUseDrive();

        if (useDrive) {
          await uploadToDrive(blob, videoId, updateProgress, durationSeconds);
        } else {
          await uploadVideo(blob, videoId, updateProgress, durationSeconds);
        }

        if (postUploadUpdate) {
          try {
            await videosApi.update(videoId, postUploadUpdate);
          } catch {
            // Non-critical
          }
        }

        await uploadThumbnail(blob, videoId);

        const current = get().activeUpload;
        if (current?.videoId === videoId) {
          set({ activeUpload: { ...current, progress: 100, status: "done" } });
        }
      } catch (error) {
        const current = get().activeUpload;
        if (current?.videoId === videoId) {
          set({
            activeUpload: {
              ...current,
              status: "error",
              errorMessage:
                error instanceof Error ? error.message : "Upload failed",
            },
          });
        }
      }
    })();
  },

  clearUpload: () => set({ activeUpload: null }),
}));
