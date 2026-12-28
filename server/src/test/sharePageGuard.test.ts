import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// NFR-2 guard: the share page is rendered for link-preview bots too. Its
// metadata and preview images may only come from the anonymous preview
// endpoint, which reveals nothing for WORKSPACE, PRIVATE or PASSWORD videos.
const shareDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../web/app/share/[shareId]"
);

function source(file: string): string {
  return readFileSync(resolve(shareDir, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
}

test("share page metadata comes only from the anonymous preview lookup", () => {
  const code = source("page.tsx");
  assert.match(code, /fetchSharePreview\(/);
  assert.doesNotMatch(code, /next\/headers|cookies\(|getServerSession/);
  assert.doesNotMatch(code, /@\/lib\/api|fetch\(/);
  assert.match(code, /robots:\s*\{\s*index:\s*false/);
  // Real title only on the public branch
  assert.match(code, /if \(preview\?\.isPublic\) \{\s*title = preview\.title;/);
  // Decision A: never the owner's name in <title>, og:*, twitter:* or description
  assert.doesNotMatch(code, /creatorName|ownerName|\.user\b|\bby \$\{/);
});

test("preview lookup: preview endpoint only, no credentials, never cached", () => {
  const code = source("sharePreview.ts");
  const fetches = code.match(/fetch\(/g) ?? [];
  assert.equal(fetches.length, 1);
  assert.match(code, /\/api\/share\/\$\{encodeURIComponent\(shareId\)\}\/preview/);
  assert.match(code, /cache:\s*"no-store"/);
  assert.doesNotMatch(code, /revalidate/);
  assert.doesNotMatch(code, /authorization|cookie|credentials|next\/headers/i);
  // The preview type carries no owner name at all
  assert.doesNotMatch(code, /creatorName|ownerName|\bname\b/);
});

test("preview image: no title drawn, thumbnail and duration only when public", () => {
  const code = source("opengraph-image.tsx");
  assert.doesNotMatch(code, /preview\.title|\.title\}/);
  assert.match(code, /preview\?\.isPublic && preview\.thumbnailUrl/);
  assert.match(code, /preview\?\.isPublic && preview\.durationSeconds/);
  assert.doesNotMatch(code, /creatorName|ownerName/);
  const twitter = source("twitter-image.tsx");
  assert.match(twitter, /renderSharePreviewImage\(params\.shareId\)/);
  assert.doesNotMatch(twitter, /fetch\(/);
});
