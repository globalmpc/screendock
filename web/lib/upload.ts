import { uploadApi } from "./api";
import { getToken } from "./auth";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
const CHUNK_SIZE = 5 * 1024 * 1024;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;

function uploadPartWithProgress(
  videoId: string,
  params: { key: string; uploadId: string; partNumber: number },
  chunk: Blob,
  onBytesUploaded: (loadedBytes: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const query = new URLSearchParams({
      key: params.key,
      uploadId: params.uploadId,
      partNumber: String(params.partNumber),
    });

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/api/videos/${videoId}/upload/part?${query}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    const token = getToken();
    if (token) {
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onBytesUploaded(event.loaded);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const body = JSON.parse(xhr.responseText) as {
            data?: { ETag?: string };
          };
          if (body.data?.ETag) {
            resolve(body.data.ETag);
          } else {
            reject(new Error("Missing ETag in upload response"));
          }
        } catch {
          reject(new Error("Invalid upload response"));
        }
      } else {
        reject(new Error(`Part upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error during part upload"));
    xhr.send(chunk);
  });
}

export async function uploadVideo(
  file: Blob,
  videoId: string,
  onProgress: (percent: number) => void,
  duration?: number,
): Promise<void> {
  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

  const initiateRes = await uploadApi.initiateUpload(videoId, {
    filename: "recording.webm",
    contentType: file.type || "video/webm",
  });

  const { uploadId, key } = initiateRes.data;

  const completedParts: Array<{ PartNumber: number; ETag: string }> = [];
  let uploadedBytes = 0;

  const reportProgress = (bytesInFlight: number) => {
    const percent = Math.min(
      99,
      Math.round(((uploadedBytes + bytesInFlight) / file.size) * 100),
    );
    onProgress(percent);
  };

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, file.size);
    const chunk = file.slice(start, end);
    const partNumber = chunkIndex + 1;

    let etag: string | null = null;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        etag = await uploadPartWithProgress(
          videoId,
          { key, uploadId, partNumber },
          chunk,
          reportProgress,
        );
        break;
      } catch (error) {
        if (attempt >= MAX_RETRIES - 1) throw error;
        await new Promise((resolve) =>
          setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)),
        );
      }
    }

    if (!etag) {
      throw new Error(
        `Failed to upload part ${partNumber} after ${MAX_RETRIES} retries`,
      );
    }

    completedParts.push({ PartNumber: partNumber, ETag: etag });
    uploadedBytes += chunk.size;
    reportProgress(0);
  }

  await uploadApi.completeUpload(videoId, {
    key,
    uploadId,
    parts: completedParts,
    duration: duration || undefined,
    fileSize: file.size,
  });

  onProgress(100);
}
