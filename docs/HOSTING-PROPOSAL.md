# Hosting proposal (PROJ-005) — awaiting explicit user approval

## What needs hosting
One Node process (`dist/server.js`) serves the static game **and** the multiplayer
WebSocket endpoint (DEC-028). A static-only host (Netlify/GitHub Pages) can run
single-player but cannot run multiplayer — so a Node-capable host is required for
the full game (carried note from PROJ-005 acceptance criteria).

## Options compared (naming corrected 2026-12-27 after checking render.com/pricing)

Render's current model: **Workspace plans** (Hobby $0 / Pro $25 / Scale $499) with
**compute plans on top**. The zero-cost route is the Hobby workspace + the **Free
compute plan** for web services (spins down after idle; not for production use).
The old "$7 Starter" name is now simply a $7/mo web-service compute plan (0.5 CPU,
512 MB). New customers currently receive $15 in Render credits.

| Option | Cost | WebSocket | Notes |
|---|---|---|---|
| **A. Render Hobby workspace + Free compute plan** | 0 € | Yes | Spins down after ~15 min idle → ~30-60 s cold start; fine for a fan game |
| **B. Render Hobby + $7/mo web-service compute plan** | 7 €/mo | Yes | No cold starts; same dashboard |
| **C. Fly.io** | ~0-3 €/mo | Yes | Small VM; more setup (fly.toml) |
| **D. Railway** | trial, then ~5 €/mo | Yes | Very easy DX; paid beyond trial |
| **E. Small VPS (Hetzner etc.)** | ~4-6 €/mo | Yes | Full control, manual updates |
| **F. Static-only (Netlify)** | 0 € | **No** | Single-player only; rejected as the main path |

**Decision (user, 2026-12-27): option A** — Render free compute on the Hobby
workspace; `render.yaml` blueprint pins `plan: free`. Upgrade to B only if cold
starts become a problem.

## Deploy steps (Render, option A)
1. Create a GitHub remote for this local-only repo and push (`main`).
2. Render → New Web Service → connect repo.
3. Build command: `npm ci && npm run build`; start command: `node dist/server.js`.
4. Health check path: `/`. Render injects `PORT` (server already reads it).
5. No secrets needed. Rooms are in-memory by design (DEC-028): a deploy/restart
   ends live sessions — acceptable for a fan game, noted for the record.

## Risks / follow-ups
- Public WebSocket endpoint without rate limiting: acceptable at fan-project scale;
  add throttling only if abuse appears (backlog candidate).
- Ship images (~30 MB) live in the repo — fine for Render/GitHub limits.
- Footer/global contrast flags (PROJ-051) and MP suggestion-dropdown parity
  (PROJ-052) are independent of hosting.