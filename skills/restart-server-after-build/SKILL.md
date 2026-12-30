---
name: restart-server-after-build
description: Restart the Fleet Guesser game server after every `npm run build`. Use after building (tsc → dist/), before any browser/protocol verification, or whenever tests or live checks run against the server. A server left running on an old build silently serves stale code.
---

# Restart the server after every `npm run build`

The game server (`node dist/server.js`) loads the TypeScript build at startup.
Building alone changes nothing for a server that is already running — it keeps
serving the OLD code and silently invalidates any verification done against it
(this exact trap cost a missed verification on 2026-12-30).

## Rule

Every time `npm run build` completes, restart the server as the very next step:

1. Find the process listening on the game's port:
   `Get-NetTCPConnection -LocalPort 3000 -State Listen` (port comes from `PORT`, default 3000).
2. Stop it: `Stop-Process -Id <pid> -Force`.
3. Start the fresh build detached:
   `Start-Process -WindowStyle Hidden node -ArgumentList "dist/server.js" -PassThru`
4. Confirm it answers: `Invoke-WebRequest -UseBasicParsing http://localhost:3000/` → 200.

## Cautions

- If the user is running their OWN server (e.g. they are playing the game), do not
  kill it silently — ask, or explicitly tell them it must be restarted before the
  new build takes effect.
- For one-off verification runs on a spare port, start a fresh instance with
  `$env:PORT="3100"` (plus test env vars like `MP_TEST_TARGET_ID`) and stop that
  instance afterwards; never assume the process on :3000 is yours.
- Same applies to `npm test`: it spins up its own server on a random port, so it
  is unaffected — but any manual/browser check must hit a freshly built instance.