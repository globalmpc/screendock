# ScreenDock — Manual Deployment (Nginx + PM2, web on Vercel)

> Most people should use Docker Compose: see [SELF_HOSTING.md](SELF_HOSTING.md), which also explains Google
> sign-in, storage choices, AI keys, backups and updates. This guide is the manual alternative: the API, PostgreSQL
> and Redis on one Linux server (an AWS EC2 instance in the examples) behind Nginx and PM2, and the web app on
> Vercel.

## Architecture Overview

```
┌─────────────────────┐         ┌──────────────────────────────────────┐
│      VERCEL          │         │           EC2 INSTANCE               │
│                      │         │                                      │
│   Next.js Frontend   │ ──────▶│  Nginx (443/80)                      │
│   (port 3000)        │         │    ├── proxy → Fastify API (4000)   │
│                      │         │    │                                 │
│   ENV:               │         │  PostgreSQL (localhost:5432)         │
│   NEXT_PUBLIC_API_URL│         │  Redis      (localhost:6379)         │
│   = https://api.xxx  │         │  PM2 (process manager)              │
│                      │         │  FFmpeg (video processing)           │
└─────────────────────┘         └──────────────────────────────────────┘
```

| Component   | Platform         | URL                         |
|-------------|------------------|-----------------------------|
| Frontend    | Vercel           | `https://yourdomain.com`    |
| Backend API | EC2 + Nginx + PM2| `https://api.yourdomain.com`|
| PostgreSQL  | EC2 (localhost)  | `localhost:5432`            |
| Redis       | EC2 (localhost)  | `localhost:6379`            |

---

## What You Need to Change

After the code fixes applied, **deployment is fully ENV-driven**. No code changes needed — just set the correct environment variables on each platform.

### Frontend (Vercel) — 1 env var

| Variable              | Value                          |
|-----------------------|--------------------------------|
| `NEXT_PUBLIC_API_URL` | `https://api.yourdomain.com`   |

### Backend (EC2) — env vars in `server/.env`

