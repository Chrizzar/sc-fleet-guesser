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
| `guess` | `shipId` | One guess per player per round |
| `kick` | `playerId` | Host only |
| `nextRound` | – | Host only; after `roundEnd` |
| `stop` | – | Host only; ends session at any time |
| `leave` | – | Voluntary leave (rejoin allowed if space, DEC-027) |

## Server → client
| t | Fields | Notes |
|---|---|---|
| `room` | `room{code, hostId, phase, round, rounds, settings, players[{id, nickname, connected, wins, left}]}` | Broadcast on every roster/settings/phase change |
| `joined` | `playerId`, `code`, `pool[{id,name,manufacturer,manufacturerCode}]` | To the joining client only |
| `error` | `code`, `message` | e.g. room full, bad code, kicked |
| `roundStart` | `round`, `assignments{playerId→shipId}` (style 2) or `null` (style 1), `pool[...]` | Target itself is NEVER sent |
| `feedback` | `shipId`, `entry` (full guessed dataset entry), `cols{length,cost,cargo,crew,year,roles,ship,manufacturer states+dirs}`, `won`, `guesses` | Private to the guessing client; entry lets the client render the row |
| `progress` | `finished`, `total` | Broadcast; Kahoot-style live counter |
| `roundEnd` | `rows[{playerId, shipId, guesses, won}]`, `scoreboard[{playerId, nickname, wins, guesses, left}]` | Reveal after everyone guessed/round timeout |
| `sessionEnd` | `scoreboard[...]` | Includes players who left (WR-045 req 10) |
| `kicked` | `playerId` | Broadcast; victim gets `error` + close |
| `roomClosed` | `reason` | Host stopped or room dissolved |

## Scoring (DEC-027)
Fewest guesses wins a round; ties share the win. Session score = round wins.
Scoreboard keeps every player who ever joined, flagged `left` when gone.

## Room codes
6-char unambiguous alphabet (no O/0/I/1), unique while a room lives; rooms are
in-memory only (die with the process).