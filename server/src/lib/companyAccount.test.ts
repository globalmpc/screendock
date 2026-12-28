import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COMPANY_ACCOUNT_REQUIRED,
  CompanyAccountError,
  isCompanyEmail,
  isSignInOpen,
  isCompanyGoogleProfile,
  parseCompanyDomains,
} from "./companyAccount.js";

const domains = ["example.com"];

test("parseCompanyDomains: trims, lowercases, drops empties and duplicates", () => {
  assert.deepEqual(parseCompanyDomains(" Example.Com , ,example.com,b.io "), [
    "example.com",
    "b.io",
  ]);
});

test("parseCompanyDomains: unset or blank gives an empty list", () => {
  assert.deepEqual(parseCompanyDomains(undefined), []);
  assert.deepEqual(parseCompanyDomains(""), []);
  assert.deepEqual(parseCompanyDomains(" , "), []);
});

test("isCompanyEmail: listed domain, any case", () => {
  assert.equal(isCompanyEmail("a@example.com", domains), true);
  assert.equal(isCompanyEmail("A@EXAMPLE.Com", domains), true);
});

test("isCompanyEmail: personal and look-alike domains are rejected", () => {
  for (const email of [
    "a@gmail.com",
    "a@evil-example.com",
    "a@example.com.evil.com",
    "a@sub.example.com",
    "example.com",
    "a@",
    "",
  ]) {
    assert.equal(isCompanyEmail(email, domains), false, email);
  }
});

test("isCompanyEmail: more than one @ is never a company email", () => {
  assert.equal(isCompanyEmail("a@example.com@gmail.com", domains), false);
  assert.equal(isCompanyEmail("a@gmail.com@example.com", domains), false);
});

test("isCompanyEmail: a missing email is rejected", () => {
  assert.equal(isCompanyEmail(null, domains), false);
  assert.equal(isCompanyEmail(undefined, domains), false);
});

test("no domains listed: sign-in is open to any well-formed email", () => {
  assert.equal(isSignInOpen([]), true);
  assert.equal(isSignInOpen(domains), false);
  assert.equal(isCompanyEmail("a@example.com", []), true);
  assert.equal(isCompanyEmail("someone@gmail.com", []), true);
  for (const bad of [null, undefined, "", "no-at-sign", "@gmail.com", "a@", "a@b@c.com"]) {
    assert.equal(isCompanyEmail(bad, []), false, String(bad));
  }
});

test("no domains listed: a personal Google account is accepted, but only with a verified email", () => {
  assert.equal(
    isCompanyGoogleProfile({ email: "a@gmail.com", verifiedEmail: true }, []),
    true
  );
  assert.equal(
    isCompanyGoogleProfile({ email: "a@work.io", verifiedEmail: true, hd: "work.io" }, []),
    true
  );
  assert.equal(
    isCompanyGoogleProfile({ email: "a@gmail.com", verifiedEmail: false }, []),
    false
  );
  assert.equal(isCompanyGoogleProfile({ email: "a@gmail.com" }, []), false);
  assert.equal(isCompanyGoogleProfile({ email: null, verifiedEmail: true }, []), false);
});

test("isCompanyGoogleProfile: verified Workspace account is accepted", () => {
  assert.equal(
    isCompanyGoogleProfile(
      { email: "a@example.com", verifiedEmail: true, hd: "example.com" },
      domains
    ),
    true
  );
});

test("isCompanyGoogleProfile: domain and hd match case-insensitively", () => {
  assert.equal(
    isCompanyGoogleProfile(
      { email: "A@EXAMPLE.Com", verifiedEmail: true, hd: "EXAMPLE.COM" },
      domains
    ),
    true
  );
});

test("isCompanyGoogleProfile: with domains listed, personal Gmail is rejected", () => {
  assert.equal(
    isCompanyGoogleProfile({ email: "a@gmail.com", verifiedEmail: true }, domains),
    false
  );
});

test("isCompanyGoogleProfile: company email without a matching hd is rejected", () => {
  for (const hd of [undefined, null, "", "gmail.com", "evil-example.com"]) {
    assert.equal(
      isCompanyGoogleProfile(
        { email: "a@example.com", verifiedEmail: true, hd },
        domains
      ),
      false,
      String(hd)
    );
  }
});

test("isCompanyGoogleProfile: unverified email is rejected", () => {
  for (const verifiedEmail of [false, undefined, null]) {
    assert.equal(
      isCompanyGoogleProfile(
        { email: "a@example.com", verifiedEmail, hd: "example.com" },
        domains
      ),
      false
    );
  }
});

test("isCompanyGoogleProfile: look-alike email domain is rejected even with a listed hd", () => {
  for (const email of [
    "a@evil-example.com",
    "a@example.com.evil.com",
    "a@sub.example.com",
  ]) {
    assert.equal(
      isCompanyGoogleProfile({ email, verifiedEmail: true, hd: "example.com" }, domains),
      false,
      email
    );
  }
});

test("CompanyAccountError carries the code and a readable message", () => {
  const err = new CompanyAccountError();
  assert.equal(err.code, COMPANY_ACCOUNT_REQUIRED);
  assert.equal(err instanceof Error, true);
  assert.match(err.message, /company/i);
});
