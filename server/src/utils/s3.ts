import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3Client, BUCKET_NAME, getS3ObjectUrl } from "../config/aws.js";
import { Readable } from "node:stream";
import { createWriteStream, createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";

export async function uploadToS3(
  key: string,
  body: Buffer | Readable | ReadableStream,
  contentType: string
): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    Body: body instanceof ReadableStream ? Readable.fromWeb(body) : body,
    ContentType: contentType,
  });

  await s3Client.send(command);
  return getS3ObjectUrl(key);
}

export async function uploadFileToS3(
  key: string,
  filePath: string,
  contentType: string
): Promise<string> {
  const fileStream = createReadStream(filePath);
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    Body: fileStream,
    ContentType: contentType,
  });

  await s3Client.send(command);
  return getS3ObjectUrl(key);
}

export async function downloadFromS3(
  key: string,
  outputPath: string
): Promise<void> {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });

  const response = await s3Client.send(command);

  if (!response.Body) {
    throw new Error(`No body returned for S3 object: ${key}`);
  }

  const readable = response.Body as Readable;
  const writableStream = createWriteStream(outputPath);
  await pipeline(readable, writableStream);
}

// The first bytes of an object (to check what it really is)
export async function readS3Head(key: string, bytes: number): Promise<Buffer> {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    Range: `bytes=0-${bytes - 1}`,
  });
  const response = await s3Client.send(command);
  const body = await response.Body?.transformToByteArray();
  return Buffer.from(body ?? []);
}

export async function deleteFromS3(key: string): Promise<void> {
  const command = new DeleteObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });

  await s3Client.send(command);
}

/**
 * Delete every object under a prefix (a video's playlists, segments, sprite,
 * audio...). The prefix must end with "/" so it can never match a sibling.
 */
export async function deleteS3Prefix(prefix: string): Promise<number> {
  if (!prefix.endsWith("/")) {
    throw new Error("An S3 prefix to delete must end with a slash");
  }
  let deleted = 0;
  let token: string | undefined;
  do {
    const page = await s3Client.send(
      new ListObjectsV2Command({
        Bucket: BUCKET_NAME,
        Prefix: prefix,
        ContinuationToken: token,
      })
    );
    const keys = (page.Contents ?? [])
      .map((object) => object.Key)
      .filter((key): key is string => Boolean(key));
    if (keys.length > 0) {
      // One page holds at most 1000 keys, the limit of one delete call
      await s3Client.send(
        new DeleteObjectsCommand({
          Bucket: BUCKET_NAME,
          Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
        })
      );
      deleted += keys.length;
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return deleted;
}

export async function getS3ObjectText(key: string): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });

  const response = await s3Client.send(command);
  return (await response.Body?.transformToString()) ?? "";
}

export async function getS3Url(
  key: string,
  expiresIn: number = 3600
): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });

  const signedUrl = await getSignedUrl(s3Client, command, { expiresIn });
  return signedUrl;
}

export async function getS3PutUrl(
  key: string,
  contentType: string,
  expiresIn: number = 3600
): Promise<string> {
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
    ContentType: contentType,
  });

  const signedUrl = await getSignedUrl(s3Client, command, { expiresIn });
  return signedUrl;
}

export async function getObjectMetadata(
  key: string
): Promise<{ contentLength: number; contentType: string }> {
  const command = new HeadObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key,
  });

  const response = await s3Client.send(command);
  return {
    contentLength: response.ContentLength ?? 0,
    contentType: response.ContentType ?? "application/octet-stream",
  };
}
