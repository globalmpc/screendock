# ScreenDock — Streaming Architecture & Scaling Plan

> Status: living document. Last updated: July 2026.
> Covers: how video streaming works today, capacity limits for 300+ users,
> Google Drive quota risks, and the server-side disk cache plan (designed, not
> yet implemented).

---

## 1. Current Streaming Architecture

ScreenDock supports two storage backends. **Google Drive is the primary**
(default for all recordings); **AWS S3 is optional** (user-selectable in
Settings → Storage).

### 1.1 Google Drive path (primary)

Progressive MP4 streaming over HTTP Range requests:

```
Browser (VideoPlayer)
   │  Range: bytes=50000000-        ← player asks only for the bytes it needs
   ▼
Fastify server  →  GET /api/drive/stream/:fileId
   │  (video owner's Google token — cached in memory for 10 min)
   ▼
Google Drive API  →  206 Partial Content (only the requested bytes)
   │
   ▼
Server pipes the stream back to the browser
```

Pipeline per recording:

1. Recording (WebM) uploads to Drive **streamed** — never buffered in server
   RAM. Video is playable immediately.
2. A background worker (BullMQ + Redis) downloads the WebM, transcodes it with
   FFmpeg to a **compressed H.264 MP4 with `+faststart`** (moov atom at the
   front → instant duration + seekable), uploads the MP4 back to Drive, and
   deletes the original WebM.
3. Playback uses the MP4 through the Range proxy: instant start, instant seek,
   never downloads the whole file.

Why not HLS on Drive: HLS needs hundreds of small segment files per video.
Drive's API rate limits, per-request latency (300–800 ms), and
`downloadQuotaExceeded` behavior make it unusable as a segment origin. A single
faststart MP4 achieves the same seek/streaming UX with one file.

### 1.2 AWS S3 path (optional)

Full HLS adaptive streaming:

- Worker transcodes to 3 renditions (1080p/720p/480p), 4-second `.ts` segments,
  `master.m3u8` playlist.
- Playlists are served through the server (`/api/videos/:id/hls/:file`) which
  injects signed URLs per segment; segments are fetched by the browser
  **directly from S3** (signed URLs, 2h expiry). Playlists are cached in server
  memory for 60 s.
- Player (hls.js) auto-switches quality based on network speed.

### 1.3 Feature comparison

