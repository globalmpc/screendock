"use client";

import { create } from "zustand";
import { toast } from "sonner";
import { videosApi, ApiError } from "./api";
import { useUploadStore } from "./uploadStore";
import { createMediaRecorder, getSupportedMimeType } from "./recorder";
import { playStartSound, playStopSound } from "./sounds";

export type RecordingStatus = "idle" | "recording" | "paused";

interface BeginSessionOptions {
  screenStream: MediaStream;
  cameraStream: MediaStream | null;
  folderId?: string;
}

interface RecordingStore {
  status: RecordingStatus;
  elapsed: number;
  isMicMuted: boolean;
  isCameraOff: boolean;
  cameraStream: MediaStream | null;
  finishedShareId: string | null;
  beginSession: (options: BeginSessionOptions) => void;
  pauseResume: () => void;
  stopRecording: () => void;
  toggleMic: () => void;
  toggleCamera: () => void;
  clearFinished: () => void;
}

let mediaRecorder: MediaRecorder | null = null;
let screenStream: MediaStream | null = null;
let recordedChunks: Blob[] = [];
let elapsedTimer: ReturnType<typeof setInterval> | null = null;
let sessionMimeType = "video/webm";
let sessionFolderId: string | undefined;
let pendingShareTab: Window | null = null;

const PREPARING_TAB_HTML =
  '<title>ScreenDock</title><body style="font-family:sans-serif;display:grid;place-items:center;height:100vh;margin:0;color:#6b7280">Preparing your video…</body>';

function hasExtensionBridge(): boolean {
  return document.documentElement.dataset.screendockExtension === "1";
}

function openBlankShareTab(): void {
  if (hasExtensionBridge()) return;
  if (pendingShareTab && !pendingShareTab.closed) return;
  try {
    pendingShareTab = window.open("", "_blank");
    pendingShareTab?.document.write(PREPARING_TAB_HTML);
  } catch {
    pendingShareTab = null;
  }
}

// Ask for notification permission up front (needs a user gesture — called from
// the "Start Recording" click). A background tab can't pull focus after a
// native "Stop sharing", but a notification click can, so this is the only
// web-only way to bring the user to the finished share page from another tab.
export function requestRecordingNotifications(): void {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      void Notification.requestPermission();
    }
  } catch {
    // Notifications unsupported — falls back to in-tab navigation.
  }
}

function notifyRecordingReady(shareUrl: string): void {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") {
      return;
    }
    const notification = new Notification("Your recording is ready", {
      body: "Click here to open the share page.",
    });
    notification.onclick = () => {
      window.open(shareUrl, "_blank");
      notification.close();
    };
  } catch {
    // Notification failed — the in-tab share page is still the fallback.
  }
}

