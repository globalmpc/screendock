// Who can watch a new video is the owner's own choice (Settings → Sharing):
// "anyone with the link" unless they picked something narrower
import "./setupEnv.js";
import { buildApp, bearer, signToken, stubActivityLog, stubPrisma, videoRow } from "./harness.js";
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import authRoutes from "../modules/auth/auth.routes.js";
import videoRoutes from "../modules/videos/videos.routes.js";
import { newVideoVisibility } from "../lib/defaultVisibility.js";

const app = await buildApp(authRoutes, videoRoutes);
after(() => app.close());

type Row = Record<string, unknown>;
const USER_ID = "viewer-1";

let ownerSetting: unknown;
let createdVideos: Row[];
let profileUpdates: Row[];

beforeEach(() => {
  stubActivityLog();
  ownerSetting = "ANYONE_WITH_LINK";
  createdVideos = [];
  profileUpdates = [];
  stubPrisma("user", {
    // The same stub answers the sign-in status check and the owner's setting
    findUnique: async () => ({ disabledAt: null, defaultVisibility: ownerSetting }),
    update: async ({ where, data }: { where: { id: string }; data: Row }) => {
      profileUpdates.push({ id: where.id, ...data });
      return {
        id: where.id,
        name: "Viewer",
        email: "viewer@example.com",
        avatar: null,
        role: "MEMBER",
        defaultVisibility: ownerSetting,
        ...data,
      };
    },
  });
  stubPrisma("video", {
    create: async ({ data }: { data: Row }) => {
      createdVideos.push(data);
      return videoRow({ ...data, id: "v-new", status: "UPLOADING" } as never);
    },
  });
});

function record() {
  return app.inject({
    method: "POST",
    url: "/api/videos",
    headers: bearer(signToken(app, { id: USER_ID })),
    payload: { title: "My recording" },
  });
}

function saveProfile(body: unknown) {
  return app.inject({
    method: "PUT",
    url: "/api/auth/profile",
    headers: bearer(signToken(app, { id: USER_ID })),
    payload: body as Row,
  });
}

test("new video: open to anyone with the link when the owner changed nothing", async () => {
  const res = await record();
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(createdVideos.length, 1);
  assert.equal(createdVideos[0]!.visibility, "ANYONE_WITH_LINK");
  assert.equal(createdVideos[0]!.userId, USER_ID);
});

for (const choice of ["WORKSPACE", "PRIVATE"] as const) {
  test(`new video: follows the owner's own choice (${choice})`, async () => {
    ownerSetting = choice;
    const res = await record();
    assert.equal(res.statusCode, 201, res.body);
    assert.equal(createdVideos[0]!.visibility, choice);
  });
}

test("new video: the client cannot pick the visibility in the create request", async () => {
  ownerSetting = "PRIVATE";
  const res = await app.inject({
    method: "POST",
    url: "/api/videos",
    headers: bearer(signToken(app, { id: USER_ID })),
    payload: { title: "My recording", visibility: "ANYONE_WITH_LINK" },
  });
  assert.equal(res.statusCode, 201, res.body);
  assert.equal(createdVideos[0]!.visibility, "PRIVATE");
});

test("new video: a setting that cannot be used falls back to workspace, never wider", () => {
  // PASSWORD needs a password of its own, so it is never a default
  assert.equal(newVideoVisibility("PASSWORD"), "WORKSPACE");
  assert.equal(newVideoVisibility(null), "WORKSPACE");
  assert.equal(newVideoVisibility(undefined), "WORKSPACE");
  assert.equal(newVideoVisibility("ANYONE_WITH_LINK"), "ANYONE_WITH_LINK");
  assert.equal(newVideoVisibility("WORKSPACE"), "WORKSPACE");
  assert.equal(newVideoVisibility("PRIVATE"), "PRIVATE");
});

test("settings: a person saves their own default", async () => {
  const res = await saveProfile({ defaultVisibility: "PRIVATE" });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(profileUpdates, [{ id: USER_ID, defaultVisibility: "PRIVATE" }]);
  assert.equal(res.json().data.defaultVisibility, "PRIVATE");
});

test("settings: saving the name alone leaves the default as it was", async () => {
  const res = await saveProfile({ name: "  New Name " });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(profileUpdates, [{ id: USER_ID, name: "New Name" }]);
});

test("settings: password, unknown values and an empty change are refused", async () => {
  for (const body of [
    { defaultVisibility: "PASSWORD" },
    { defaultVisibility: "PUBLIC" },
    { defaultVisibility: "" },
    { defaultVisibility: null },
    { name: "   " },
    {},
  ]) {
    const res = await saveProfile(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
  assert.equal(profileUpdates.length, 0);
});

test("settings: a person cannot change someone else's default or their own role", async () => {
  const res = await saveProfile({
    defaultVisibility: "WORKSPACE",
    id: "owner-1",
    userId: "owner-1",
    role: "ADMIN",
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(profileUpdates, [{ id: USER_ID, defaultVisibility: "WORKSPACE" }]);
});

test("settings: signed-out requests are refused", async () => {
  const res = await app.inject({
    method: "PUT",
    url: "/api/auth/profile",
    payload: { defaultVisibility: "PRIVATE" },
  });
  assert.equal(res.statusCode, 401);
  assert.equal(profileUpdates.length, 0);
});
