# MP-PROTOCOL — Fleet Guesser multiplayer WebSocket contract (PROJ-002a)

Transport: `ws` (DEC-028), same Node process as the static server, upgrade path `/ws`.
All messages are JSON objects with a `t` (type) field. Feedback is computed **server-side**
(`public/js/logic.js` is imported by the server) so clients never hold the target.

## Phases
`lobby` → (`countdown`) → (`style 2`: `picking`) → `guessing` → `roundEnd` → (next round | `sessionEnd`)

Since 2026-12-29 every round is preceded by a 3-second `countdown` phase (clients show a
3-2-1-Begin overlay; round timers start only after it).

## Client → server
| t | Fields | Notes |
|---|---|---|
| `create` | `nickname`, `settings{ships, vehicles, includeUnreleased, mfrSearch, hints, special, rounds, style, guessTimerSec}` | Creates room; sender becomes host. `guessTimerSec` 0 = off, else max seconds between guesses (timeout = +1 guess, timer resets, round continues) |
| `join` | `code`, `nickname` | Nickname required (WR-045 req 8); 2–8 players. Joining DURING a round is allowed since 2026-12-29: the joiner is flagged `waiting` and takes part from the NEXT round (waiting-room screen with music) |
| `rejoin` | `code`, `playerId`, `token` | Accidental-disconnect recovery (2026-12-29): the client kept the token in localStorage (~30 min TTL since PROJ-071, 2026-12-30 — covers tab close / browser restart; server grace `RECONNECT_GRACE_MS` matches); the server swaps in the new socket and replies `joined` with `reconnected: true` + a `resume` snapshot (`phase, round, guesses, solved, gaveUp, pick, hintIdx, history[{shipId, cols}], finished, total`, plus — since 2026-12-30 — `lastRoundEnd` (the cached roundEnd payload when the room sits in the round-over/game-over phase, so a reload re-opens that window verbatim) and `solvers` (the solvers-so-far snapshot when the player already solved, restoring the personal round-over window)) so the board, counters and headers rebuild exactly |
| `ready` | – | "Understood" on the lobby briefing (2026-12-29); `start` is rejected (`notReady`) until every active player is ready |
| `start` | – | Host only; begins round 1 from the lobby (needs ≥2 players AND everyone ready) |
| `pick` | `shipId` | Style 2 only; server assigns derangement after all picked |
| `guess` | `shipId` | UNLIMITED per round (DEC-032): duplicates rejected (`alreadyGuessed`), input locks on solve (`alreadySolved`) |
| `hint` | – | Next server-computed hint for this player's target (session option `hints`; max 3 per round). COSTS +1 guess and +15 s since 2026-12-29 (the reply carries the new `guesses` count); the give-up popup's reward hint stays free |
| `giveUpChoice` / `giveUp` | – | Give-up popup paths (2026-12-28): retry with one extra hint (once per round) or forfeit the round (+10 guesses / +5 min session penalty) |
| `kick` | `playerId` | Host only |
| `nextRound` | – | Host only; after `roundEnd` |
| `restart` | – | Host only; from the FINAL `roundEnd` — wipes scores/wins and restarts at round 1 (user request 2026-12-28) |
| `stop` | – | Host only; ends session at any time |
| `leave` | – | Voluntary leave (rejoin allowed if space, DEC-027). Host-leave rules: mid-game → the next remaining player is PROMOTED (`promoted`); at game end (final round reached) → the session ends for everyone (`sessionEnd`, reason `hostLeft`). Since 2026-12-29 a DROPPED socket no longer leaves immediately: the slot is held for a 2-minute grace period (refresh/browser-back → `rejoin`); after the grace the normal leave rules apply. A ws ping/pong heartbeat reaps dead sockets, and rooms with nobody connected end themselves after 10 minutes |

## Server → client
| t | Fields | Notes |
|---|---|---|
| `room` | `room{code, hostId, phase, round, rounds, style, options{mfrSearch,hints,…}, poolSize, guessTimerSec, players[{id, nickname, connected, wins, guesses, timeMs, solved, left, ready, waiting, extraHintUsed}]}` | Broadcast on every roster/settings/phase/guess change |
| `joined` | `playerId`, `code`, `token`, `pool[{id,name,manufacturer,manufacturerCode}]`, `poolSize`; on rejoin additionally `reconnected: true` + `resume{…}` | To the joining/rejoining client only; `token` is the reconnect secret (client localStorage, ~30 min TTL) |
| `error` | `code`, `message` | e.g. room full, bad code, kicked, alreadySolved, hintsOff, notReady, badToken, gone |
| `countdown` | `round`, `seconds` | Broadcast before EVERY round (2026-12-29); clients show the 3-2-1-Begin overlay |
| `roundStart` | `round`, `assignments{playerId→shipId}` (style 2) or `null` (style 1), `givers{playerId→playerId}` (style 2, 2026-12-29: who picked your ship), `pool[...]`, `poolSize`, `options{…}` | Target itself is NEVER sent |
| `feedback` | `shipId`, `entry` (full guessed dataset entry), `cols{length,cost,cargo,crew,year,roles,ship,manufacturer states+dirs}`, `won`, `guesses` (this round's count) | Private to the guessing client; entry lets the client render the row |
| `hint` | `done`, `revealed{key, arg}`, `guesses` (round count after the cost) | One weak hint per request; hints are computed ONCE per round (no repeats; identical sequence for every player when all guess the same target); `done` at the 3-hint cap; each revealed hint costs +1 guess / +15 s (2026-12-29) |
| `progress` | `finished`, `total` | Broadcast; live solved counter |
| `guessTimeout` | `playerId`, `roundGuesses`, `sessionGuesses` | Per-guess timer fired for that player (2026-12-29): +1 guess applied server-side, timer reset |
| `playerLeft` | `playerId`, `nickname` | Broadcast to the remaining players when someone leaves OR is kicked (2026-12-28); clients show a toast |
| `playerJoined` | `playerId`, `nickname` | Broadcast when someone joins MID-GAME (2026-12-29); clients show a "<name> joined the game" toast (lobby joins are visible in the player list instead) |
| `roundEnd` | `round`, `final` (true on the last round → clients show the Game-over window), `rows[{playerId, shipId, guesses, timeMs, won, gaveUp}]` (sorted fewest guesses first), `scoreboard[...]` (pre-sorted) | Reveal after every active player solved; clients wait for the winning tile animation before showing it. Round `timeMs` includes hint-cost penalties |
| `sessionEnd` | `reason` (`hostStopped` / `roundsDone` / `hostLeft` / `allLeft` / `idle`), `scoreboard[...]` | Includes players who left (WR-045 req 10); `idle` = abandoned-room TTL (2026-12-29) |
| `promoted` | `playerId` | A remaining player became host after the old host left mid-game |
| `restarted` | – | Scores wiped; a `roundStart` for round 1 follows |
| `kicked` | `playerId` | Broadcast; victim gets `error` + close |
| `roomClosed` | `reason` | Host stopped or room dissolved |

## Scoring (DEC-032, supersedes DEC-027 §scoring)
Unlimited guesses per round (single-player parity). A round is won by the player with
the FEWEST guesses; ties are broken by the FASTEST solve time. The session scoreboard
applies the same rule to totals (fewest total guesses, then fastest total time) and is
kept sorted accordingly; leavers keep their row, flagged `left`, sorted to the bottom.

## Room codes
6-char unambiguous alphabet (no O/0/I/1), unique while a room lives; rooms are
in-memory only (die with the process).