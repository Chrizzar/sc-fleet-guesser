# MP-PROTOCOL — Fleet Guesser multiplayer WebSocket contract (PROJ-002a)

Transport: `ws` (DEC-028), same Node process as the static server, upgrade path `/ws`.
All messages are JSON objects with a `t` (type) field. Feedback is computed **server-side**
(`public/js/logic.js` is imported by the server) so clients never hold the target.

## Phases
`lobby` → (`style 2`: `picking`) → `guessing` → `roundEnd` → (next round | `sessionEnd`)

## Client → server
| t | Fields | Notes |
|---|---|---|
| `create` | `nickname`, `settings{ships, vehicles, includeUnreleased, mfrSearch, hints, special, rounds, style}` | Creates room; sender becomes host |
| `join` | `code`, `nickname` | Nickname required (WR-045 req 8); 2–8 players |
| `start` | – | Host only; begins round 1 from the lobby (needs ≥2 players) |
| `pick` | `shipId` | Style 2 only; server assigns derangement after all picked |
| `guess` | `shipId` | UNLIMITED per round (DEC-032): duplicates rejected (`alreadyGuessed`), input locks on solve (`alreadySolved`) |
| `hint` | – | Next server-computed hint for this player's target (session option `hints`; max 3 per round) |
| `kick` | `playerId` | Host only |
| `nextRound` | – | Host only; after `roundEnd` |
| `restart` | – | Host only; from the FINAL `roundEnd` — wipes scores/wins and restarts at round 1 (user request 2026-12-28) |
| `stop` | – | Host only; ends session at any time |
| `leave` | – | Voluntary leave (rejoin allowed if space, DEC-027). Host-leave rules: mid-game → the next remaining player is PROMOTED (`promoted`); at game end (final round reached) → the session ends for everyone (`sessionEnd`, reason `hostLeft`) |

## Server → client
| t | Fields | Notes |
|---|---|---|
| `room` | `room{code, hostId, phase, round, rounds, style, options{mfrSearch,hints,…}, poolSize, players[{id, nickname, connected, wins, guesses, timeMs, solved, left}]}` | Broadcast on every roster/settings/phase/guess change |
| `joined` | `playerId`, `code`, `pool[{id,name,manufacturer,manufacturerCode}]`, `poolSize` | To the joining client only |
| `error` | `code`, `message` | e.g. room full, bad code, kicked, alreadySolved, hintsOff |
| `roundStart` | `round`, `assignments{playerId→shipId}` (style 2) or `null` (style 1), `pool[...]`, `poolSize`, `options{…}` | Target itself is NEVER sent |
| `feedback` | `shipId`, `entry` (full guessed dataset entry), `cols{length,cost,cargo,crew,year,roles,ship,manufacturer states+dirs}`, `won`, `guesses` (this round's count) | Private to the guessing client; entry lets the client render the row |
| `hint` | `done`, `revealed{key, arg}` | One weak hint per request; hints are computed ONCE per round (no repeats; identical sequence for every player when all guess the same target); `done` at the 3-hint cap |
| `progress` | `finished`, `total` | Broadcast; live solved counter |
| `roundEnd` | `round`, `final` (true on the last round → clients show the Game-over window), `rows[{playerId, shipId, guesses, timeMs, won}]` (sorted fewest guesses first), `scoreboard[...]` (pre-sorted) | Reveal after every active player solved; clients wait for the winning tile animation before showing it |
| `sessionEnd` | `reason` (`hostStopped` / `roundsDone` / `hostLeft` / `allLeft`), `scoreboard[...]` | Includes players who left (WR-045 req 10) |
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