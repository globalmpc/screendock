// staging↔main sync review: post-login redirect
import { test } from "node:test";
import assert from "node:assert/strict";

test("web post-login redirect: share paths only, ignored after 10 minutes", async () => {
  // Path in a variable: the web file stays out of the server's tsc program
  const webModule = "../../../web/lib/postLoginRedirect.js";
  const { readRemembered } = (await import(webModule)) as {
    readRemembered: (raw: string | null, now: number) => string | null;
  };
  const now = 1_800_000_000_000;
  const entry = (path: string, ageMs: number) => JSON.stringify({ path, ts: now - ageMs });
  assert.equal(readRemembered(entry("/share/abc-1", 60_000), now), "/share/abc-1");
  assert.equal(readRemembered(entry("/share/abc-1", 10 * 60_000 + 1), now), null);
  assert.equal(readRemembered(entry("/share/abc-1", -60_000), now), null);
  assert.equal(readRemembered(entry("//evil.com", 0), now), null);
  assert.equal(readRemembered(entry("/home", 0), now), null);
  assert.equal(readRemembered("/share/legacy-plain-string", now), null);
  assert.equal(readRemembered(null, now), null);
});
