"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  useRecordingStore,
  requestRecordingNotifications,
} from "@/lib/recordingStore";
import {
  requestScreenCapture,
  requestCameraVideo,
  requestMicCapture,
} from "@/lib/recorder";
import { SourceSelector } from "./SourceSelector";
import { CountdownOverlay } from "./CountdownOverlay";

type SetupState = "IDLE" | "REQUESTING_PERMISSION" | "COUNTDOWN";

export function ScreenRecorder({ folderId }: { folderId?: string }) {
  const [setupState, setSetupState] = useState<SetupState>("IDLE");
  const screenStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  const recordingStatus = useRecordingStore((store) => store.status);
  const beginSession = useRecordingStore((store) => store.beginSession);

  useEffect(() => {
    return () => {
      screenStreamRef.current?.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const handleSourceSelect = async (
    _source: "screen",
    enableCamera: boolean,
    enableMic: boolean,
  ) => {
    setSetupState("REQUESTING_PERMISSION");
    // Ask for notification permission on this click gesture, so a native
    // "Stop sharing" from another tab can surface a clickable "ready" prompt.
    requestRecordingNotifications();

    try {
      const screenStream = await requestScreenCapture({
        audio: true,
        video: true,
      });
      screenStreamRef.current = screenStream;

      // Camera and mic are captured independently and merged, so each toggle
      // is honored on its own — camera off no longer forces the mic on, and
      // mic off actually drops the microphone
      const extraStream = new MediaStream();

      if (enableCamera) {
        try {
          const cameraStream = await requestCameraVideo();
          cameraStream.getVideoTracks().forEach((track) => extraStream.addTrack(track));
        } catch {
          // Camera unavailable — continue without the webcam bubble
        }
      }

      if (enableMic) {
        try {
          const micStream = await requestMicCapture();
          micStream.getAudioTracks().forEach((track) => extraStream.addTrack(track));
        } catch {
          // Microphone unavailable — continue without mic audio
        }
      }

      cameraStreamRef.current =
        extraStream.getTracks().length > 0 ? extraStream : null;

      setSetupState("COUNTDOWN");
    } catch (error) {
      const isPermissionError =
        error instanceof DOMException && error.name === "NotAllowedError";
      const userCancelledPicker =
        isPermissionError && error.message.toLowerCase().includes("dismiss");

      if (!userCancelledPicker) {
        toast.error(
          isPermissionError
            ? "Screen sharing is blocked. Please allow it in your browser settings."
            : "Failed to start recording. Please check permissions.",
        );
      }
      setSetupState("IDLE");
    }
  };

  const handleCountdownComplete = () => {
    const screenStream = screenStreamRef.current;
    const screenVideoTrack = screenStream?.getVideoTracks()[0];

    if (!screenStream || screenVideoTrack?.readyState !== "live") {
      toast.error("Screen stream lost. Please try again.");
      setSetupState("IDLE");
      return;
    }

    beginSession({
      screenStream,
      cameraStream: cameraStreamRef.current,
      folderId,
    });
    screenStreamRef.current = null;
    cameraStreamRef.current = null;
    setSetupState("IDLE");
  };

  if (recordingStatus !== "idle") {
    return (
      <div className="flex items-center justify-center min-h-[400px] rounded-2xl border border-gray-100 bg-white shadow-soft animate-fade-in">
        <div className="text-center py-12">
          <div className="relative mx-auto mb-5">
            <div
              className={`h-5 w-5 rounded-full mx-auto ${recordingStatus === "recording" ? "bg-red-500 animate-pulse" : "bg-amber-500"}`}
            />
            {recordingStatus === "recording" && (
              <div className="absolute inset-0 h-5 w-5 rounded-full bg-red-500/30 animate-ping mx-auto" />
            )}
          </div>
          <p className="text-lg font-semibold">
            {recordingStatus === "recording"
              ? "Recording in progress..."
              : "Recording paused"}
          </p>
          <p className="text-sm text-muted-foreground mt-1.5">
            Your screen is being captured — you can navigate to any page while
            recording
          </p>
        </div>
      </div>
    );
  }

  if (setupState === "REQUESTING_PERMISSION") {
    return (
      <div className="rounded-2xl border border-gray-100 bg-white shadow-soft animate-fade-in">
        <div className="py-16 px-8">
          <div className="text-center space-y-5">
            <div className="relative mx-auto w-fit">
              <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-violet-200 border-t-violet-600" />
            </div>
            <div>
              <p className="text-lg font-semibold">Select a screen to share</p>
              <p className="text-sm text-muted-foreground mt-1">
                Choose a screen, window, or tab from the browser dialog
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (setupState === "COUNTDOWN") {
    return <CountdownOverlay onComplete={handleCountdownComplete} />;
  }

  return (
    <SourceSelector
      onSelect={handleSourceSelect}
      onCancel={() => setSetupState("IDLE")}
    />
  );
}
