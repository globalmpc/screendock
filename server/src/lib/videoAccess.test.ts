import { test } from "node:test";
import assert from "node:assert/strict";
import type { Visibility } from "@prisma/client";
import {
  decideVideoAccess,
  type AccessViewer,
  type AccessOptions,
} from "./videoAccess.js";

const owner: AccessViewer = { id: "owner", role: "MEMBER" };
const admin: AccessViewer = { id: "admin", role: "ADMIN" };
const company: AccessViewer = { id: "other", role: "MEMBER" };

function decide(
  visibility: Visibility,
  viewer: AccessViewer | null,
  options?: AccessOptions
): string {
  const d = decideVideoAccess({ userId: "owner", visibility }, viewer, options);
  return d.allowed ? "allow" : d.code;
}

test("the owner is allowed on every visibility, no password needed", () => {
  for (const v of ["PRIVATE", "WORKSPACE", "ANYONE_WITH_LINK", "PASSWORD"] as const) {
    assert.equal(decide(v, owner), "allow", `owner ${v}`);
    assert.equal(decide(v, owner, { passwordVerified: false }), "allow");
  }
});

test("ADMIN gets no override: the same rule as any other company user", () => {
  assert.equal(decide("PRIVATE", admin), "VIDEO_FORBIDDEN");
  assert.equal(decide("PASSWORD", admin), "VIDEO_FORBIDDEN");
  assert.equal(decide("PASSWORD", admin, { passwordVerified: false }), "PASSWORD_REQUIRED");
  assert.equal(decide("PASSWORD", admin, { passwordVerified: true }), "allow");
  assert.equal(decide("WORKSPACE", admin), "VIDEO_FORBIDDEN");
  assert.equal(decide("WORKSPACE", admin, { sameWorkspace: true }), "allow");
  assert.equal(decide("ANYONE_WITH_LINK", admin), "allow");
});

test("PRIVATE: other company users forbidden, anonymous told to sign in", () => {
  assert.equal(decide("PRIVATE", company), "VIDEO_FORBIDDEN");
  assert.equal(decide("PRIVATE", null), "SIGN_IN_REQUIRED");
  // A password never opens a PRIVATE video
  assert.equal(decide("PRIVATE", null, { passwordVerified: true }), "SIGN_IN_REQUIRED");
});

test("WORKSPACE: Company Account in the owner's workspace, never anonymous", () => {
  assert.equal(decide("WORKSPACE", company, { sameWorkspace: true }), "allow");
  // Membership unknown or another workspace: forbidden, never allowed
  assert.equal(decide("WORKSPACE", company), "VIDEO_FORBIDDEN");
  assert.equal(decide("WORKSPACE", company, { sameWorkspace: false }), "VIDEO_FORBIDDEN");
  assert.equal(decide("WORKSPACE", null, { sameWorkspace: true }), "SIGN_IN_REQUIRED");
  // A password or share pass never opens a WORKSPACE video
  assert.equal(decide("WORKSPACE", company, { passwordVerified: true }), "VIDEO_FORBIDDEN");
  assert.equal(decide("WORKSPACE", null), "SIGN_IN_REQUIRED");
  assert.equal(decide("WORKSPACE", undefined as unknown as null), "SIGN_IN_REQUIRED");
});

test("ANYONE_WITH_LINK: anyone", () => {
  assert.equal(decide("ANYONE_WITH_LINK", null), "allow");
  assert.equal(decide("ANYONE_WITH_LINK", company), "allow");
});

test("PASSWORD on the share API: needs the correct password", () => {
  assert.equal(decide("PASSWORD", null, { passwordVerified: false }), "PASSWORD_REQUIRED");
  assert.equal(decide("PASSWORD", company, { passwordVerified: false }), "PASSWORD_REQUIRED");
  assert.equal(decide("PASSWORD", null, { passwordVerified: true }), "allow");
});

test("PASSWORD elsewhere: owner or ADMIN only", () => {
  assert.equal(decide("PASSWORD", company), "VIDEO_FORBIDDEN");
  assert.equal(decide("PASSWORD", null), "SIGN_IN_REQUIRED");
});
