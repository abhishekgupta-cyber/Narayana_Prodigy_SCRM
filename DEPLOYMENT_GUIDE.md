# GitHub + Render + Neon Cloud + UptimeRobot Deployment Guide

This application is pre-configured to run continuously with:
- **GitHub** (source code & optional live `defaultUsers.json` staff auto-sync)
- **Neon Cloud** (persistent serverless PostgreSQL storage via `DATABASE_URL`)
- **Render** (24/7 Node.js web host via `render.yaml` Blueprint)
- **UptimeRobot** (free 5-minute `HEAD`/`GET` keepalive monitor on `/api/health`)

---

## 1. Link with GitHub
Push this project folder to a GitHub repository (secrets like `.env` and `data/.session-secret` are automatically excluded by `.gitignore`):

```bash
git init
git add .
git commit -m "Initial Narayana Prodigy CRM deployment"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git push -u origin main
```

Optional two-way GitHub staff backup (`Users & Settings` live sync):
- Create a GitHub Personal Access Token (`repo` contents read/write scope).
- Set `GITHUB_TOKEN`, `GITHUB_REPO` (`owner/repo`), and `GITHUB_BRANCH=main` in Render Environment Variables.

---

## 2. Link with Neon Cloud (PostgreSQL)
1. Create a free project in **Neon Console** (`https://console.neon.tech`).
2. Copy the **Connection String** (e.g. `postgresql://neondb_owner:...@ep-xxx.aws.neon.tech/neondb?sslmode=require`).
3. Keep this URL ready for Render's `DATABASE_URL` variable. The server automatically creates all required tables on first startup and sets `sslmode=verify-full` for `.neon.tech` hosts.

---

## 3. Link with Render
1. Log in to **Render Dashboard** (`https://dashboard.render.com`) and connect your GitHub account.
2. Click **New + -> Blueprint** and select your GitHub repository (Render automatically reads `render.yaml`), OR create a **Web Service** manually with:
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
3. Under **Environment**, set:
   - `DATABASE_URL` = your Neon Cloud PostgreSQL connection string
   - `NODE_ENV` = `production`
   - `RENDER` = `true`
   - `SESSION_SECRET` = auto-generated or random 32+ char string
4. Deploy. Open `/api/health` or `Users & Settings` in the CRM to confirm `Neon Cloud DB Connected`.

---

## 4. Link with UptimeRobot
1. Log in to **UptimeRobot** (`https://uptimerobot.com`) and click **Add New Monitor**.
2. Configure:
   - **Monitor Type**: `HTTP(s)`
   - **Friendly Name**: `Narayana Prodigy CRM`
   - **URL**: `https://<your-render-service>.onrender.com/api/health`
   - **Monitoring Interval**: `5 minutes`
3. Optional deep database probe URL: `https://<your-render-service>.onrender.com/api/health?ping=db` (returns `neonReachable` and `dbLatencyMs`).
