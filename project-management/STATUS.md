# Project status snapshot — Fleet Guesser (Star Citizen ship guesser)

Last updated: 2026-12-28 (round-over status placement, leave toast + "(left)" suffix,
+1-hint gray-out — PROJ-060, user request). Verified: tests 39/39 (+2 new assertions);
UX-specialist gate PASSED WITH FIXES (toast z-index over modals, player-list † leftover).
Push held until the user checks locally.

## PROJ-060 batch (delivered 2026-12-28, user request)
- **Round-over windows**: host's personal window now reads "Round r/R: Waiting for all
  players to finish…" (round merged into the waiting message, EN+DA); the host's full
  reveal shows "Round r/R" bottom-LEFT on the same footer row as Next round / Leave;
  players see no standalone counter (their waiting messages already carry the round).
- **Leaving**: every remaining player gets a top toast "<name> left the game" (~4 s) on
  voluntary leave AND kicks (server `playerLeft` broadcast); scoreboards and player lists
  render "Name (left)" / "Name (forladt)" instead of "Name †" († legend removed).
- **Give Up popup**: the "+1 hint" button grays out once used for the round (server
  `extraHintUsed` in roomState + client flag; focus/Tab skip it; resets each round).
- UX-gate fixes: toast z-index 300→1100 (was hidden behind modals); lobby/in-game player
  list † leftover → "(left)"; session-end footer's lone Leave button now right-aligned.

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

## MP multi-round batch (delivered 2026-12-28, user request — DEC-032/033)
- **PROJ-056** SP-parity MP layout (Pool/Round left · Guesses/Finished right ·
  search/Guess/💡/stats/gear/? bar), unlimited guesses with fewest-guesses →
  fastest-time scoring (round + session), MP hints + manufacturer search,
  host pool-count preview, dev-duo.html dual-view QA harness.
- **PROJ-057** Multi-round refinements: round-over window waits for the winning tile
  animation; non-hosts get a white "waiting for the host…" message in its left corner;
  hints computed once per round (never repeat; identical across players sharing a
  target) and reset fresh each round; hints bulb persists across rounds (fixed an
  ordering bug that hid it from round 2 on); confetti + pop on every correct guess;
  final round opens a custom **Game-over window** (confetti, game + round winners,
  scoreboard, host-only **Restart** that wipes scores); host leaving mid-game
  **promotes** the next player, host leaving at game end **ends the session for
  everyone** (also fixed: roomState.hostId kept pointing at the gone host after a
  promotion).
- **PROJ-058** Per-player round-over window (user request 2026-12-28): opens for a
  player right after THEIR solve (personal mode: solvers-so-far only — `solversState`
  goes to solved players exclusively, scoreboard hidden as an anti-cheat measure),
  upgrades in place to the full reveal on roundEnd; "Finished: x/y" shares the title
  line; waiting messages per role/state; Place column on every scoreboard with 🏆
  🥈  medals in the final window's top three; round-over and final windows are
  non-dismissible (Next round / Leave / Restart only).
- **PROJ-059** Labels + Give Up + Unreleased arrows (user request 2026-12-28):
  "Players Finished" label; mission cards rewritten EN+DA ("Choose Mission",
  "Single-Player (Solo)", "Multi-Crew (2–8 players)" + new taglines); year cells
  against Unreleased targets show red with an up-arrow (real year) / down-arrow
  (Unreleased guess) until green; **Give Up** button per round for every player with
  a confirm popup (retry with one extra vague hint — once per round — or give up:
  no round win, +10 guesses and +5 minutes on the session totals, player stays for
  the next round); "Round r/R" counter bottom-right of the round-over window.
  UX-specialist gate PASSED WITH FIXES (gave-up rows now marked "‡" in the round-over
  table with a legend); 39/39 tests green; committed 2df6d11 — push held per user.

## Proposed backlog (awaiting user approval)
- PROJ-051 footer/global contrast pass
- PROJ-006m/006n data residuals · PROJ-007a–e extras (give-up reveal, seed share URL,
  difficulty signal, DA native review, accessibility pass)

## Key decisions
DEC-027 (MP defaults: scoring/ties, no timer, derangement, nickname memory, disconnects),
DEC-028 (ws in single Node process), DEC-029 (Render free hosting choice).