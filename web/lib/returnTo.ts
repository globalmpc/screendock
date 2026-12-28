// Where the app may send a user after sign-in. Only a share page path is
// accepted, so a crafted ?returnTo= can never bounce someone to another site
// (e.g. "//evil.com", "https://…") or an unexpected in-app path.
const SAFE_RETURN_TO = /^\/share\/[A-Za-z0-9-]{1,64}$/;
const SAFE_SHARE_ID = /^[A-Za-z0-9-]{1,64}$/;

export function isSafeReturnTo(value: string | null | undefined): value is string {
  return typeof value === "string" && SAFE_RETURN_TO.test(value);
}

/** Returns `value` if it is a safe share path, otherwise "/". */
export function resolveReturnTo(value: string | null | undefined): string {
  return isSafeReturnTo(value) ? value : "/";
}

export function isSafeShareId(shareId: string): boolean {
  return SAFE_SHARE_ID.test(shareId);
}
