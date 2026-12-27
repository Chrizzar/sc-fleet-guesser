# WR-045 — Multiplayer spec (SPEC ONLY — no implementation yet)

**Status:** description captured 2026-12-27 at the Project Owner's request; explicitly NOT approved for implementation yet.
**Scope epic:** PROJ-002 (+ tasks PROJ-002a server, 002b frontend, new 002c–002e).
**Decision:** DEC-026.

## Requirements (verbatim intent from the Project Owner)

1. All single-player functionality is included, but the game is multiplayer-oriented.
2. Kahoot-style presentation.
3. Host chooses between two game styles:
   - **Style 1 — same ship:** everybody gets the same ship and has to guess it.
   - **Style 2 — cross assignment:** every player selects a ship each; ships are randomly assigned to another player who is not yourself, to guess.
4. Host selects what to include in the session, same as single player (ships / ground vehicles / unreleased / manufacturer search / hints / special editions).
5. Host selects how many rounds the session will have.
6. Host can share the room via link, QR-code or room code.
7. Host can invite players at any time, kick players, and stop the game (including before a limited round count is finished).
8. Every player (including the host) chooses a nickname before joining a room.
9. A session lasts multiple rounds.
10. Scoreboard of all players who joined — current, new and players who left — with statistics at the end of each game/round and a total when all rounds are over or the host stopped the game. Every player can see the scoreboard.

## Mapping to backlog

- PROJ-002a (server): rooms 2–8, room codes, round/turn engine, per-player ship pick + cross assignment (style 2), guess sync, scoring, kick/stop/invite, session scoreboard persistence incl. leavers.
- PROJ-002b (frontend): lobby (nickname gate), host session settings (style, filters, rounds), Kahoot-style round presentation, per-player boards, scoreboard views (per round + session total), share UI (link / QR / code).
- PROJ-002c (new): join & share flow — nickname before joining, room code, join link, QR code generation.
- PROJ-002d (new): scoreboard — per-round and session totals, includes players who left, visible to every player.
- PROJ-002e (new): host controls — invite anytime, kick, stop game, round count, game-style choice.

## Resolved defaults (DEC-027, AI-led 2026-12-27; user may override any of these)

1. **Scoring:** fewest guesses wins the round, ties share the win; session score = round wins; scoreboard shows per-round guesses + wins.
2. **Kahoot-style:** no per-guess timer (single-player pace); own feedback immediate; live "X of Y finished" counter; other players' rows revealed at round end.
3. **Style 2:** every player incl. host picks a ship; derangement assignment (nobody guesses their own); a leaver mid-round = guess skipped, no reassignment.
4. **Nicknames:** remembered in localStorage (`fg-nickname`); kicked players blocked for the session; voluntary leavers may rejoin while space exists.
5. **Disconnects:** round continues for others; leaver's board frozen; unresolved at round end = 0-point round; session scoreboard keeps the leaver.
6. **Between rounds:** leaderboard + reveal screen; host starts the next round; final screen = session scoreboard.

Protocol contract: `docs/MP-PROTOCOL.md` (server-side feedback via `public/js/logic.js`).

## Open questions (answer before implementation starts)

1. **Scoring per round:** fewest guesses wins the round (single-player rule)? Tie handling? Do scores accumulate as points or as raw guess counts?
2. **Kahoot-style specifics:** time limit per guess or per round? Do players see each other's guesses live, or only feedback colours of their own until reveal?
3. **Style 2 assignment:** is every player guaranteed a ship to guess (host included)? What happens when a player leaves mid-round — reassign, or skip?
4. **Nicknames:** remembered in localStorage for convenience on rejoin? Rejoin under the same nickname after a kick/leave allowed?
5. **Disconnects:** if a player drops mid-round, does the round continue for the others? Does their board freeze?
6. **Spectating between rounds:** leaderboard only, or also others' guesses during the reveal?

## Constraints carried over

- 2–8 players per room (earlier PROJ-002 spec).
- Ship/role names are never translated; UI strings EN + DA.
- UX-specialist gate applies to all multiplayer UI before delivery.
- No fabrication of data; existing dataset (308 entries) is the pool source.