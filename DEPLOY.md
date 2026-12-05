# Deploying G6 Chess Championship Globally (Including China & Asia)

This app is a self-contained **Node.js + React** web application with:
- **Zero external CDNs or blocked services**: All fonts (`Cinzel`, `Plus Jakarta Sans`, `JetBrains Mono`) are bundled locally in `dist/`—no Google Fonts, Firebase, or Vercel dependencies that can be blocked or slowed in mainland China.
- **Real-time multi-device sync**: Uses Server-Sent Events (`/api/events`) + `/api/state` so any laptop, tablet, or phone worldwide sees live pairings, standings, and brackets instantly.
- **Public Projector / Read-Only View + Arbiter Passcode**: Set `ARBITER_PASSCODE` so students/teachers can freely view `/?view=projector` while only arbiters with the passcode can edit results.

---

## Option A: Free Global + Asia Deployment on Zeabur (Recommended for China + Asia)
Zeabur has a free tier and fast routing across Asia (Hong Kong / Tokyo / Singapore) and globally.

1. Push the `chess-tournament-system` folder to a **GitHub** repository (or upload it).
2. Sign in at `https://zeabur.com` (free tier) → **New Project** → **Deploy New Service** → **Git** and select your repo.
3. Zeabur automatically detects `package.json` (or `Dockerfile`), runs `npm run build`, and starts `npm start`.
4. In **Variables**, add:
   - `ARBITER_PASSCODE` = your chosen secret passcode (e.g. `g6chess2026`).
5. Click **Networking → Generate Domain** to get your live public URL!

---

## Option B: Free Deployment on Render (`render.yaml` included)
1. Push `chess-tournament-system` to **GitHub**.
2. Go to `https://dashboard.render.com` → **New → Blueprint** and select your repository.
3. Render reads `render.yaml` automatically, builds `dist/`, starts `node server.js`, and auto-generates an `ARBITER_PASSCODE` (check **Environment** in Render to see or change it).
4. Optional: Attach a persistent disk mounted at `/app/data` and set `DATA_DIR=/app/data` if you want saved tournaments to survive server restarts.

---

## URLs After Deployment
- **Arbiter Console (Passcode Protected)**: `https://your-site-url/`
- **Public Projector / Live Spectator View**: `https://your-site-url/?view=projector`