| Variable                   | Production Value                                             |
|----------------------------|--------------------------------------------------------------|
| `DATABASE_URL`             | `postgresql://screendock:YOUR_SECURE_PASSWORD@localhost:5432/screendock` |
| `REDIS_URL`                | `redis://localhost:6379`                                     |
| `SERVER_PORT`              | `4000`                                                       |
| `SERVER_URL`               | `https://api.yourdomain.com`                                 |
| `CLIENT_URL`               | `https://yourdomain.com` (your Vercel domain)                |
| `NODE_ENV`                 | `production`                                                 |
| `TRUST_PROXY_HOPS`         | Reverse proxies in front of the API: `1` behind Coolify/Traefik or a single Nginx (default `1`); `0` if clients connect directly. Too high lets clients spoof their IP (rate limits, logs) |
| `MEDIA_CACHE_DIR`          | Optional: a private persistent volume for the Drive media cache (default `<os tmpdir>/screendock-media-cache`) |
| `MEDIA_CACHE_MAX_MB`       | Optional: cache size limit, at least `64` (default `2048`)   |
| `JWT_SECRET`               | A secure random string (min 32 chars)                        |
| `GOOGLE_TOKEN_KEY`         | `openssl rand -base64 32` — encrypts stored Google tokens; see [Google Token Encryption](#google-token-encryption) |
| `AWS_ACCESS_KEY_ID`        | Your AWS key                                                 |
| `AWS_SECRET_ACCESS_KEY`    | Your AWS secret                                              |
| `AWS_REGION`               | `us-east-1` (or your region)                                 |
| `AWS_S3_BUCKET`            | Your S3 bucket name                                          |
| `CLOUDFRONT_DOMAIN`        | `dxxxxx.cloudfront.net` (if using CloudFront)                |
| `CLOUDFRONT_KEY_PAIR_ID`   | CloudFront key pair ID (if using CloudFront)                 |
| `CLOUDFRONT_PRIVATE_KEY`   | CloudFront private key (if using CloudFront)                 |
| `OPENAI_API_KEY`           | Your OpenAI key (for Whisper transcription)                  |
| `ANTHROPIC_API_KEY`        | Your Anthropic key (for Claude summaries)                    |
| `GOOGLE_CLIENT_ID`         | Google OAuth client ID                                       |
| `GOOGLE_CLIENT_SECRET`     | Google OAuth client secret                                   |
| `GOOGLE_REDIRECT_URI`      | `https://api.yourdomain.com/api/auth/google/callback`        |

---

## Part 1 — EC2 Setup (Backend + Database + Redis)

### 1.1 Launch EC2 Instance

- **AMI:** Ubuntu 22.04 LTS or 24.04 LTS
- **Instance type:** t3.medium minimum (need RAM for FFmpeg video processing)
- **Storage:** 30GB+ EBS (for OS, app code, temp video files during processing)
- **Security Group:** see [Security Group](#security-group) section below

### 1.2 SSH into EC2

```bash
ssh -i your-key.pem ubuntu@YOUR_EC2_PUBLIC_IP
```

### 1.3 Install System Dependencies

```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Node.js 20+ (LTS)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# PostgreSQL 16
sudo apt install -y postgresql postgresql-contrib

# Redis
sudo apt install -y redis-server

# FFmpeg (video processing — REQUIRED)
sudo apt install -y ffmpeg

# Nginx (reverse proxy + SSL termination)
sudo apt install -y nginx

# PM2 (Node.js process manager)
npm install -g pm2

# Build essentials (for native modules like bcrypt)
sudo apt install -y build-essential
```

### 1.4 Configure PostgreSQL

```bash
# Switch to postgres user
sudo -u postgres psql
```

```sql
-- Create production user and database
CREATE USER screendock WITH PASSWORD 'YOUR_SECURE_PASSWORD';
CREATE DATABASE screendock OWNER screendock;

-- Grant privileges
GRANT ALL PRIVILEGES ON DATABASE screendock TO screendock;
\q
```

Verify connection:
```bash
psql -U screendock -d screendock -h localhost
# Enter password when prompted, then type \q to exit
```

### 1.5 Configure Redis

```bash
# Enable and start Redis
sudo systemctl enable redis-server
sudo systemctl start redis-server

# Verify Redis is running
redis-cli ping
# Should respond: PONG
```

### 1.6 Clone Repository & Install Dependencies

```bash
cd /home/ubuntu
git clone YOUR_REPO_URL screendock-app
cd screendock-app

# Install dependencies (each project is standalone)
cd server && npm install && cd ..
cd web && npm install && cd ..
```

### 1.7 Create Server `.env` File

```bash
nano server/.env
```

Paste the following (replace placeholder values):

```env
# Database
DATABASE_URL=postgresql://screendock:YOUR_SECURE_PASSWORD@localhost:5432/screendock
REDIS_URL=redis://localhost:6379

# Server
SERVER_PORT=4000
SERVER_URL=https://api.yourdomain.com
CLIENT_URL=https://yourdomain.com
NODE_ENV=production
# Reverse proxies in front of the API (Coolify/Traefik or one Nginx = 1)
TRUST_PROXY_HOPS=1
JWT_SECRET=GENERATE_A_RANDOM_64_CHAR_STRING
# Encrypts stored Google Drive tokens — generate with `openssl rand -base64 32`
GOOGLE_TOKEN_KEY=GENERATE_WITH_OPENSSL_RAND_BASE64_32

# AWS
AWS_ACCESS_KEY_ID=your-aws-key
AWS_SECRET_ACCESS_KEY=your-aws-secret
AWS_REGION=us-east-1
AWS_S3_BUCKET=your-s3-bucket

# CloudFront (optional — leave empty if not using)
CLOUDFRONT_DOMAIN=
CLOUDFRONT_KEY_PAIR_ID=
CLOUDFRONT_PRIVATE_KEY=

# AI
OPENAI_API_KEY=sk-your-openai-key
ANTHROPIC_API_KEY=sk-ant-your-anthropic-key

# Google OAuth
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
GOOGLE_REDIRECT_URI=https://api.yourdomain.com/api/auth/google/callback
```

Generate a secure JWT secret:
```bash
openssl rand -hex 32
```

### 1.8 Build & Migrate

```bash
cd /home/ubuntu/screendock-app/server

# Generate Prisma client
npx prisma generate

# Run database migrations (creates tables — NO seed data)
npx prisma migrate deploy

# Build TypeScript → JavaScript
npm run build
```

### 1.9 Seed Super Admin User (ONE TIME ONLY)

```bash
# This creates the super admin account — run only once
npx prisma db seed
```

> **WARNING:** The seed file contains test users. For production, you may want to modify `prisma/seed.ts` to only create your admin user before running this command.

### 1.10 Start Server with PM2

```bash
cd /home/ubuntu/screendock-app/server

# Start the server
pm2 start dist/index.js --name screendock-api --env production

# Auto-restart on server reboot
pm2 startup
# Follow the printed command (copy/paste and run it)

# Save PM2 process list
pm2 save

# Verify it's running
pm2 status
pm2 logs screendock-api --lines 20
```

**Useful PM2 commands:**
```bash
pm2 restart screendock-api     # Restart
pm2 stop screendock-api        # Stop
pm2 logs screendock-api        # View logs
pm2 monit                      # Monitor resources
```

### 1.11 Configure Nginx Reverse Proxy

Create the Nginx config:
```bash
sudo nano /etc/nginx/sites-available/screendock-api
```

Paste:
```nginx
server {
    listen 80;
    server_name api.yourdomain.com;

    # Redirect all HTTP to HTTPS (Certbot will add this)
    location / {
        proxy_pass http://localhost:4000;
        proxy_http_version 1.1;

        # WebSocket support (Socket.io)
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";

        # Forward real client info
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # tus resumable uploads — no body size limit
        client_max_body_size 0;

        # Long timeouts for video uploads
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }
}
```

Enable the site:
```bash
# Enable the config
sudo ln -s /etc/nginx/sites-available/screendock-api /etc/nginx/sites-enabled/

# Remove default site (optional)
sudo rm /etc/nginx/sites-enabled/default

# Test config
sudo nginx -t

# Restart Nginx
sudo systemctl restart nginx
```

### 1.12 Set Up SSL with Certbot (HTTPS)

**Prerequisite:** Your domain `api.yourdomain.com` must point to the EC2 public IP (DNS A record).

```bash
# Install Certbot
sudo apt install -y certbot python3-certbot-nginx

# Get SSL certificate (auto-configures Nginx)
sudo certbot --nginx -d api.yourdomain.com

# Verify auto-renewal works
sudo certbot renew --dry-run
```

### 1.13 Verify Backend is Working

```bash
# From EC2 (internal)
curl http://localhost:4000/api/health

# From your machine (external)
curl https://api.yourdomain.com/api/health
```

Expected response:
```json
{
  "success": true,
  "data": {
    "status": "healthy",
    "timestamp": "2026-04-07T...",
    "uptime": 123.45
  }
}
```

---

## Part 2 — Vercel Setup (Frontend)

### 2.1 Push Code to GitHub

Make sure your repo is pushed to GitHub (Vercel needs it).

### 2.2 Import Project in Vercel

1. Go to [vercel.com/new](https://vercel.com/new)
2. Import your GitHub repository
3. Configure the project:

| Setting           | Value                              |
|-------------------|------------------------------------|
| Framework Preset  | Next.js                            |
| Root Directory    | `web`                   |
| Build Command     | `npm run build` (or leave auto)    |
| Output Directory  | `.next` (auto-detected)            |
| Install Command   | `npm install`                      |

### 2.3 Set Environment Variables

In Vercel dashboard → Project → Settings → Environment Variables:

| Variable              | Value                          |
|-----------------------|--------------------------------|
| `NEXT_PUBLIC_API_URL` | `https://api.yourdomain.com`   |

> **Note:** This is the only ENV var needed for the frontend. All API calls use this URL.

### 2.4 Deploy

Click "Deploy". Vercel will build and deploy automatically.

### 2.5 Set Up Custom Domain (Optional)

1. In Vercel → Project → Settings → Domains
2. Add `yourdomain.com`
3. Follow Vercel's DNS instructions

---

## Part 3 — Google OAuth Setup (Production)

### 3.1 Update Google Cloud Console

1. Go to [Google Cloud Console](https://console.cloud.google.com) → APIs & Services → Credentials
2. Edit your OAuth 2.0 Client ID
3. Add **Authorized redirect URIs**:
   - `https://api.yourdomain.com/api/auth/google/callback` (sign-in and Drive)
4. Add **Authorized JavaScript origins**:
   - `https://yourdomain.com`
   - `https://api.yourdomain.com`
5. Save

### 3.2 Verify in `.env`

Make sure these match exactly in your EC2 `server/.env`:
```env
GOOGLE_REDIRECT_URI=https://api.yourdomain.com/api/auth/google/callback
```

---

## Google Token Encryption

Users' Google Drive tokens are stored encrypted (AES-256-GCM) under
`GOOGLE_TOKEN_KEY`. The server refuses to boot in production without a valid
key (base64 of exactly 32 bytes).

1. **Generate the key once per environment** (staging and production get
   different keys):
   ```bash
   openssl rand -base64 32
   ```
2. **Set it before deploying** this version (`server/.env`, or the service's
   environment variables in Coolify). Store a copy in the team password
   manager.
3. **Deploy.** Existing plain-text tokens keep working, and every token
   refresh rewrites the row encrypted.
4. **Encrypt the remaining rows** — dry run first, then apply. Run it where
   the server's own `GOOGLE_TOKEN_KEY` is set in the environment (e.g. the
   server container's shell); the script refuses to run without it, because
   outside production the server falls back to a public dev key:
   ```bash
   cd server
   npm run tokens:encrypt             # prints "would encrypt N users", writes nothing
   npm run tokens:encrypt -- --apply  # encrypts; a rerun reports 0
   ```
   The script prints counts only, never a token. If any already-encrypted
   value doesn't decrypt with the key it reports "undecryptable (key
   mismatch?)" and writes nothing — check the key. Exit 1 means it refused or
   failed (for example the database was unreachable); rerunning is safe.
5. **Deal with old backups.** Database backups, point-in-time-recovery
   history and replicas taken before the backfill still hold plain-text
   refresh tokens. After the backfill, expire them or restrict access to them.
   If a pre-backfill backup is ever exposed, treat the tokens in it as leaked
   and ask users to reconnect Drive.

> **WARNING:** The key cannot be recovered. If `GOOGLE_TOKEN_KEY` is lost or
> changed, every stored token stops decrypting: users show as "Drive not
> connected" and must reconnect Drive. Never rotate it by editing the value;
> key rotation is not built yet.

---

## Security Group (EC2)

| Port  | Protocol | Source         | Purpose                    |
|-------|----------|---------------|----------------------------|
| 22    | TCP      | Your IP only  | SSH access                 |
| 80    | TCP      | 0.0.0.0/0     | HTTP (redirects to HTTPS)  |
| 443   | TCP      | 0.0.0.0/0     | HTTPS (API + WebSocket)    |

**DO NOT expose:**
- Port 5432 (PostgreSQL) — localhost only
- Port 6379 (Redis) — localhost only
- Port 4000 (Fastify) — Nginx proxies to it internally

---

## How It All Connects

```
User opens https://yourdomain.com
  → Vercel serves Next.js frontend

Frontend makes API call (e.g., login)
  → fetch("https://api.yourdomain.com/api/auth/login")
  → Nginx on EC2 receives on port 443
  → Proxies to Fastify on localhost:4000
  → Fastify queries PostgreSQL on localhost:5432
  → Returns response to frontend

User uploads video
  → Frontend gets presigned S3 URL from backend
  → Frontend uploads directly to S3 (chunked)
  → Backend creates Bull job in Redis queue
  → Background worker processes video with FFmpeg
  → Worker calls OpenAI Whisper for transcription
  → Worker calls Claude API for summary
  → Video status changes to READY
```

---

## Updating the App

### Backend (EC2)
```bash
cd /home/ubuntu/screendock-app
git pull origin main
cd server
npm install
npx prisma generate
npx prisma migrate deploy   # if there are new migrations
npm run build
pm2 restart screendock-api
```

### Frontend (Vercel)
Just push to `main` — Vercel auto-deploys.

---

## Troubleshooting

### Backend won't start
```bash
pm2 logs screendock-api --lines 50   # Check logs
pm2 restart screendock-api           # Restart
```

### Database connection failed
```bash
sudo systemctl status postgresql     # Check PostgreSQL is running
psql -U screendock -h localhost -d screendock  # Test connection
```

### Redis not available
```bash
sudo systemctl status redis-server   # Check Redis is running
redis-cli ping                       # Should return PONG
```

### CORS errors in browser
- Verify `CLIENT_URL` in EC2 `server/.env` matches your Vercel domain exactly
- Must include `https://` and NO trailing slash
- Example: `CLIENT_URL=https://yourdomain.com`

### Google OAuth redirect mismatch
- `GOOGLE_REDIRECT_URI` in `.env` must EXACTLY match what's in Google Cloud Console
- Both must be `https://api.yourdomain.com/api/auth/google/callback`

### Nginx 502 Bad Gateway
- Fastify isn't running: `pm2 status` → restart if needed
- Wrong port: verify `SERVER_PORT=4000` in `.env` and `proxy_pass http://localhost:4000` in Nginx

### SSL certificate renewal
```bash
sudo certbot renew --dry-run   # Test
# Certbot auto-renews via systemd timer
```

---

## Important Notes

- **Database:** `prisma migrate deploy` creates blank tables only. No test/seed data.
- **Super Admin:** `npx prisma db seed` is the only seed script. Run it once after initial migration.
- **PostgreSQL & Redis** stay on localhost on EC2. Never expose publicly.
- **Nginx** handles SSL termination and WebSocket upgrades for Socket.io.
- **PM2** keeps the server running and auto-restarts on crash/reboot.
- **Single Port:** Everything runs through port 443 (HTTPS) externally. Nginx proxies to Fastify on port 4000 internally. No need to expose multiple ports.
