import type {
  AwsCredentialIdentity,
  AwsCredentialIdentityProvider,
} from "@smithy/types";

/**
 * Explicit keys when configured; otherwise a provider that always throws so the
 * SDK never falls back to the ambient AWS credential chain.
 */
export function s3Credentials(vars: {
  AWS_ACCESS_KEY_ID?: string;
  AWS_SECRET_ACCESS_KEY?: string;
  AWS_S3_BUCKET?: string;
}): AwsCredentialIdentity | AwsCredentialIdentityProvider {
  if (
    vars.AWS_ACCESS_KEY_ID &&
    vars.AWS_SECRET_ACCESS_KEY &&
    vars.AWS_S3_BUCKET
  ) {
    return {
      accessKeyId: vars.AWS_ACCESS_KEY_ID,
      secretAccessKey: vars.AWS_SECRET_ACCESS_KEY,
    };
  }
  return async () => {
    throw new Error("S3 is not configured in this environment");
  };
}
