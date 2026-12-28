# Security

ScreenDock is self-hosted: your videos, accounts and keys stay on servers and storage you control.

## What it stores, and where

- **Videos and thumbnails**: in the storage you configure, Google Drive (each user's own Drive) or Amazon S3.
  Playback goes through short-lived signed URLs; storage locations are never sent to the browser.
- **Accounts, comments, transcripts and logs**: in your PostgreSQL database.
- **Google tokens**: encrypted at rest with AES-256-GCM under `GOOGLE_TOKEN_KEY`.
- **Viewer access log**: one row per playback decision, so admins can see who watched what.

## Who can get in

- You choose who can sign in. With `COMPANY_EMAIL_DOMAINS` set, only Google Workspace accounts and emails on
  those domains get in. With it empty, sign-in is open: anyone who can reach the server can sign in with a Google
  account or create an account on the sign-up page, joins the workspace and sees every video shared with
  "workspace". The server logs a warning at start in that case. On a server that is reachable from the internet,
  set your domain or keep the server private.
- The sign-up page only works while sign-in is open. With `COMPANY_EMAIL_DOMAINS` set it is refused, because the
  server sends no email and so cannot prove that someone owns the address they type.
- An account made on the sign-up page has an unproven email. If someone later signs in with Google using that
  email, Google has proven who owns it: that person takes the account over, and the password and every earlier
  session stop working. So signing up with someone else's email does not give access to what they later store.
- Sign-up is limited to 10 tries per IP address per hour, and passwords need at least 12 characters.
- Google sign-in never puts a session in a web address. The browser comes back with a one-time code that lasts two
  minutes and only works in the browser that started the sign-in, so a link sent to someone else signs nobody in.
- Invited members get a random one-time password, shown to the admin once, and must choose their own (at least
  12 characters) at first sign-in. There is no shared or default password. Until they do, the server refuses
  everything except changing the password.
- Wrong passwords are limited: 5 per account and 20 per IP address every 15 minutes for sign-in, 5 per user for
  password changes, and 10 per IP address (100 in total) per video for share-page passwords. Behind a reverse
  proxy, set `TRUST_PROXY_HOPS` so the server sees the real visitor address.
- Each video has its own visibility: private, workspace, anyone with the link, or password.
- A new video is open to **anyone with the link**, so a link works as soon as it is pasted. "Anyone with the
  link" means exactly that: no sign-in is needed. Each person can change this for their own new videos in
  **Settings → Sharing** (workspace only, or only me), and can change any one video in **Share**. It is each
  person's own choice; an admin cannot set it for them. Record nothing confidential before you have chosen.
- Admins get no special access to videos. They follow the same visibility rule as everyone else, so they cannot
  watch, list or change another person's private, password or other-workspace videos. Only the owner can edit a
  video or its share settings. Admins can still delete a video or comment they can see, for moderation.
- Folders can be opened by the workspace, but only the person who made a folder can rename it, delete it or add
  to it. Opening a folder shows only the videos you are allowed to see.
- A video cannot be set to "password" without a password. Playback links are tied to the video's sharing
  setting: change the visibility or the password and links made before stop working.
- The password a viewer types for a shared video travels in a request header, not in the address.
- Disabling a user (`npm run user:disable <email>` in `server/`) revokes all their sessions.
- Changing a password, **Settings → Sessions → Sign out of other devices**, and an admin changing someone's role
  all end that person's other sessions at once, not when the 7-day token expires.
- Admins can only change the roles of members of their own workspace.
- In production the server refuses to start without its own `JWT_SECRET` and `GOOGLE_TOKEN_KEY`. In development
  a missing `JWT_SECRET` is replaced by a random one for that run, never by a value written in the code.

## Uploads and what the server sends back

- Files are judged by their first bytes, not by their name or the type the browser claims. Videos must be WebM or
  MP4; avatars and thumbnails must be PNG, JPEG, GIF or WebP (no SVG). Anything else is refused (415). A file sent
  straight to S3 is checked after the upload and deleted if it is not a real video.
- Avatars can be at most 2 MB and thumbnails 5 MB (413 when larger).
- Every S3 upload step (start, each part, finish) needs the video's owner and the storage key the upload was given.
  The server chooses where a new video is stored; a location sent by the browser is ignored.
- Deleting a video removes its upload and everything made from it (playlists, segments, thumbnails) from S3, and
  only from that video's own folders.
- The API sends only JSON, media and one plain error page. Every response has `X-Content-Type-Options: nosniff`, a
  `Content-Security-Policy` that allows no scripts or framing, and `Referrer-Policy: no-referrer`. Media from Google
  Drive is passed on only with a plain video or image type; anything else goes out as a download.
- Web pages cannot be framed by other sites, and other sites see only the app's origin as the referrer.

## Network

The server talks only to the services you configure: your database and Redis, Google (sign-in and Drive), and,
if you set their keys, Amazon S3/CloudFront, OpenAI (transcription) and Anthropic (summaries). Audio is sent to
OpenAI and transcripts to Anthropic only when those keys are set.

## Your responsibilities when self-hosting

- Keep `.env` files and keys out of git, and use a new `JWT_SECRET` and `GOOGLE_TOKEN_KEY` per environment.
- Serve the web app and API over HTTPS, and keep PostgreSQL and Redis off the public internet.
- Keep dependencies up to date (`npm audit` in `server/` and `web/`).

## Known dependency issues

- The web app is on Next.js 14, which has known holes that are fixed only in newer major versions. The worst are
  in the image optimizer, which ScreenDock does not use and turns off (`/_next/image` answers 404). Moving to a
  current Next.js (and React 19) is planned.
- `zod` 3 has a memory-use issue with very large lists; request bodies are capped at 10 MB, which bounds it.
  Moving to `zod` 4 is planned.
- `bullmq` 5 brings an old `cron-parser`; ScreenDock schedules no cron jobs from user input.

## Reporting a vulnerability

Please do not open a public issue for security problems. Report them privately through GitHub:
**Security → Report a vulnerability** on this repository. Include the steps to reproduce and the version or commit.
We will reply as soon as we can and credit you in the fix unless you prefer otherwise.
