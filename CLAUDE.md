# ScreenDock — open-source async video recording

## Project Overview
Open-source, self-hostable video recording and sharing platform. Record screen + webcam, upload, AI transcription/summaries, share via links, comments/reactions.

Installing ScreenDock for someone? Follow [AGENTS.md](AGENTS.md).

## Tech Stack (STRICT)
- **Backend:** Node.js + Fastify (TypeScript)
- **Frontend:** Next.js 14 App Router (TypeScript)
- **Database:** PostgreSQL
- **Cache/Queue:** Redis + BullMQ (optional: without Redis, uploads still become playable, just unprocessed)
- **ORM:** Prisma
- **Styling:** Tailwind CSS + shadcn/ui
- **Charts:** Recharts (admin analytics)
- **Video Storage:** Google Drive by default (each person's own Drive); AWS S3 optional
- **Video Streaming:** signed, short-lived URLs from the API; CloudFront signed URLs when S3 is used
- **Video Processing:** FFmpeg (fluent-ffmpeg), in background workers
- **Real-time:** Socket.io (`/videos` and `/notifications` namespaces)
- **Auth:** the server's own JWT sessions (email/password + Google OAuth). No NextAuth.
- **Upload:** chunked. To Drive through the API; to S3 with presigned multipart parts
- **AI:** OpenAI Whisper (transcription) + Claude API (summaries), both optional
- **Package Manager:** npm (two standalone projects, no monorepo)

## Project Structure
- `server/` — Fastify backend (port 4000), standalone npm project
- `web/` — Next.js frontend (port 3000), standalone npm project
- `docs/` — self-hosting and deployment guides
- `docker-compose.yml` — the whole stack on one machine (see `docs/SELF_HOSTING.md`)
- Each project also installs and runs on its own, without Docker

## Key Constraints
- Recording: Chrome/Edge only (Firefox limited getDisplayMedia)
- Uploads: ALWAYS chunked, never the full file in one request
- Video processing: ALWAYS background workers (never block API)
- Playback: signed URLs only; never expose S3 keys or Drive file locations
- Sessions and passwords never go in a URL
- S3 and AI are optional: every feature must work, or be hidden, on a Drive-only server
- UI: Clean, modern, professional
- No mobile recording for MVP (desktop browser only)
- All WebSocket events namespaced
- Video player MUST have keyboard shortcuts
- Server tests: `cd server && npm test` (node:test; no database needed)

## Commands (run inside each project folder)
- `cd server && npm install` / `cd web && npm install` — Install dependencies
- `cd server && npm run dev` — Run server (port 4000)
- `cd web && npm run dev` — Run frontend (port 3000)
- `cd server && npm run prisma:migrate` — Run migrations
- `cd server && npm run prisma:seed` — Seed database
- `docker compose up -d --build` — Run everything in Docker instead
- Without Docker, Postgres + Redis run natively (Homebrew): `brew services start postgresql@16 redis`
