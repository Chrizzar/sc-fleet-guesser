# Project status snapshot — Fleet Guesser (Star Citizen ship guesser)

Last updated: 2026-12-29 (PROJ-065: toast over countdown, game-over waits for all tile
animations, 5-min idle with 1-min warning overlay). Verified: tests 57/57; UX-specialist
gate PASSED WITH FIXES. Push held until the user checks locally.

## PROJ-065 batch (delivered 2026-12-29, user request)
- **Toast over the countdown**: toast z-index 1300 > countdown 1200, so notices like
  "Game settings changed…" stay visible over the 3-2-1-Begin overlay.
- **Game-over timing**: round-end rows carry `solvedAt`; the FINAL window + confetti now
  wait for ALL players' last green-tile animations (gave-up players fall back to local
  timing). Verified live: window appeared ~2.5 s after the last solve, never instantly.
- **Inactivity rework**: kick window 5 min (was 2), only for players in an active round;
  from 4 min a full-screen warning overlay with a mm:ss countdown (EN+DA); any mouse/
  keyboard activity sends `{t:"activity"}` which resets the server clock and dismisses
  the overlay. Guesses, hints, picks and activity all count.

## PROJ-064 batch (delivered 2026-12-29, user request)
- **Game-over footer rearranged**: Restart game LEFT with "Edit game settings" directly
  to its right (host only); Stop Game / Leave in the right group; wraps cleanly on mobile.
- **Edit mode in the settings modal**: style, six filters, rounds and guess timer,
  pre-filled with the current session; "Confirm and Restart game" applies + restarts in
  one click (no second trip); Cancel/✕ close without changes and the gear reopens
  read-only afterwards.
- **Server**: restart accepts new settings (validated exactly like create) and broadcasts
  `settingsChanged` so every player is told to check the ⚙ button for the new values.
- **Root-cause fix**: roundStart now carries rounds + guessTimerSec, so a settings edit
  is honoured immediately (the gate had found the header freezing at the old round total
  and a missing ⏱ countdown after editing Rounds/timer; client-side compensations remain
  as fallbacks).
- Non-hosts never see the editor; their gear modal stays read-only.

## PROJ-063 batch (delivered 2026-12-29, user request)
- **Kick is private**: the "kicked" message goes to the VICTIM only — a lobby kick used to
  dump the whole room (host included) onto the join screen (user screenshot).
- **Idle kick**: a player with no guess (or no pick) for 120 s during a round is removed
  from the game (private "removed: no guesses" message, EN+DA); rejoining players get a
  fresh idle anchor so a refresh can't trigger it.
- **Waiting-room text**: two lines; the reassurance line renders bright green (#4ade80).
- **Host can leave mid-game**: Leave button now shown to the host too; the existing
  promotion flow takes over (promoted player notified, room notified "<old> left — <new>
  is the new host").
- **Style-2 picks are unique**: duplicate picks rejected (first come, first served), so
  the derangement is always true — nobody receives their own pick, no two players share a
  ship, giver attribution stays clean.
- **Stop on the final window fixed**: the global outside-click handler closed the confirm
  on the opening click (#btnMpStopFinal wasn't exempted) — reproduced, fixed, re-verified
  live; confirm now stacks above the window and both players land on Choose Mission.
- **Late joiners stay waiting**: roundStart/countdown broadcasts skip waiting-room
  players, so a mid-round joiner is no longer pulled into the current round; the waiting
  room live-updates its player list.
- 8-player cap verified by test (9th join rejected).

## PROJ-061 batch (delivered 2026-12-29, user request, AI-LED DELEGATED)
- **Hints**: vaguer wording EN+DA (manufacturer as alphabet third, two length bands,
  softer role/era); multiplayer hints COST +1 guess and +15 s (give-up reward hint and
  single-player hints stay free — SP has no timer/score to penalise).
- **Guesses-carry-over bug root-caused** (repro agent, 7 documented tests): zombie rooms
  (no heartbeat) + ghost scoreboard rows. Fixed: ws ping/pong heartbeat, 2-minute
  reconnect grace, abandoned-room TTL (10 min), rejoin replaces the player slot.
- **Reconnect**: session token + `rejoin` + server resume snapshot (board rows
  with full feedback cols, headers, guess count, finished/total, hint state); "Welcome
  back" toast; cookie/storage disclosure updated (EN+DA). User-reported resume gaps
  (missing cols/headers/counters) fixed and protocol-verified.
  **2026-12-30 (PROJ-071/072/073)**: token moved sessionStorage → localStorage with a
  ~30-minute TTL (server grace + room TTL raised to match) so a tab close / browser
  restart keeps room membership; an interrupted single-player game is snapshotted and
  restored the same way; boot shows a "Restoring session…" overlay that blocks the
  landing page until the restore succeeds or fails; SP gains a penalty-free Give Up
  button (confirm dialog → target revealed on the results screen). Implemented without
  cookies — the disclosure banner is unchanged per user instruction (DEC-036).
- **Leave confirmation** dialog for in-game/round-over/final-window Leave (lobby instant).
- **Waiting room** for mid-game joiners (server `waiting` flag; they join next round):
  room code, player list, briefing (how-to + settings + How-to-play), generated
  SC-style ambient music (`public/js/music.js` — bowed strings/piano/wind, NO voices,
  Dm progression) with Music on/off; music stops when the round begins; "<name> joined
  the game" toast for everyone on mid-game joins (`playerJoined`).
- **Per-guess timer**: host option (default off); ⏱ countdown top-right, amber ≤10 s;
  timeout = +1 guess + reset, round continues (server-authoritative, 1 s granularity).
- **Lobby briefing**: combined how-to + settings card, per-player "Understood" gate
  (server-enforced `notReady`), "Understood: x/y" counter, re-rendered on language switch.
- **3-2-1-Begin countdown** (SC-themed overlay) before EVERY round; round timers start
  after it.
- **Confetti** fires on the last tile (release year) — SP + MP.
- **Style 2**: "Your ship came from ⟨name⟩" (self-pick degenerate case hidden); stats/
  gear/? toolbar persists after picking.
- **Scoreboard fairness** (UX gate): never-playing joiners sink to the bottom instead of
  topping the board with 0 guesses.
- **Scoreboard/UX polish from PROJ-060** retained: green quoted waiting messages,
  "(left)" suffix, 🏳️ give-up marker, leave toast.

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
- PROJ-070 Guess the Silhouette game mode (backlog only per user)
- PROJ-007 extras: 007b seed share URL (share link/grid already exist — only the
  seed-in-URL part is missing), 007c difficulty signal, 007d DA native review,
  007e narrowed to the board/results screen-reader pass (suggestion ARIA shipped
  in PROJ-033). 007a (give-up/reveal) CLOSED 2026-12-31 as superseded by the SP
  Give Up (PROJ-073) and the MP give-up popup (PROJ-059).

## Key decisions
DEC-027 (MP defaults: scoring/ties, no timer, derangement, nickname memory, disconnects),
DEC-028 (ws in single Node process), DEC-029 (Render free hosting choice).