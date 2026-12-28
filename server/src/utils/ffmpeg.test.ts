import { test } from "node:test";
import assert from "node:assert/strict";
import { firstKnownDuration, playlistDurationSeconds } from "./ffmpeg.js";

test("duration: browser WebM 'N/A' is unknown (0), never NaN", () => {
  assert.equal(firstKnownDuration("N/A"), 0);
  assert.equal(firstKnownDuration(undefined, "N/A"), 0);
  assert.equal(firstKnownDuration(NaN, Infinity, -3, 0), 0);
  assert.equal(firstKnownDuration("N/A", "48.2"), 48.2);
  assert.equal(firstKnownDuration(12.5, 99), 12.5);
});

test("duration: summed from an HLS playlist's #EXTINF lines", () => {
  const playlist = [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:4",
    "#EXTINF:4.000000,",
    "720p_000.ts",
    "#EXTINF:4.000000,",
    "720p_001.ts",
    "#EXTINF:1.500000,",
    "720p_002.ts",
    "#EXT-X-ENDLIST",
  ].join("\n");
  assert.equal(playlistDurationSeconds(playlist), 9.5);
  assert.equal(playlistDurationSeconds("#EXTM3U\n"), 0);
});
