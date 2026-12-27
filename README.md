# Star Citizen Ship Guesser — Multiplayer

A Wordle-style guessing game for Star Citizen ships and ground vehicles, similar to [stardle.net/unlimited](https://stardle.net/unlimited).

## Game concept

- Each player secretly picks a ship/vehicle from the game pool.
- Opponents are each assigned a random ship they must guess with as few guesses as possible.
- Every guess shows per-column feedback: **green** (correct), **orange** (close) with ↑/↓ direction arrows, **red** (wrong).
- Guess rows show full stats: Ship (image + name), Manufacturer (logo), Role(s) (colored chip), Length, Cost, Cargo, Crew, Release Year ("Unreleased" for unreleased entries).

## Game modes

| Mode | Description |
|---|---|
| **Single-Player** | Like stardle unlimited: no host, no room code. Primary development/QA path. |
| **Multiplayer** (planned) | 2–8 players; host creates a room, others join via room code. |

## Content filter

Before a game starts, the player (SP) or host (MP) selects the pool with checkboxes:

- ☑ Ships
- ☑ Ground Vehicles
- ☑ Include Unreleased (modifier; shows "Unreleased" in Release Year)

Ships-only, vehicles-only, or both — each with or without unreleased entries.

## Languages

English (default) and Danish, toggled from a dropdown. Ship names, manufacturer names, and roles remain English.

## Stack

Node.js + TypeScript, WebSocket server serving a static vanilla-JS frontend, static JSON dataset. Local-first; future free hosting (Netlify static-only caveat applies to the multiplayer server — see DEC-006).

## Project management

All tasks, effort, and decisions are tracked in [`project-management/`](project-management/):

- `BACKLOG.csv` — tasks (Epic/Task/Subtask with `Parent_ID`)
- `EFFORT_LOG.csv` — estimates vs actuals
- `DECISION_LOG.csv` — key decisions
- `work-requests/` — deep notes per work request

## Run (once implemented)

```
npm install
npm run build
npm start   # http://localhost:3000
```

## Licensing note

Star Citizen assets (ship images, manufacturer logos) are the intellectual property of Cloud Imperium Games. This is a private fan project; no commercial use.
## Hosting (PROJ-005)

Deployed on Render (Hobby workspace + Free compute plan, decided 2026-12-27).
The `render.yaml` blueprint pins build (`npm ci && npm run build`) and start
(`node dist/server.js`); see `docs/HOSTING-PROPOSAL.md` for options and caveats.
