import { S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl as getCfSignedUrl } from "@aws-sdk/cloudfront-signer";
import { env } from "./env.js";
import { s3Credentials } from "./s3Credentials.js";

export const s3Configured = Boolean(
  env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY && env.AWS_S3_BUCKET
);

export const s3Client = new S3Client({
  region: env.AWS_REGION,
  credentials: s3Credentials(env),
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});

export const BUCKET_NAME = env.AWS_S3_BUCKET ?? "";

export function getCloudfrontSignedUrl(
  resourceKey: string,
  expiresInSeconds: number = 7200
): string {
  const domain = env.CLOUDFRONT_DOMAIN;
  const keyPairId = env.CLOUDFRONT_KEY_PAIR_ID;
  const privateKey = env.CLOUDFRONT_PRIVATE_KEY;

  if (!domain || !keyPairId || !privateKey) {
    const s3Url = `https://${BUCKET_NAME}.s3.${env.AWS_REGION}.amazonaws.com/${resourceKey}`;
    return s3Url;
  }

  const url = `https://${domain}/${resourceKey}`;
  const dateLessThan = new Date(
    Date.now() + expiresInSeconds * 1000
  ).toISOString();

  const signedUrl = getCfSignedUrl({
    url,
    keyPairId,
    privateKey: privateKey.replace(/\\n/g, "\n"),
    dateLessThan,
  });

  return signedUrl;
}

export function getS3ObjectUrl(key: string): string {
  if (env.CLOUDFRONT_DOMAIN) {
    return `https://${env.CLOUDFRONT_DOMAIN}/${key}`;
  }
  return `https://${BUCKET_NAME}.s3.${env.AWS_REGION}.amazonaws.com/${key}`;
}
