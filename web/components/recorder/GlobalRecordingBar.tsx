"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useRecordingStore } from "@/lib/recordingStore";
import { useUploadStore } from "@/lib/uploadStore";
import { RecordingControls } from "./RecordingControls";
import { WebcamBubble } from "./WebcamBubble";

export function GlobalRecordingBar() {
  const router = useRouter();
  
  const {
    status,
    elapsed,
    isMicMuted,
    isCameraOff,
    cameraStream,
    finishedShareId,
    pauseResume,
    stopRecording,
    toggleMic,
    toggleCamera,
    clearFinished,
  } = useRecordingStore();

  useEffect(() => {
    if (!finishedShareId) return;
    const shareId = finishedShareId;
    clearFinished();
    const shareUrl = `${window.location.origin}/share/${shareId}`;
    const openedTab = window.open(shareUrl, "_blank");
    if (!openedTab) {
      router.push(`/share/${shareId}`);
    }
  }, [finishedShareId, clearFinished, router]);

  const activeUpload = useUploadStore((store) => store.activeUpload);
  const shouldBlockUnload =
    status !== "idle" || activeUpload?.status === "uploading";

  useEffect(() => {
    if (!shouldBlockUnload) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [shouldBlockUnload]);

  useEffect(() => {
    if (status !== "recording") return;

    const showClickHighlight = (event: MouseEvent) => {
      const circle = document.createElement("div");
      circle.style.cssText = `position:fixed;left:${event.clientX}px;top:${event.clientY}px;width:44px;height:44px;margin-left:-22px;margin-top:-22px;border:3px solid #8b5cf6;border-radius:9999px;pointer-events:none;z-index:9998;`;
      document.body.appendChild(circle);
      circle
        .animate(
          [
            { transform: "scale(0.35)", opacity: 0.9 },
            { transform: "scale(1.5)", opacity: 0 },
          ],
          { duration: 450, easing: "ease-out" },
        )
        .addEventListener("finish", () => circle.remove());
    };

    document.addEventListener("click", showClickHighlight, true);
    return () => document.removeEventListener("click", showClickHighlight, true);
  }, [status]);

  if (status === "idle") return null;

  const showWebcamBubble =
    cameraStream !== null &&
    cameraStream.getVideoTracks().length > 0 &&
    !isCameraOff;

  return (
    <>
      {showWebcamBubble && <WebcamBubble stream={cameraStream} />}
      <RecordingControls
        elapsed={elapsed}
        isPaused={status === "paused"}
        isMicMuted={isMicMuted}
        isCameraOff={isCameraOff}
        onPauseResume={pauseResume}
        onStop={stopRecording}
        onMicToggle={toggleMic}
        onCameraToggle={toggleCamera}
      />
    </>
  );
}
