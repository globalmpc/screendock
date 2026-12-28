# Instructions for AI coding assistants

You are helping someone with ScreenDock, a self-hosted screen and webcam recorder. This file tells you how to
install it for them, and how to work on its code. The full human guide is
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md); read it when a step here is not enough.

## Installing ScreenDock for someone

### 1. Ask first

Ask these before you run anything. Do not guess the answers.

1. **Is this for a company or for personal use?** A company gives its email domain (for example
   `yourcompany.com`); it becomes `COMPANY_EMAIL_DOMAINS` and only that domain can sign in. For personal use
   leave it empty: any Google account can then sign in, so tell them to keep the server on their own computer
   or a private network.
2. **Try it on this computer, or put it on a real server with a domain?** Start with a local try-out unless they
   already have a server and two domain names (one for the web app, one for the API).
3. **Where should videos be stored?** Google Drive (a company needs its Google Workspace admin; a personal
   Google account works too) or Amazon S3. Sections 2, 4
   and 5 of the guide compare them. The app starts without a storage, but nobody can record until one is set up.

### 2. What you can do yourself

Run these from the repository root.

1. Check the tools: `docker --version` and `docker compose version` (Compose v2). If Docker is missing, tell the
   person how to install it and stop there.
2. Check that ports 3000 and 4000 are free. If one is taken, set `WEB_PORT` or `API_PORT` in `.env` and change
   the matching addresses too (`CLIENT_URL`, `NEXT_PUBLIC_SITE_URL` for the web port; `SERVER_URL`,
   `NEXT_PUBLIC_API_URL`, `GOOGLE_REDIRECT_URI` for the API port).
3. Create the settings file: `cp .env.example .env`. If `.env` already exists, do not overwrite it; ask.
4. Fill in the required values. Generate the three secrets and write them straight into `.env` without showing
   them in the conversation:

   ```bash
   POSTGRES_PASSWORD   # openssl rand -hex 24      (letters and digits only)
   JWT_SECRET          # openssl rand -base64 48
   GOOGLE_TOKEN_KEY    # openssl rand -base64 32   (exactly this length)
   COMPANY_EMAIL_DOMAINS=<the domain from step 1, or empty for personal use>
   ```

5. Start everything and wait for the API:

   ```bash
   docker compose up -d --build
   docker compose logs -f server      # ready at "ScreenDock server running"
   curl -s http://localhost:4000/api/health
   ```

   The first build takes several minutes. Database migrations run on every start.
6. Create the first admin, once:

   ```bash
   docker compose exec server npm run prisma:seed
   ```

   It prints the admin email and a random password **one time only**. Tell the person to save it now. They are
   asked to choose their own password at first sign-in.
7. Tell them to open http://localhost:3000 and sign in.

### 3. What only the person can do

Explain these steps and wait. Do not try to do them yourself, and never type someone's password for them.

- **Google sign-in and Drive:** creating the OAuth client in Google Cloud Console (guide section 4). A company
  needs its Google Workspace admin; a personal account picks "External" and adds itself as a test user. The redirect address to register is `<SERVER_URL>/api/auth/google/callback`.
- **Amazon S3:** creating the bucket, the access key and the CORS rule (guide section 5).
- **A real server:** DNS records and HTTPS (guide section 7).
- **Keys:** ask them to paste `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and any `AWS_*` or AI keys into `.env`
  themselves, not into the conversation. Then run `docker compose up -d server` to apply them.

### 4. Rules while installing

- Never commit `.env`, and never print the secrets in it.
- Never run `docker compose down -v` without asking: `-v` deletes the database and every setting in it.
- Do not stop, remove or change containers, volumes or databases that are not part of this project.
- `POSTGRES_PASSWORD` is fixed the first time the database starts. Changing it in `.env` later does not change
  the database; it only breaks the connection.
- `NEXT_PUBLIC_*` values are built into the web app. After changing one, rebuild:
  `docker compose up -d --build`.
- Google sign-in works only on `https://` addresses and on `localhost`. A plain `http://` address on a network
  IP will not work.
- Behind a reverse proxy set `TRUST_PROXY_HOPS=1` and bind the containers to `127.0.0.1` (guide section 7).
  Leave it at `0` when the API is reached directly.

### 5. If something goes wrong

Run `docker compose ps` and `docker compose logs server`. At start the server names every missing or wrong
setting. The table in section 11 of the guide covers the common problems. If you cannot fix it, show the person
the exact error line (without secrets) instead of trying random changes.

## Working on the code

- `server/` is the API (Fastify, Prisma, PostgreSQL, Redis). `web/` is the web app (Next.js). Each is its own npm
  project. [CLAUDE.md](CLAUDE.md) lists the stack and the rules that must hold.
- Before you say a change is done:

  ```bash
  cd server && npm test && npx tsc --noEmit    # tests need no database
  cd web && npx tsc --noEmit
  ```

- Every bug fix comes with a test that fails without it. Tests use made-up data only (`example.com` emails, fake
  keys).
- Sessions, passwords and keys never go in a URL or a log line.
- S3 and AI are optional. Every feature must work, or be hidden, on a server that has only Google Drive.
- Security problems go through [SECURITY.md](SECURITY.md), not a public issue. See also
  [CONTRIBUTING.md](CONTRIBUTING.md).
