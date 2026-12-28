# ScreenDock

Open-source screen and webcam recorder. Record, upload and share videos with a link. Includes AI transcripts and
summaries, comments and reactions. Self-hosted and privacy-first.

Maintained by [Global MPC](https://globalmpc.tech). MIT licensed.

<p align="center">
  <a href="https://youtu.be/fW5Li6y8RcI">
    <img src="docs/images/showcase-video.jpg" alt="Watch the 1-minute ScreenDock tour on YouTube" width="820">
  </a>
</p>
<p align="center">
  <a href="https://youtu.be/fW5Li6y8RcI"><b>▶ Watch the 1-minute tour on YouTube</b></a>
</p>

## What it does

- **Record** your screen, camera and microphone in the browser (Chrome or Edge), with nothing to install.
- **Upload** to your own storage: Google Drive by default, Amazon S3 + CloudFront optional.
- **Share** a link and choose who can watch: only you, your workspace, anyone with the link, or anyone with a
  password. A new video's link works for anyone straight away; each person can change that for their own new
  videos in Settings.
- **AI** transcripts (OpenAI Whisper) and summaries (Anthropic Claude), both optional; today for videos stored in
  S3 only.
- **Collaborate** with timestamped comments, reactions and viewer analytics.
- **Admin** pages for users, storage and activity logs. Admins manage people, not videos: they cannot watch or
  list anyone else's private videos.

## Project layout

| Folder    | What it is                                       |
| --------- | ------------------------------------------------ |
| `server/` | API: Node.js, Fastify, Prisma, PostgreSQL, Redis |
| `web/`    | Web app: Next.js, Tailwind CSS, shadcn/ui        |
| `docs/`   | Deployment and scaling guides                    |

A Chrome extension and a desktop app are planned as later releases.

Each folder is a standalone npm project.

## Self-host it

The quickest way is Docker Compose: database, Redis, API and web app on one machine.

```bash
cp .env.example .env              # fill in the required values
docker compose up -d --build
docker compose exec server npm run prisma:seed   # first admin, once
```

Then open http://localhost:3000. The full guide, including Google sign-in, storage, HTTPS and backups, is
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

### Set it up with an AI assistant

If you use an AI coding assistant that can run commands on your machine (Claude Code, Codex, Cursor and similar),
give it this repository and say:

> Install ScreenDock for me. Follow AGENTS.md.

It checks Docker, creates your settings file with fresh secrets, starts the app and creates the first admin. A
few steps stay with you, because they need your own accounts: creating the Google sign-in keys (or the S3
bucket), and your domain and HTTPS if you put it on a real server. The assistant tells you when it reaches them.
A chat assistant that cannot run commands can still read [AGENTS.md](AGENTS.md) and walk you through the steps.

## Develop locally

You need Node.js 20+, PostgreSQL 16, Redis 7 and FFmpeg.

```bash
# 1. Database and Redis (macOS example)
brew services start postgresql@16 redis

# 2. API on http://localhost:4000
cd server
cp .env.example .env        # then fill it in, see "Configuration"
npm install
npm run prisma:migrate
npm run prisma:seed         # creates the first admin and prints its password
npm run dev

# 3. Web app on http://localhost:3000
cd ../web
cp .env.example .env.local
npm install
npm run dev
```

## Configuration

With Docker Compose all settings live in one `.env` file (see [.env.example](.env.example)). For local development
they live in `server/.env` and `web/.env.local`; `.env.example` in each folder explains every value. The ones you
must set:

- `DATABASE_URL`, `REDIS_URL`
- `JWT_SECRET` and `GOOGLE_TOKEN_KEY` (`openssl rand -base64 32`). The server refuses to start in production
  without them.
- `COMPANY_EMAIL_DOMAINS` (optional): comma-separated email domains allowed to sign in, e.g. `example.com`.
  Leave it empty for personal use: any Google account or email can then sign in.
- A storage: Google Drive (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and the redirect URI, which also enable
  Google sign-in) and/or Amazon S3 (`AWS_*`).
- `NEXT_PUBLIC_API_URL` in the web app, and optionally `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_APP_NAME`.

Optional: `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` for AI features, `CLOUDFRONT_*` for faster S3 playback, and
`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` / `SEED_WORKSPACE_NAME` for the seed.

Never commit `.env` files.

## Deploy

- [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md): Docker Compose, the recommended way.
- [docs/DEPLOY_MANUAL.md](docs/DEPLOY_MANUAL.md): without Docker, with Nginx and PM2.
- [docs/DEPLOY_COOLIFY.md](docs/DEPLOY_COOLIFY.md): Coolify.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Global MPC
