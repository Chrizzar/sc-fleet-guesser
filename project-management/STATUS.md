# Project status snapshot — Fleet Guesser (Star Citizen ship guesser)

Last updated: 2026-12-27 (MP parity batch, user request). Verified: tests 34/34; live
verification of deep-link popup, SP-style MP dropdowns (style 1+2), session-stats modal,
nickname-never-remembered. Push held until the user checks locally.

## Done
- **Single-player** (PROJ-001…049): full game, content filters, hints, stats, share card,
  confetti + easter eggs, EN/DA, cookie/storage disclosure, UX-polish through WR-044.
- **Multiplayer** (PROJ-002, WR-045 spec): Node WebSocket server in the same process
  (`src/mp.ts`, DEC-028); rooms 2–8 with codes; nickname gate; game style 1 (same ship)
  and 2 (cross-assigned picks, derangement); host filters + round count; invite anytime
  (between rounds), kick anytime (lobby + in-game Players modal), stop; scoreboard incl.
  leavers (†); server-side feedback (clients never see the target); QR/link/code invites
  (vendored MIT qrcode-generator); Kahoot-style round flow with live finished counter.
- **UX-specialist gate** passed on all multiplayer UI (commit 06a0cf6: fixed guest modal
  deadlock, hidden Stop button, stale cross-room state, focus/i18n polish).
- **QA** (PROJ-004/004a): 34/34 automated tests (unit + multi-client MP integration incl.
  kick-mid-round and join-between-rounds); SP regression re-verified post-MP; mobile
  (390 px) sanity check passed; EN/DA parity green.
- **Docs**: MP-PROTOCOL.md, MULTIPLAYER-GUIDE.md, HOSTING-PROPOSAL.md, WR-045 spec,
  UX_SPECIALIST.md role.
- **Hosting prep** (PROJ-005, DEC-029 = Render Hobby workspace + Free compute plan):
  `render.yaml` blueprint, `scripts/deploy.mjs` one-command deploy (GH API + push +
  Render API + poll, with manual fallback), fresh-clone build dry-run green,
  `engines: node >=20` pinned.

## Blocked / waiting on user
- (none) — hosted deploy DONE 2026-12-27: repo github.com/Chrizzar/sc-fleet-guesser,
  Render blueprint `sc-fleet-guesser` → service `sc-ship-guesser` LIVE at
  https://sc-ship-guesser.onrender.com (HTTP 200, 308 entries, WS room create verified,
  frontend renders in browser). User to revoke the GitHub token when convenient.

## MP parity batch (delivered 2026-12-27, user request — DEC-031)
- **PROJ-052/053** MP pick/guess now use the single-player suggestion dropdown
  (mpMakeSuggester; arrow keys, Enter-submits, Escape, hover) — PROJ-052 closed.
- **PROJ-054** Multiplayer statistics reworked as **session statistics** (#mpStatsModal:
  rounds played this session with ship/guesses/result ★ + live scoreboard). Session-only
  by design — no persistence, matching the no-nickname-memory rule.
- **PROJ-055** Nicknames are **never remembered** (fg-nickname reads/writes removed,
  legacy key purged); invite link/QR (?mp=CODE) opens a nickname popup and joins
  straight into the lobby waiting area; join errors route into the popup.

## Proposed backlog (awaiting user approval)
- PROJ-051 footer/global contrast pass
- PROJ-006m/006n data residuals · PROJ-007a–e extras (give-up reveal, seed share URL,
  difficulty signal, DA native review, accessibility pass)

## Key decisions
DEC-027 (MP defaults: scoring/ties, no timer, derangement, nickname memory, disconnects),
DEC-028 (ws in single Node process), DEC-029 (Render free hosting choice).