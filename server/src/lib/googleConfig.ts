// Google is optional: a server that stores videos on S3 can run without the
// Google keys. People then sign in with email and password, and the web app
// hides its Google buttons.

/** True when both Google OAuth keys are set (Google sign-in and Drive need them). */
export function isGoogleConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}
