/**
 * Generate a thumbnail from a video blob by capturing a frame.
 * Returns a JPEG Blob of the captured frame.
 */
export function generateThumbnail(videoBlob: Blob): Promise<Blob | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";

    const url = URL.createObjectURL(videoBlob);
    video.src = url;

    video.onloadeddata = () => {
      // Seek to 1 second or 10% of duration for a better frame
      const seekTime = Math.min(1, video.duration * 0.1);
      if (isFinite(seekTime)) {
        video.currentTime = seekTime;
      }
    };

    video.onseeked = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 1280;
        canvas.height = video.videoHeight || 720;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(url);
            video.remove();
            resolve(blob);
          },
          "image/jpeg",
          0.85,
        );
      } catch {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };

    video.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };

    // Timeout fallback
    setTimeout(() => {
      URL.revokeObjectURL(url);
      resolve(null);
    }, 10000);
  });
}
