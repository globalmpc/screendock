# Deploying ScreenDock on Coolify

Target: https://coolify.example.com (Coolify v4). The repo deploys as two apps
(server + web) plus two managed databases — all inside one Coolify project.

> Note: Docker is only used BY Coolify on the server. Local development stays
> exactly as it is (native Postgres/Redis, `npm run dev`).

---

## 0. Prerequisites

- The repo pushed to GitHub (private is fine)
- A domain with two DNS A-records pointing at the Coolify server, e.g.
  `app.yourdomain.com` and `api.yourdomain.com`
- Google OAuth credentials and/or AWS S3 keys at hand (see [SELF_HOSTING.md](SELF_HOSTING.md#2-choose-sign-in-and-storage))

## 1. Give Coolify access to the private repo

Coolify → **Sources** (or during app creation) → add GitHub App, or use
**Private Repository (with deploy key)**: Coolify shows an SSH public key —
paste it in GitHub → repo → Settings → Deploy Keys → Add (read-only).

## 2. Create the project + databases

1. **Projects → + Add** → name it `screendock`
2. Inside the project: **+ New → Database → PostgreSQL 16** → deploy
3. **+ New → Database → Redis 7** → deploy
4. Copy both **internal connection URLs** (Coolify shows them; the internal
   hostnames work between resources in the same project)

## 3. Deploy the server (API)

**+ New → Application → your repo**, then:

| Setting | Value |
| --- | --- |
| Branch | `main` |
| Base Directory | `server` |
| Build Pack | **Dockerfile** |
| Port | `4000` |
| Domain | `https://api.yourdomain.com` |

Environment variables:

```
DATABASE_URL=<internal Postgres URL from step 2>
REDIS_URL=<internal Redis URL from step 2>
JWT_SECRET=<long random string>
# Optional: only these Google Workspace / email domains can sign in
# (comma-separated). Leave it out and sign-in is open: any Google account
# can sign in, and anyone can create an account on the sign-up page.
COMPANY_EMAIL_DOMAINS=example.com
SERVER_PORT=4000
NODE_ENV=production
SERVER_URL=https://api.yourdomain.com
CLIENT_URL=https://app.yourdomain.com

# Optional: S3 storage (all three or none)
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
AWS_REGION=ap-northeast-2
AWS_S3_BUCKET=...
CLOUDFRONT_DOMAIN=
CLOUDFRONT_KEY_PAIR_ID=
CLOUDFRONT_PRIVATE_KEY=

# Optional: AI transcripts and summaries
OPENAI_API_KEY=...
ANTHROPIC_API_KEY=...

GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=https://api.yourdomain.com/api/auth/google/callback
```

Deploy. The container runs `prisma migrate deploy` on every start, so the
database schema is always up to date. FFmpeg is baked into the image.

Seed the first admin once (app → Terminal): `npx prisma db seed`

## 4. Deploy the web app

**+ New → Application → same repo**, then:

| Setting | Value |
| --- | --- |
| Branch | `main` |
| Base Directory | `web` |
| Build Pack | **Dockerfile** |
| Port | `3000` |
| Domain | `https://app.yourdomain.com` |

Build argument (NOT a runtime env var — Next.js inlines it at build time):

```
NEXT_PUBLIC_API_URL=https://api.yourdomain.com
```

In Coolify: Environment Variables → add it and mark **Build Variable**.

## 5. Update the external services for the new domain

- **Google Cloud Console** → OAuth client → Authorized redirect URIs → add
  `https://api.yourdomain.com/api/auth/google/callback`
- **S3 bucket CORS** (`s3-cors.json` in the repo) → add
  `https://app.yourdomain.com` to `AllowedOrigins`, then apply:
  `aws s3api put-bucket-cors --bucket <bucket> --cors-configuration file://s3-cors.json`

## 6. Verify

1. `https://api.yourdomain.com/api/health` → `{"success":true,...}`
2. Sign in at `https://app.yourdomain.com` → record → share link works
3. Admin → Logs shows the sign-in entry

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Server container restarts | Logs → usually a missing env var or unreachable DATABASE_URL |
| Web can't reach API | `NEXT_PUBLIC_API_URL` build arg wrong → rebuild (it is baked in) |
| Google login redirect error | Redirect URI mismatch in Google Console |
| Video processing stuck | Redis URL wrong, or FFmpeg errors in server logs |
| Uploads fail | S3 CORS missing the app domain |
