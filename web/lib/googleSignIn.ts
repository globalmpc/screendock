import { isSafeReturnTo } from "@/lib/returnTo";

// Google sign-in without the session ever appearing in a URL.
//
// Before leaving for Google this browser makes a random secret (the
// "verifier"), keeps it in sessionStorage and sends only its SHA-256 hash.
// Google sign-in comes back with a short-lived one-time code, which is traded
// for the session by POST together with the verifier. A link carrying someone
// else's code is useless without the secret that never left their browser.

const VERIFIER_KEY = "screendock.signin.verifier";
const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export const SIGN_IN_FAILED_MESSAGE =
  "Sign-in could not be completed. Please try again.";
export const SIGN_IN_NEEDS_HTTPS_MESSAGE =
  "Google sign-in needs a secure (https) address or localhost.";

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The Google sign-in address for this browser; remembers the verifier. */
export async function buildGoogleSignInUrl(
  returnTo?: string | null,
): Promise<string> {
  // crypto.subtle only exists on https and localhost
  if (!window.crypto?.subtle) throw new Error(SIGN_IN_NEEDS_HTTPS_MESSAGE);

  const verifier = base64Url(window.crypto.getRandomValues(new Uint8Array(32)));
  const digest = await window.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  window.sessionStorage.setItem(VERIFIER_KEY, verifier);

  const params = new URLSearchParams({ cc: base64Url(new Uint8Array(digest)) });
  if (isSafeReturnTo(returnTo)) params.set("returnTo", returnTo);
  return `${API_URL}/api/auth/google/login?${params.toString()}`;
}

export interface SignInOptions {
  // False on a server without the Google keys
  google: boolean;
  // True on a server where people may create their own account
  signUp: boolean;
}

/**
 * What this server offers on its sign-in page. When the server can't be
 * asked, Google is assumed (the sign-in itself then reports what is wrong)
 * and sign-up is not offered.
 */
export async function fetchSignInOptions(): Promise<SignInOptions> {
  const unknown: SignInOptions = { google: true, signUp: false };
  try {
    const response = await fetch(`${API_URL}/api/auth/providers`);
    if (!response.ok) return unknown;
    const body = (await response.json()) as {
      data?: { google?: unknown; signUp?: unknown } | null;
    } | null;
    return {
      google: body?.data?.google !== false,
      signUp: body?.data?.signUp === true,
    };
  } catch {
    return unknown;
  }
}

/** Whether this server offers Google sign-in (its Google keys are set). */
export async function isGoogleSignInAvailable(): Promise<boolean> {
  return (await fetchSignInOptions()).google;
}

function signInPageUrl(returnTo: string): string {
  return `/login?returnTo=${encodeURIComponent(returnTo)}`;
}

/**
 * Where a page sends someone to sign in and come back to `returnTo`: straight
 * to Google when this server offers it, otherwise (or without a secure
 * context) the sign-in page.
 */
export async function buildSignInUrl(returnTo: string): Promise<string> {
  if (!(await isGoogleSignInAvailable())) return signInPageUrl(returnTo);
  try {
    return await buildGoogleSignInUrl(returnTo);
  } catch {
    return signInPageUrl(returnTo);
  }
}

/** Trades the one-time code from the sign-in redirect for the session token. */
export async function redeemGoogleSignInCode(code: string): Promise<string> {
  const verifier = window.sessionStorage.getItem(VERIFIER_KEY);
  window.sessionStorage.removeItem(VERIFIER_KEY);
  if (!verifier) throw new Error(SIGN_IN_FAILED_MESSAGE);

  const response = await fetch(`${API_URL}/api/auth/google/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  });
  const body = (await response.json().catch(() => null)) as {
    data?: { token?: string } | null;
    error?: string;
  } | null;
  const token = body?.data?.token;
  if (!response.ok || !token) {
    throw new Error(body?.error || SIGN_IN_FAILED_MESSAGE);
  }
  return token;
}
