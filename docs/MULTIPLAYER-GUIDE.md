# Multiplayer guide (Fleet Guesser)

## Joining
1. Pick **Multi-Player** on the mode screen.
2. Enter a **nickname** (required, 1–16 chars; remembered for next time).
3. **Join a room** with the 6-character code your host shares — or open their
   invite link / scan the QR code from the lobby; the code fills in itself.
   Joining is possible in the lobby and between rounds, not mid-round.

## Hosting
The room creator is the **host**: they choose the game style, the content filters
(ships, ground vehicles, unreleased, manufacturer search, hints, special editions)
and the number of rounds (1–20) before creating the room.

| Style | How a round works |
|---|---|
| **1 — Same ship** | Everybody guesses the same hidden ship |
| **2 — Cross assignment** | Every player (host included) picks a ship; ships are randomly handed to *another* player to guess |

The lobby shows the room code, join link, QR code and the player list. The host can
start once at least two players are in, **kick** players (lobby or the in-game
Players button, at any time) and **stop** the session whenever they like.

## Playing a round
- **Style 2 pick phase:** search the ship you want to give away and press
  "Give this ship". You cannot guess your own pick.
- **Guess phase:** type a ship name (autocomplete over the session pool) and press
  Guess. One guess per player per round. Feedback colours and arrows work exactly
  like single-player; the header shows how many players have finished.
- When everyone has guessed, the **round-over modal** reveals the rows (ship,
  guesses, ★ for the round winner) plus the running scoreboard.
- **Scoring (defaults, DEC-027):** fewest guesses wins the round; ties share the win;
  the session score is the number of round wins.
- Between rounds the host presses **Next round**; after the last round (or a manual
  stop) the **session-over modal** shows the final scoreboard, including players who
  left mid-session (marked †).

## Disconnects & leaving
- A dropped player's board freezes; the round continues for the others; an
  unresolved guess counts as no guess that round.
- Players who left stay on the scoreboard for the session († marker).
- Guests can leave mid-round with the **Leave** button in the game header.

## Tech notes
- One Node process serves the game and the WebSocket rooms (`src/mp.ts`); rooms are
  in-memory, so a server restart ends live sessions.
- Feedback is computed server-side — clients never receive the hidden target.
- Protocol contract: `docs/MP-PROTOCOL.md`; requirements: `WR-045-MULTIPLAYER-SPEC.md`.