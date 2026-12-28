// Who may sign in. With COMPANY_EMAIL_DOMAINS set, only emails on a listed
// domain may sign up, sign in or stay signed in (a company's own server).
// With it empty, sign-in is open: any email, any Google account (a personal
// server, or one that does not limit by domain). Pure so every path shares it.

export const COMPANY_ACCOUNT_REQUIRED = "COMPANY_ACCOUNT_REQUIRED";
export const COMPANY_ACCOUNT_MESSAGE =
  "ScreenDock is only available to company accounts. Please sign in with your company Google account.";

export class CompanyAccountError extends Error {
  readonly code = COMPANY_ACCOUNT_REQUIRED;

  constructor() {
    super(COMPANY_ACCOUNT_MESSAGE);
    this.name = "CompanyAccountError";
  }
}

// Drive-connect (NFR-2): Drive tokens are saved only when the Google account
// is the user's own ScreenDock email
export const DRIVE_ACCOUNT_MISMATCH = "DRIVE_ACCOUNT_MISMATCH";
export const DRIVE_ACCOUNT_MISMATCH_MESSAGE =
  "Connect the Google account you sign in with.";

export class DriveAccountMismatchError extends Error {
  readonly code = DRIVE_ACCOUNT_MISMATCH;

  constructor() {
    super(DRIVE_ACCOUNT_MISMATCH_MESSAGE);
    this.name = "DriveAccountMismatchError";
  }
}

export interface CompanyGoogleProfile {
  email: string | null | undefined;
  verifiedEmail?: boolean | null;
  hd?: string | null;
}

// Comma-separated list → normalized, de-duplicated domains (may be empty)
export function parseCompanyDomains(raw: string | undefined): string[] {
  const domains = (raw ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter((d) => d.length > 0);
  return [...new Set(domains)];
}

function isListedDomain(domain: string, domains: readonly string[]): boolean {
  const normalized = domain.trim().toLowerCase();
  return normalized.length > 0 && domains.includes(normalized);
}

// No domains listed: sign-in is not limited by domain
export function isSignInOpen(domains: readonly string[]): boolean {
  return domains.length === 0;
}

// Exactly one "@" with something on both sides. With domains listed, also an
// exact match on the domain — no subdomain or suffix match
export function isCompanyEmail(
  email: string | null | undefined,
  domains: readonly string[]
): boolean {
  if (!email) return false;
  const at = email.lastIndexOf("@");
  if (at <= 0 || email.indexOf("@") !== at || at === email.length - 1) return false;
  if (isSignInOpen(domains)) return true;
  return isListedDomain(email.slice(at + 1), domains);
}

// Google: the email must always be verified. With domains listed, both its
// domain and the Workspace `hd` claim must be listed too (personal accounts
// can carry a company address)
export function isCompanyGoogleProfile(
  profile: CompanyGoogleProfile,
  domains: readonly string[]
): boolean {
  if (profile.verifiedEmail !== true) return false;
  if (isSignInOpen(domains)) return isCompanyEmail(profile.email, domains);
  if (!profile.hd || !isListedDomain(profile.hd, domains)) return false;
  return isCompanyEmail(profile.email, domains);
}
