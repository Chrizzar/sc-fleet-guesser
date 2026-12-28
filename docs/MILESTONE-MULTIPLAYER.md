# Milestone: Multi-Player — release notes

**Released:** 2026-12-28 · **Repo:** Chrizzar/sc-fleet-guesser · **Live:** https://sc-ship-guesser.onrender.com
**Quality gate:** 39/39 automated tests (unit + multi-client multiplayer integration), UX-specialist review passed on every UI batch.

The complete multiplayer experience: Kahoot-style rooms of 2–8 players guessing the same
Star Citizen ship, from lobby to game-over — with the same look and feel as single-player.

## Rooms & sessions
- Room codes, invite QR + deep links (`?mp=CODE`), nickname gate that never remembers you
- Join between rounds at any time; host can kick at any time (lobby or in-game)
- Stop Game button with confirm; leaving at game end ends the session for everyone
- Host leaving mid-game promotes the next player automatically
- Game styles: 1 (everyone guesses the same ship) and 2 (cross-assigned picks — you guess
  the ship another player was given, derangement-guaranteed)

## Round flow (Kahoot-style)
- Per-player round-over window opens right after YOUR solve: personal mode (your place,
  solvers-so-far — no other players' stats until you're done, anti-cheat) upgrading to
  the full reveal when the round ends; windows are non-dismissible
- Host sees "Round r/R: Waiting for all players to finish…" and advances with Next round;
  players see their round status in the waiting message
- Live "Players Finished: x/y" counter; unlimited guesses with fewest-guesses →
  fastest-time scoring (round + session totals)
- Final round opens a custom Game-over window: confetti, game + round winners, scoreboard
  with 🏆 🥈 🥉 medals and Place column, host-only Restart (wipes scores)

## Hints & Give Up
- 💡 hints computed once per round — never repeat, identical for players sharing a target
- Give Up button per round with confirm popup: retry with one extra vague hint (once per
  round — the button grays out after use) or give up with a penalty (+10 guesses, +5 min
  on session totals) marked with 🏳️ on the scoreboard

## Feedback & polish (this milestone's refinement pass)
- Unreleased ships: year cells show red with up/down arrows until the guess resolves green
- Scoreboards read "Name (left)" for leavers; give-up rows marked "🏳️" with a legend
- "<Name> left the game" toast at the top of the screen for everyone when a player
  leaves or is kicked
- Rewritten mission-select cards and labels, EN + DA throughout; "Round r/R" counter
- Multiplayer statistics as session statistics (rounds, ship, guesses, result per round)
- SP-parity interface: same game layout, suggestion dropdown (arrow keys + Enter),
  manufacturer search, host pool-count preview

## Under the hood
- WebSocket layer in the same Node process (`src/mp.ts`); clients never see the target
- dev-duo.html dual-view QA harness; every UI batch passed the UX-specialist review gate
- Deploy: one-command script, Render blueprint; push auto-redeploys the live site