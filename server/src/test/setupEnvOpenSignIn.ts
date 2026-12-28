// Import this FIRST (in place of setupEnv) in a test of a server that does
// not limit sign-in by email domain: the same test environment, with
// COMPANY_EMAIL_DOMAINS left empty
import "./setupEnv.js";

delete process.env.COMPANY_EMAIL_DOMAINS;
