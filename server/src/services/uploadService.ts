import {
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  type CompletedPart,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3Client, BUCKET_NAME } from "../config/aws.js";
import { randomUUID } from "node:crypto";

export async function createMultipartUpload(
  key: string,
  contentType: string = "video/webm"
): Promise<{ uploadId: string; key: string }> {
  const command = new CreateMultipartUploadCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    ContentType: contentType,
  });

  const response = await s3Client.send(command);

  if (!response.UploadId) {
    throw new Error("Failed to create multipart upload: no UploadId returned");
  }

  return {
    uploadId: response.UploadId,
    key,
  };
}

export async function getPresignedUploadUrl(
  key: string,
  uploadId: string,
  partNumber: number,
  expiresIn: number = 3600
): Promise<string> {
  const command = new UploadPartCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    UploadId: uploadId,
    PartNumber: partNumber,
  });

  const signedUrl = await getSignedUrl(s3Client, command, {
    expiresIn,
    unhoistableHeaders: new Set(["x-amz-checksum-crc32"]),
  });
  return signedUrl;
}

export async function uploadPart(
  key: string,
  uploadId: string,
  partNumber: number,
  body: Buffer
): Promise<string> {
  const command = new UploadPartCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    UploadId: uploadId,
    PartNumber: partNumber,
    Body: body,
  });

  const response = await s3Client.send(command);

  if (!response.ETag) {
    throw new Error(`No ETag returned for part ${partNumber}`);
  }

  return response.ETag;
}

export async function completeMultipartUpload(
  key: string,
  uploadId: string,
  parts: CompletedPart[]
): Promise<string> {
  const sortedParts = parts.sort(
    (a, b) => (a.PartNumber ?? 0) - (b.PartNumber ?? 0)
  );

  const command = new CompleteMultipartUploadCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    UploadId: uploadId,
    MultipartUpload: {
      Parts: sortedParts,
    },
  });

  const response = await s3Client.send(command);

  if (!response.Location) {
    return `https://${BUCKET_NAME}.s3.amazonaws.com/${key}`;
  }

  return response.Location;
}

export async function abortMultipartUpload(
  key: string,
  uploadId: string
): Promise<void> {
  const command = new AbortMultipartUploadCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    UploadId: uploadId,
  });

  await s3Client.send(command);
}

export function generateS3Key(
  userId: string,
  videoId: string,
  filename: string
): string {
  const extension = filename.split(".").pop() ?? "webm";
  const uniqueSuffix = randomUUID().substring(0, 8);
  return `videos/${userId}/${videoId}/${uniqueSuffix}.${extension}`;
}

export function generateProcessedKey(
  userId: string,
  videoId: string
): string {
  return `videos/${userId}/${videoId}/processed/master.m3u8`;
}

export function generateSpriteKey(userId: string, videoId: string): string {
  return `videos/${userId}/${videoId}/sprite.jpg`;
}

export function generateThumbnailKey(
  userId: string,
  videoId: string
): string {
  return `videos/${userId}/${videoId}/thumbnail.jpg`;
}

export function generateAudioKey(
  userId: string,
  videoId: string
): string {
  return `videos/${userId}/${videoId}/audio.mp3`;
}

export function generateHLSSegmentKey(
  userId: string,
  videoId: string,
  segmentName: string
): string {
  return `videos/${userId}/${videoId}/processed/${segmentName}`;
}