function downloadBlob(blob: Blob, title: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${title}.webm`;
  link.click();
  URL.revokeObjectURL(url);
}

export const useRecordingStore = create<RecordingStore>((set, get) => {
  const stopTimer = () => {
    if (elapsedTimer) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  };

  const startTimer = () => {
    stopTimer();
    elapsedTimer = setInterval(() => {
      set({ elapsed: get().elapsed + 1 });
    }, 1000);
  };

  const stopAllTracks = () => {
    screenStream?.getTracks().forEach((track) => track.stop());
    get().cameraStream?.getTracks().forEach((track) => track.stop());
    screenStream = null;
  };

  const saveRecording = async (blob: Blob, durationSeconds: number) => {
    const defaultTitle = `Recording - ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })} at ${new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
    try {
      const response = await videosApi.create({
        title: defaultTitle,
        mimeType: sessionMimeType,
        ...(sessionFolderId ? { folderId: sessionFolderId } : {}),
      });
      const videoId = response.data.id;
      const shareUrl = `${window.location.origin}/share/${response.data.shareId}`;

      useUploadStore.getState().startRecordingUpload({
        blob,
        videoId,
        durationSeconds,
      });

      // The extension opens the share tab when present (tabs.create is never
      // popup-blocked, even when stop came from another tab). Otherwise use
      // the pre-opened tab, then window.open, then same-tab navigation.
      let shareTabOpened = false;
      if (hasExtensionBridge()) {
        window.dispatchEvent(
          new CustomEvent("screendock:share-ready", { detail: shareUrl }),
        );
        pendingShareTab?.close();
        shareTabOpened = true;
      } else if (pendingShareTab && !pendingShareTab.closed) {
        pendingShareTab.location.href = shareUrl;
        shareTabOpened = true;
      } else {
        shareTabOpened = window.open(shareUrl, "_blank") !== null;
      }
      pendingShareTab = null;

      try {
        await navigator.clipboard.writeText(shareUrl);
        toast.success("Video saved — share link copied to clipboard!");
      } catch {
        toast.success("Video saved! You can edit the title now.");
      }

      if (!shareTabOpened) {
        notifyRecordingReady(shareUrl);
        set({ finishedShareId: response.data.shareId });
      }
    } catch (error) {
      pendingShareTab?.close();
      pendingShareTab = null;
      downloadBlob(blob, defaultTitle);
      const sessionExpired = error instanceof ApiError && error.status === 401;
      toast.error(
        sessionExpired
          ? "Your session expired — please log in again. Your recording was downloaded so it isn't lost."
          : "Could not save to server — recording downloaded to your computer instead.",
      );
    }
  };

  const finalizeRecording = () => {
    playStopSound();
    stopTimer();
    const durationSeconds = get().elapsed;
    stopAllTracks();

    const blob = new Blob(recordedChunks, { type: sessionMimeType });
    mediaRecorder = null;
    recordedChunks = [];
    set({ status: "idle", cameraStream: null });

    if (blob.size === 0) {
      pendingShareTab?.close();
      pendingShareTab = null;
      toast.error("Recording was empty. Please try again.");
      return;
    }

    void saveRecording(blob, durationSeconds);
  };

  return {
    status: "idle",
    elapsed: 0,
    isMicMuted: false,
    isCameraOff: false,
    cameraStream: null,
    finishedShareId: null,

    beginSession: ({ screenStream: screen, cameraStream: camera, folderId }) => {
      screenStream = screen;
      sessionFolderId = folderId;
      sessionMimeType = getSupportedMimeType();
      recordedChunks = [];

      const recordingStream = new MediaStream();
      screen.getVideoTracks().forEach((track) => recordingStream.addTrack(track));
      camera?.getAudioTracks().forEach((track) => recordingStream.addTrack(track));
      screen.getAudioTracks().forEach((track) => recordingStream.addTrack(track));

      screen.getVideoTracks()[0]?.addEventListener("ended", () => {
        get().stopRecording();
      });

      const recorder = createMediaRecorder(recordingStream, sessionMimeType);
      mediaRecorder = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          recordedChunks.push(event.data);
        }
      };
      recorder.onstop = finalizeRecording;

      recorder.start(30000);
      playStartSound();

      set({
        status: "recording",
        elapsed: 0,
        isMicMuted: false,
        isCameraOff: false,
            cameraStream: camera,
        finishedShareId: null,
      });
      startTimer();
    },

    pauseResume: () => {
      if (!mediaRecorder) return;
      if (get().status === "recording") {
        mediaRecorder.pause();
        stopTimer();
        set({ status: "paused" });
      } else if (get().status === "paused") {
        mediaRecorder.resume();
        startTimer();
        set({ status: "recording" });
      }
    },

    stopRecording: () => {
      stopTimer();
      if (mediaRecorder && mediaRecorder.state !== "inactive") {
        // Open the share tab NOW while the click gesture is still valid — after
        // the async save work the browser would block the popup. Native "Stop
        // sharing" fires without a gesture, so the tab pre-opened at record
        // start (preparePendingTab) is the one that survives that path.
        openBlankShareTab();
        mediaRecorder.stop();
      }
    },

    toggleMic: () => {
      const muted = !get().isMicMuted;
      [screenStream, get().cameraStream].forEach((stream) => {
        stream?.getAudioTracks().forEach((track) => {
          track.enabled = !muted;
        });
      });
      set({ isMicMuted: muted });
    },

    toggleCamera: () => {
      const off = !get().isCameraOff;
      get().cameraStream?.getVideoTracks().forEach((track) => {
        track.enabled = !off;
      });
      set({ isCameraOff: off });
    },

    clearFinished: () => set({ finishedShareId: null }),
  };
});

// Bridge for the browser extension: announce recording state as DOM events
// and accept remote commands, so controls work from any tab
if (typeof window !== "undefined") {
  useRecordingStore.subscribe((state) => {
    window.dispatchEvent(
      new CustomEvent("screendock:state", {
        detail: {
          status: state.status,
          elapsed: state.elapsed,
          isMicMuted: state.isMicMuted,
        },
      }),
    );
  });

  window.addEventListener("screendock:command", (event) => {
    const command = (event as CustomEvent<string>).detail;
    const store = useRecordingStore.getState();
    if (command === "pause-resume") store.pauseResume();
    if (command === "stop") store.stopRecording();
    if (command === "toggle-mic") store.toggleMic();
  });
}
