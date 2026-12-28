import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkNonProductionEnv,
  driveFolderName,
  escapeDriveQuery,
  isStaging,
  mustRefuseBoot,
} from "./envGuard.js";

const valid = {
  SERVER_URL: "https://api.staging.record.example.com",
  CLIENT_URL: "https://staging.record.example.com",
  GOOGLE_REDIRECT_URI: "https://api.staging.record.example.com/api/auth/google/callback",
  GOOGLE_DRIVE_FOLDER_NAME: "ScreenDock (stag)",
  PRODUCTION_HOSTS: "api.record.example.com, Record.Example.com.",
};

test("staging valid: no errors (stag hosts are not mistaken for prod)", () => {
  assert.deepEqual(checkNonProductionEnv(valid), []);
});

test("prod host leak: each var named, case-insensitive", () => {
  const errors = checkNonProductionEnv({
    ...valid,
    SERVER_URL: "https://Api.Record.Example.com",
    CLIENT_URL: "https://record.example.com",
    GOOGLE_REDIRECT_URI: "https://api.record.example.com/cb",
  });
  assert.equal(errors.length, 3);
  for (const name of ["SERVER_URL", "CLIENT_URL", "GOOGLE_REDIRECT_URI"]) {
    assert.ok(errors.some((e) => e.startsWith(name)), name);
  }
});

test("non-https: names the var", () => {
  const errors = checkNonProductionEnv({ ...valid, CLIENT_URL: "http://staging.record.example.com" });
  assert.deepEqual(errors.map((e) => e.split(" ")[0]), ["CLIENT_URL"]);
});

test("non-https optional Google redirect is checked when set", () => {
  const errors = checkNonProductionEnv({ ...valid, GOOGLE_REDIRECT_URI: "http://x.example.com/cb" });
  assert.ok(errors[0]?.startsWith("GOOGLE_REDIRECT_URI"));
});

test("missing SERVER_URL / CLIENT_URL: names both", () => {
  const { SERVER_URL: _s, CLIENT_URL: _c, ...rest } = valid;
  const errors = checkNonProductionEnv(rest);
  assert.equal(errors.length, 2);
  assert.ok(errors.some((e) => e.startsWith("SERVER_URL")));
  assert.ok(errors.some((e) => e.startsWith("CLIENT_URL")));
});

test("unparseable URL: names the var", () => {
  const errors = checkNonProductionEnv({ ...valid, SERVER_URL: "not a url" });
  assert.ok(errors[0]?.startsWith("SERVER_URL"));
});

test("shared Drive folder: unset or ScreenDock is rejected", () => {
  const { GOOGLE_DRIVE_FOLDER_NAME: _f, ...unset } = valid;
  for (const vars of [
    unset,
    { ...valid, GOOGLE_DRIVE_FOLDER_NAME: "ScreenDock" },
    { ...valid, GOOGLE_DRIVE_FOLDER_NAME: "  screendock " },
  ]) {
    const errors = checkNonProductionEnv(vars);
    assert.equal(errors.length, 1);
    assert.ok(errors[0]?.startsWith("GOOGLE_DRIVE_FOLDER_NAME"));
  }
});

test("driveFolderName: default and custom", () => {
  assert.equal(driveFolderName({}), "ScreenDock");
  assert.equal(driveFolderName({ GOOGLE_DRIVE_FOLDER_NAME: "  " }), "ScreenDock");
  assert.equal(driveFolderName({ GOOGLE_DRIVE_FOLDER_NAME: " ScreenDock (stag) " }), "ScreenDock (stag)");
});

test("escapeDriveQuery: escapes backslash then quote", () => {
  assert.equal(escapeDriveQuery("Bob's"), "Bob\\'s");
  assert.equal(escapeDriveQuery("a\\b"), "a\\\\b");
  assert.equal(escapeDriveQuery("\\'"), "\\\\\\'");
});

test("prod host with trailing dot is still caught", () => {
  const errors = checkNonProductionEnv({ ...valid, CLIENT_URL: "https://record.example.com." });
  assert.ok(errors.some((m) => m.startsWith("CLIENT_URL") && m.includes("production host")));
});

test("missing Google redirect URI: named", () => {
  const { GOOGLE_REDIRECT_URI, ...rest } = valid;
  const errors = checkNonProductionEnv(rest);
  assert.ok(errors.some((m) => m.startsWith("GOOGLE_REDIRECT_URI")));
});

test("isStaging: tolerates case and whitespace, nothing else", () => {
  assert.equal(isStaging("staging"), true);
  assert.equal(isStaging(" Staging "), true);
  assert.equal(isStaging("production"), false);
  assert.equal(isStaging(undefined), false);
});

test("boot: APP_ENV=staging with a missing GOOGLE_TOKEN_KEY refuses (DEP-7)", () => {
  for (const APP_ENV of ["staging", "production", " Staging "]) {
    assert.equal(
      mustRefuseBoot(["_errors", "GOOGLE_TOKEN_KEY"], { APP_ENV, NODE_ENV: "development" }),
      true,
      APP_ENV
    );
  }
});

test("boot: local dev (APP_ENV unset) may fall back to the dev GOOGLE_TOKEN_KEY", () => {
  for (const APP_ENV of [undefined, "", "  "]) {
    assert.equal(
      mustRefuseBoot(["_errors", "GOOGLE_TOKEN_KEY"], { APP_ENV, NODE_ENV: "development" }),
      false,
      String(APP_ENV)
    );
  }
});

test("boot: NODE_ENV=production refuses on any failed key", () => {
  assert.equal(mustRefuseBoot(["GOOGLE_TOKEN_KEY"], { NODE_ENV: "production" }), true);
  assert.equal(mustRefuseBoot(["JWT_SECRET"], { NODE_ENV: "production" }), true);
});

test("boot: a missing JWT_SECRET refuses under any APP_ENV (forgeable dev secret)", () => {
  for (const APP_ENV of ["staging", "production", "development"]) {
    assert.equal(mustRefuseBoot(["JWT_SECRET"], { APP_ENV, NODE_ENV: "development" }), true, APP_ENV);
  }
  assert.equal(mustRefuseBoot(["JWT_SECRET"], { NODE_ENV: "development" }), false);
  assert.equal(mustRefuseBoot(["JWT_SECRET"], { APP_ENV: "  ", NODE_ENV: "development" }), false);
});

test("boot: other dev fallbacks unchanged", () => {
  assert.equal(mustRefuseBoot(["DATABASE_URL"], { APP_ENV: "staging", NODE_ENV: "development" }), false);
  assert.equal(mustRefuseBoot(["DATABASE_URL"], { NODE_ENV: "development" }), false);
});
