# Hosting proposal (PROJ-005) — awaiting explicit user approval

## What needs hosting
One Node process (`dist/server.js`) serves the static game **and** the multiplayer
WebSocket endpoint (DEC-028). A static-only host (Netlify/GitHub Pages) can run
single-player but cannot run multiplayer — so a Node-capable host is required for
the full game (carried note from PROJ-005 acceptance criteria).

## Options compared

| Option | Cost | WebSocket | Notes |
|---|---|---|---|
| **A. Render free Web Service** | 0 € | Yes | Spins down after ~15 min idle → ~30-60 s cold start on next visit; fine for a fan game, annoying for tournaments |
| **B. Render Starter ($7/mo)** | 7 €/mo | Yes | No cold starts; simple dashboard deploy from GitHub |
| **C. Fly.io** | ~0-3 €/mo | Yes | Small VM; more setup (fly.toml); good uptime for the price |
| **D. Railway** | trial, then ~5 €/mo | Yes | Very easy DX; paid beyond trial |
| **E. Small VPS (Hetzner etc.)** | ~4-6 €/mo | Yes | Full control, manual updates; most ops work |
| **F. Static-only (Netlify)** | 0 € | **No** | Single-player only; rejected as the main path |

**Recommendation: A (Render free) to start** — zero cost, WebSocket-capable,
deploy-from-GitHub in minutes; upgrade to B only if cold starts become a problem.
If permanence and control matter more than cost: **C or D**.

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