| Feature                        | Drive (MP4 + Range) | S3 (HLS)          |
| ------------------------------ | ------------------- | ----------------- |
| Compression                    | ✓ (CRF 23 H.264)    | ✓ (bitrate ladder)|
| Instant seek / streaming       | ✓                   | ✓                 |
| Correct duration               | ✓                   | ✓                 |
| Quality selection              | ✗ (single, max 1080p) | ✓ auto-adaptive |
| Browser → storage direct       | ✗ (always proxied)  | ✓ (segments)      |
| CDN-able                       | ✗                   | ✓ (CloudFront)    |
| Storage cost                   | Free (user's Drive) | S3 + bandwidth    |

---

## 2. Capacity Analysis — example: a 320-person company

Total users ≠ concurrent viewers. Realistic internal peak: **10–20 concurrent
viewers**.

- Compressed MP4 ≈ 1–3 Mbps per viewer → 20 viewers ≈ 30–60 Mbps through the
  server. A t3.medium bursts to ~5 Gbps. **Bandwidth is not a bottleneck.**
- Node stream piping is cheap; the proxy adds negligible CPU.
- Upload RAM: fixed — uploads stream straight through (~64 KB per upload in
  memory, previously the whole file).
- FFmpeg transcodes queue via BullMQ; videos are playable (as WebM) before
  optimization completes, so queue depth only delays optimization, never
  playback.

**The server does not fall over at 300 users.** The first thing to break is
Google Drive's quota — see below.

---

## 3. Google Drive Quota Risk

All viewer traffic for a video flows through **the video owner's single Google
account** (the proxy uses the owner's token). Google sees one user pulling data
for every viewer. Three limits apply:

1. **Per-file download quota** — a file downloaded too often / too many GB in
   ~24 h returns `403 downloadQuotaExceeded` for everyone, for up to 24 h.
2. **Per-user API rate limit** — every seek is one `files.get` call; ~12k
   calls/min per user triggers `userRateLimitExceeded`.
3. **Daily per-account bandwidth caps.**

### 3.1 When it WILL happen

- **All-hands / CEO announcement**: 250 employees watch one video the same day.
  250 viewers × 50–100 Range requests ≈ 15k–25k API calls on one token + tens
  of GB from one file → 403 within hours, video down ~24 h.
- **Onboarding/training videos** watched repeatedly during hiring waves.
- **Share links** spreading outside the company (public share uses the same
  owner-token proxy).

### 3.2 When it will NOT happen

Normal person-to-person usage — a recording viewed 5–30 times spread over days.
The vast majority of videos never come near any limit.

---

## 4. Mitigation Plan A — Server-Side Disk Cache (designed, not implemented)

First viewer of a video → server caches the MP4 on local disk → all subsequent
viewers stream from disk. Drive is touched **once per video** instead of once
per viewer per seek.

### 4.1 Pros

| Benefit | Detail |
| --- | --- |
| Drive quota ~eliminated | One Drive fetch per video regardless of viewer count |
| Seeks near-instant | Local disk read (~1 ms) vs Drive round-trip (300–800 ms) |
| Server bandwidth halved | Cached views skip the upstream Drive fetch |
| Restart-proof | Cache lives on disk |
| Zero frontend change | Entirely inside the drive module |
| Invalidation is free | Cache key = Drive fileId; the WebM→MP4 optimization produces a **new** fileId, so stale cache is impossible by design |

### 4.2 Cons / Risks and their required countermeasures

| Risk | Severity | Countermeasure (mandatory, not optional) |
| --- | --- | --- |
| Disk fills up (Postgres shares the box in the EC2 plan → disk full = whole server down) | HIGH | Hard size cap (e.g. 10 GB) + LRU eviction; provision 40–50 GB gp3 (~$4/mo) |
| Thundering herd (50 simultaneous first-viewers → 50 parallel Drive downloads) | MEDIUM | Request coalescing: one download per file; concurrent requests fall back to direct proxy until cached |
| Partial cache vs far seeks (file still downloading, viewer seeks to the end) | MEDIUM | Serve that request via direct Drive proxy fallback |
| Wasted I/O on rarely-watched videos | LOW | Cache only on the **second** view (first view always direct) |
| Videos stored unencrypted on EC2 disk | NOTE | Use encrypted EBS volumes (default-on) |
| Added code complexity | REAL | Isolated `modules/drive/cache.service.ts` following the existing layered pattern |

### 4.3 Design summary

- Location: `server/src/modules/drive/cache.service.ts`
- Cache dir: configurable (`DRIVE_CACHE_DIR`), default `/var/cache/screendock`
- Key: Drive fileId → `<cacheDir>/<fileId>.mp4`
- Policy: cache on 2nd view within 7 days; LRU eviction at the size cap
- Read path: fully-cached → serve Range from disk; not cached / partial →
  direct Drive proxy (existing code path unchanged as fallback)
- Coalescing: in-memory map of in-flight downloads

### 4.4 Direct answer: "will the cache hurt the server?"

With the countermeasures above: **no**. Streams keep RAM flat, CPU impact is
negligible. The only genuine failure mode is a full disk, which the hard cap +
LRU eviction exists to prevent. Without a cap and coalescing, the feature would
be harmful — they are part of the design, not enhancements.

---

## 5. Mitigation Plan B — S3/CloudFront for Hot Videos

Already fully built. For company-wide announcements, record with Settings →
Storage → S3 (or copy a hot video to S3). The HLS path serves segments directly
from S3 — no proxy, no Drive quota, CDN-ready with CloudFront.

This is also the **required** path for B2B SaaS customers: paid tenants should
not depend on Drive quota behavior.

---

## 6. Rollout Triggers — When To Do What

| Situation | Action |
| --- | --- |
| Internal launch, ≤ 50 active users | Nothing. Current setup is sufficient |
| Concurrent uploads growing | Done — uploads already stream (no RAM buffering) |
| First all-hands / company-wide video planned | Implement the disk cache (Section 4), **or** record that video to S3 (Section 5) |
| First `downloadQuotaExceeded` (403) observed | Implement the disk cache; affected video recovers in ≤ 24 h regardless |
| EC2 deployment | t3.medium+, PM2 (see DEPLOY_MANUAL.md), 40–50 GB encrypted gp3 |
| B2B SaaS onboarding | S3/CloudFront default for customers; Drive remains for internal |

---

## 7. Related Files

| Area | Files |
| --- | --- |
| Drive proxy + upload | `server/src/modules/drive/` (routes, controller, service) |
| Drive integration | `server/src/services/driveService.ts` |
| Transcode worker (WebM→MP4, HLS) | `server/src/workers/transcodeWorker.ts` |
| FFmpeg settings | `server/src/utils/ffmpeg.ts` (`transcodeToStreamableMp4`, `createHLSStream`) |
| HLS playlist proxy | `server/src/modules/videos/` (service: playlist cache + rewriting) |
| Player (Range/HLS + buffering UI) | `web/components/player/VideoPlayer.tsx` |
| Background upload store | `web/lib/uploadStore.ts` |
