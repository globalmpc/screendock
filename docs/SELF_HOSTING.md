# Self-hosting ScreenDock

This guide takes you from nothing to a running ScreenDock on your own server. The quickest path is Docker Compose,
which runs everything (database, Redis, API and web app) on one machine.

1. [What you need](#1-what-you-need)
2. [Choose how people sign in and where videos are stored](#2-choose-sign-in-and-storage)
3. [Try it locally with Docker Compose](#3-try-it-locally-with-docker-compose)
4. [Set up Google sign-in and Drive](#4-set-up-google-sign-in-and-drive)
5. [Set up Amazon S3 storage](#5-set-up-amazon-s3-storage)
6. [AI transcripts and summaries](#6-ai-transcripts-and-summaries)
7. [Go live on a server with HTTPS](#7-go-live-on-a-server-with-https)
8. [Add your team](#8-add-your-team)
9. [Recorders](#9-recorders)
10. [Updates and backups](#10-updates-and-backups)
11. [Troubleshooting](#11-troubleshooting)
12. [Other ways to deploy](#12-other-ways-to-deploy)

## 1. What you need

- A Linux server (or your own computer to try it) with **Docker** and **Docker Compose v2**.
- At least **2 CPU cores and 4 GB RAM**. Converting videos uses FFmpeg and is CPU-heavy; more cores means faster
  processing. See [STREAMING_AND_SCALING.md](STREAMING_AND_SCALING.md) for sizing.
- For real use: two domain names, one for the web app and one for the API, for example `record.example.com` and
  `api.record.example.com`.
- A storage choice (next section).

## 2. Choose sign-in and storage

ScreenDock does not keep videos on its own disk (apart from a playback cache). Pick one of these setups:

| | **Google Workspace** (recommended) | **Amazon S3** |
| --- | --- | --- |
| How people sign in | "Sign in with Google": your company's Google Workspace accounts, or any Google account if you do not limit the domain | Email and password; an admin creates each account (read the warning in [section 8](#8-add-your-team) first) |
| Where videos go | Each person's own Google Drive, in an "ScreenDock" folder | Your S3 bucket (optionally served through CloudFront) |
| Video processing | Converted to a 720p MP4 | Converted to HLS streaming with thumbnails |
| AI transcripts and summaries | Not yet available | Yes, if you add the AI keys |
| What you set up | A Google Cloud OAuth client ([section 4](#4-set-up-google-sign-in-and-drive)) | An S3 bucket and access key ([section 5](#5-set-up-amazon-s3-storage)) |

You can set up both. Each person then picks a storage in **Settings → Storage Preference**; new recordings go to
Google Drive when it is selected and connected, otherwise to S3.

Good to know:

- **Who can sign in is up to you** (`COMPANY_EMAIL_DOMAINS`):
  - **A company:** list your email domain. Only **Google Workspace** accounts on it can sign in; personal Gmail
    accounts are refused, even if they use a company address.
  - **Personal use, or no company domain:** leave it empty. Any Google account (a personal Gmail too) and any
    email can sign in. Everyone who signs in joins the same workspace and sees videos shared with "workspace",
    so do this on your own computer or a private network, not on a public server.
- **New videos are open to anyone with the link**, so a shared link works straight away. Each person can change
  this for their own new videos in **Settings → Sharing** (workspace only, or only me).
- **Creating an account:**
  - With a company domain set, nobody can sign up on their own. Accounts come from company Google sign-in or
    from an admin's invite.
  - With no domain set, the sign-in page also shows **Create an account**: anyone who can reach the server can
    sign up with a name, an email and a password. The server does not check that the email is theirs. If its
    real owner later signs in with Google, they take the account over and the password stops working.
- If you configure only Google Drive, the Storage Preference choice is hidden and every recording goes to Google
  Drive. A person who has not connected Drive yet is asked to connect it before recording.
- If you configure only S3 (no Google keys), the "Continue with Google" button and the Google Drive option are
  hidden. People sign in with email and password, and every recording goes to S3.
- Uploading a profile picture needs S3. Without S3, people who sign in with Google still get their Google picture.
- Storing videos on the server's own disk or on S3-compatible services such as MinIO is not supported yet.

## 3. Try it locally with Docker Compose

From the repository root:

```bash
cp .env.example .env
```

Open `.env` and fill in the required values (each is explained in the file):

```bash
POSTGRES_PASSWORD=$(openssl rand -hex 24)        # letters and digits only
JWT_SECRET=$(openssl rand -base64 48)
GOOGLE_TOKEN_KEY=$(openssl rand -base64 32)
COMPANY_EMAIL_DOMAINS=yourcompany.com            # optional; empty = anyone can sign in (see section 2)
```

Leave the addresses at their `localhost` defaults for now. Then start everything:

```bash
docker compose up -d --build
docker compose logs -f server      # wait for "ScreenDock server running"
```

The server applies database migrations on every start. Create the first admin (once):

```bash
docker compose exec server npm run prisma:seed
```

It prints the admin email (`admin@<your first company domain>`, or `admin@example.com` without a domain, unless
you set `SEED_ADMIN_EMAIL`) and a random
password, shown only once. To choose them yourself:

```bash
docker compose exec -e SEED_ADMIN_EMAIL=you@yourcompany.com -e SEED_ADMIN_PASSWORD='a long password' \
  server npm run prisma:seed
```

Open http://localhost:3000, go to **Sign in**, and log in with the admin email and password.

You can now look around, but recording needs a storage: continue with section 4 or 5.

To stop: `docker compose down`. Your data stays in Docker volumes; `docker compose down -v` deletes it.

## 4. Set up Google sign-in and Drive

A company needs an admin of its Google Workspace for this. For personal use any Google account will do.

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a project, for example "ScreenDock".
2. **APIs & Services → Library**: enable the **Google Drive API**.
3. **APIs & Services → OAuth consent screen**: choose **Internal** (only your Workspace users can use it, and
   Google does not need to review the app). Without Google Workspace only **External** is offered: choose it,
   keep the app in **Testing** and add yourself (and anyone else who should sign in) under **Test users**. Fill in the app name and support email. Add these scopes:
   `openid`, `email`, `profile` and `.../auth/drive.file` (ScreenDock can only see files it created).
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - Authorized redirect URI, using your API address (`SERVER_URL`):
     - `http://localhost:4000/api/auth/google/callback` (sign-in and Drive)
   - When you go live, add the same path on your `https://` API domain.
5. Copy the client ID and secret into `.env`:

   ```bash
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   GOOGLE_REDIRECT_URI=http://localhost:4000/api/auth/google/callback
   ```

6. Restart the API: `docker compose up -d server`.
7. In the web app, **Sign in with Google**, then **Settings → Google Drive → Connect**. Each person connects their
   own Drive once.

Recordings are saved in an "ScreenDock" folder in the person's Drive (change the name with
`GOOGLE_DRIVE_FOLDER_NAME`). Files are shared with your company domain only, and are hidden from Drive search. Without a company domain they
are not shared in Drive at all: they stay private to their owner, and ScreenDock plays them for the viewers you
allow.

## 5. Set up Amazon S3 storage

1. In AWS, create a **private** S3 bucket (keep "Block all public access" on) in your region.
2. Create an IAM user with access only to that bucket (`s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`,
   `s3:ListBucket`) and an access key for it.
3. Add a CORS rule to the bucket so the browser can upload directly. [s3-cors.json](../s3-cors.json) is an example;
   replace the origins with your web app address.
4. Fill in `.env` (all three or none):

   ```bash
   AWS_ACCESS_KEY_ID=...
   AWS_SECRET_ACCESS_KEY=...
   AWS_S3_BUCKET=your-bucket
   AWS_REGION=eu-central-1
   ```

5. Optional, for faster playback worldwide: put **CloudFront** in front of the bucket with a key pair for signed
   URLs, and set `CLOUDFRONT_DOMAIN`, `CLOUDFRONT_KEY_PAIR_ID` and `CLOUDFRONT_PRIVATE_KEY` (all three or none).
   Without CloudFront, playback uses short-lived S3 signed URLs.
6. Restart the API: `docker compose up -d server`.

## 6. AI transcripts and summaries

Both are optional and run in the background after a video is processed:

- `OPENAI_API_KEY`: transcripts, made with OpenAI Whisper. The video's audio is sent to OpenAI.
- `ANTHROPIC_API_KEY`: summaries, chapters and key points, made with Claude. The transcript is sent to Anthropic.

Without a key, that step is skipped and the video is simply ready to watch. Today AI runs only for videos stored in
S3, not for Google Drive videos.

## 7. Go live on a server with HTTPS

1. Point two DNS records at your server: the web domain and the API domain.
2. Put a reverse proxy with HTTPS in front of the two containers. With [Caddy](https://caddyserver.com/) this is the
   whole configuration, and certificates are automatic:

   ```
   record.example.com {
       reverse_proxy localhost:3000
   }
   api.record.example.com {
       reverse_proxy localhost:4000
   }
   ```

   If you use Nginx instead, allow large uploads (`client_max_body_size 5G;`) and WebSockets on the API (see
   [DEPLOY_MANUAL.md](DEPLOY_MANUAL.md)).
3. Update `.env` with your real addresses and keep the containers reachable only through the proxy:

   ```bash
   CLIENT_URL=https://record.example.com
   SERVER_URL=https://api.record.example.com
   NEXT_PUBLIC_API_URL=https://api.record.example.com
   NEXT_PUBLIC_SITE_URL=https://record.example.com
   GOOGLE_REDIRECT_URI=https://api.record.example.com/api/auth/google/callback
   TRUST_PROXY_HOPS=1
   WEB_PORT=127.0.0.1:3000
   API_PORT=127.0.0.1:4000
   ```

   `WEB_PORT` and `API_PORT` with `127.0.0.1:` stop the containers from being reached directly from the internet,
   which matters because `TRUST_PROXY_HOPS=1` trusts the proxy's client-address header.
4. Add the `https://` redirect URIs to your Google OAuth client (section 4) and your web domain to the S3 CORS rule
   (section 5).
5. Rebuild, because the web app's `NEXT_PUBLIC_*` values are built into it:

   ```bash
   docker compose up -d --build
   ```

Checklist before you invite people:

- [ ] Strong, unique `POSTGRES_PASSWORD`, `JWT_SECRET` and `GOOGLE_TOKEN_KEY`, and `.env` kept out of git.
- [ ] Only ports 80 and 443 open to the internet (plus SSH).
- [ ] A strong admin password, set with `SEED_ADMIN_PASSWORD` or the random one the seed printed.
- [ ] `COMPANY_EMAIL_DOMAINS` set to your own domain, unless you really want anyone who can reach the server
      to be able to sign in or sign up.
- [ ] Backups running (section 10).

## 8. Add your team

- **Google Workspace setup**: people just **Sign in with Google**. Their first sign-in creates their account.
- **Email and password setup**: an admin adds each person in **Workspace → Members → Invite**. If
  `COMPANY_EMAIL_DOMAINS` is set, their email must be on one of those domains.

  The app then shows a new random one-time password, once. Send it to the person privately. At their first
  sign-in they must choose their own password (at least 12 characters) before they can do anything else. If they
  sign in with Google instead, the one-time password is deleted.
- **No company domain set**: people can also create their own account from **Create an account** on the
  sign-in page. There is no "forgot password" yet, so they should keep their password safe.
- Anyone who signs in with a password can change it under **Settings → Password**. That signs them out
  everywhere else. **Settings → Sessions** can also sign out every other device.
- If the seed generated the admin password, the admin is asked to replace it at first sign-in.
- Admins see users, storage and activity logs under **Admin**. They cannot watch other people's private videos.
- When someone leaves, disable them. This ends all their sessions:

  ```bash
  docker compose exec server npm run user:disable -- person@yourcompany.com
  ```

## 9. Recorders

The web app records in Chrome and Edge with nothing to install: open **New Recording** and start.

A Chrome extension and a desktop app are planned as later releases and are not part of this repository yet.

## 10. Updates and backups

**Update** to a new version:

```bash
git pull
docker compose up -d --build
```

Database migrations run automatically when the API starts. Read the release notes before updating.

**Back up** these three things:

1. **The database**, daily:

   ```bash
   docker compose exec -T postgres pg_dump -U screendock screendock | gzip > screendock-$(date +%F).sql.gz
   ```

   Restore into an empty database with `gunzip -c file.sql.gz | docker compose exec -T postgres psql -U screendock screendock`.
2. **Your `.env` file**, somewhere safe and private. Without the same `GOOGLE_TOKEN_KEY`, stored Google tokens
   cannot be read and everyone has to reconnect Drive.
3. **The videos**: in S3, turn on bucket versioning or replication. Google Drive videos live in each person's Drive
   and follow your Workspace's own retention.

The `media-cache` volume is only a cache and does not need a backup.

**Staging copy**: to run a second, test copy next to production, give it its own database, secrets, Google OAuth
client and domains, and set `APP_ENV=staging`, `PRODUCTION_HOSTS` (your production hostnames, comma-separated) and
a different `GOOGLE_DRIVE_FOLDER_NAME`. The server then refuses to start if any of its addresses point at
production.

## 11. Troubleshooting

| Problem | What to check |
| --- | --- |
| The `server` container keeps restarting | `docker compose logs server`. At start it names each missing or wrong setting, for example `GOOGLE_TOKEN_KEY must be base64 of exactly 32 bytes`. |
| Google says `redirect_uri_mismatch` | The redirect URI in Google Cloud must match `GOOGLE_REDIRECT_URI` exactly, including `http`/`https` and no trailing slash. |
| "Google sign-in needs a secure (https) address or localhost" | Open the web app over `https://` (or on `localhost`). Browsers only allow the secure sign-in step there. |
| "Company account required" after Google sign-in | `COMPANY_EMAIL_DOMAINS` is set, so the account must be a Google Workspace account on one of those domains. Leave the setting empty to allow any Google account. |
| The browser shows CORS errors | `CLIENT_URL` must be exactly the address in the browser's address bar. |
| The web app calls the wrong API | `NEXT_PUBLIC_API_URL` is built in: change it in `.env`, then `docker compose up -d --build`. |
| Videos stay "Processing" | `docker compose logs server` for FFmpeg or storage errors; check Redis is healthy with `docker compose ps`. |
| Videos show "Failed" | The video never became playable. `docker compose logs server` shows why. After fixing it, `docker compose exec server npm run videos:reprocess-failed` lists them and `... -- --yes` processes them again. |
| The `web` build fails with an error in `next/font` | The build downloads Google Fonts and needs internet access. Run `docker compose build web` again. |
| "Connect Google Drive first" on the Record page | S3 is not set up, so recordings go to Google Drive: the person connects it once in **Settings → Storage**. |

## 12. Other ways to deploy

- [DEPLOY_MANUAL.md](DEPLOY_MANUAL.md): without Docker, on a Linux server with Nginx and PM2.
- [DEPLOY_COOLIFY.md](DEPLOY_COOLIFY.md): on [Coolify](https://coolify.io/).
- [STREAMING_AND_SCALING.md](STREAMING_AND_SCALING.md): how playback works and when to scale.
