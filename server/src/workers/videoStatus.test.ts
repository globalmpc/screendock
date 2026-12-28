import "../test/setupEnv.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { isFinalAttempt } from "./videoStatus.js";

test("isFinalAttempt: only the last of the configured retries", () => {
  assert.equal(isFinalAttempt({ attemptsMade: 0, opts: { attempts: 3 } }), false);
  assert.equal(isFinalAttempt({ attemptsMade: 1, opts: { attempts: 3 } }), false);
  assert.equal(isFinalAttempt({ attemptsMade: 2, opts: { attempts: 3 } }), true);
  assert.equal(isFinalAttempt({ attemptsMade: 0, opts: {} }), true);
});
