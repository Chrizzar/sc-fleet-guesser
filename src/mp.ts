// mp.ts — multiplayer WebSocket layer (PROJ-002a, WR-045 spec, DEC-027/028).
// Rooms are in-memory; ALL feedback is computed server-side from public/js/logic.js
// so clients never hold the hidden target. Contract: docs/MP-PROTOCOL.md.
//
// Scoring (user request 2026-12-28): every player may guess unlimited times per round
// (exactly like single-player) until they solve it. A round is won by the player with
// the FEWEST guesses; ties are broken by the FASTEST total solve time. The same rule
// orders the overall scoreboard (fewest total guesses, then fastest total time).
import type { IncomingMessage, Server } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";

// logic.js is plain ESM (shared with the browser). Imported via a computed URL so
// TypeScript does not need declarations for a file outside rootDir.
// Compiled to dist/, so one level up is the project root.
const LOGIC_URL = new URL("../public/js/logic.js", import.meta.url).href;
const DATA_PATH = fileURLToPath(new URL("../data/vehicles.json", import.meta.url));

type Settings = {
  ships: boolean;
  vehicles: boolean;
  includeUnreleased: boolean;
  mfrSearch: boolean;
  hints: boolean;
  special: boolean;
  rounds: number;
  style: 1 | 2;
  guessTimerSec: number; // 0 = off; else max seconds between guesses (user request 2026-12-29)
};

type Player = {
  id: string;
  ws: WebSocket;
  token: string; // reconnect secret handed out on join, kept in the client's localStorage (~30 min TTL, PROJ-071)
  nickname: string;
  host: boolean;
  connected: boolean;
  left: boolean;
  disconnectedAt?: number; // ms timestamp when the socket dropped (grace period starts)
  wins: number; // round wins across the session
  guesses: number; // total guesses across the session (scoreboard order)
  timeMs: number; // total solve time across the session (tie-break)
  solved: boolean; // solved the CURRENT round (guessing locked)
  roundGuesses: number; // guesses used in the current round
  guessedIds: Set<string>; // ships already guessed THIS round (duplicates don't count)
  history: { shipId: string; cols: unknown }[]; // this round's guesses + feedback (reconnect resume)
  hintTimeMs: number; // +15 s per bulb hint used THIS round (cost; user request 2026-12-29)
  hintsUsed: number; // bulb hints used across the SESSION (scoreboard "g+h" notation, sprint 2026-12-30 item 5)
  roundHints: number; // bulb hints used THIS round (round table "g+h" notation)
  openingHint?: { key: string; arg: string } | null; // the free vague opening hint handed out at round start (sprint item 6)
  lastGuessAt?: number; // ms timestamp of the last counted guess (per-guess timer)
  roundStart?: number; // ms timestamp when the current round began
  solvedAt?: number; // ms timestamp of the winning guess this round
  guess?: string; // last ship id guessed this round (reveal row)
  pick?: string; // ship id chosen in style 2
  hintIdx: number; // hints revealed this round (server-side, capped at 3)
  hintList?: { key: string; arg: string }[]; // style 2: per-player hints, computed ONCE per round
  gaveUp: boolean; // gave up the CURRENT round (penalty applied; round proceeds)
  extraHintUsed: boolean; // the give-up popup's "try again + 1 hint" was used this round
  ready: boolean; // pressed "Understood" on the lobby briefing (start gate, user request 2026-12-29)
  waiting: boolean; // joined mid-game: sits in the waiting room until the NEXT round (user request 2026-12-29)
  participated: boolean; // took part in at least one round (scoreboard fairness, UX gate 2026-12-29)
  lastActionAt?: number; // ms of the last action (guess/hint/pick/mouse) — idle-kick anchor
  idleWarned: boolean; // the 1-minute idle warning was already sent for this idle spell
};

type Room = {
  code: string;
  phase: "lobby" | "countdown" | "picking" | "guessing" | "roundEnd";
  round: number;
  settings: Settings;
  players: Player[]; // every player who ever joined (left flagged)
  pool: unknown[];
  lastActivity: number; // ms timestamp of the last protocol message (abandoned-room TTL)
  pickCountdown?: boolean; // style 2: the all-picked countdown overlay is running (sprint item 8)
  target?: unknown;
  assignments?: Record<string, string>;
  hintList?: { key: string; arg: string }[]; // style 1: shared hints, computed ONCE per round
  // Last roundEnd broadcast payload (user report 2026-12-30): a player who reloads
  // WHILE the round-over / game-over window is up gets it back verbatim through the
  // rejoin resume snapshot, so the window stays until host/player acts.
  lastRoundEnd?: unknown;
  // Pending delayed round-end evaluation after a socket drop (ROUND_HOLD_ON_DISCONNECT_MS)
  roundEndCheck?: ReturnType<typeof setTimeout>;
};

const rooms = new Map<string, Room>();
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no O/0/I/1 (MP-PROTOCOL)
const MAX_PLAYERS = 8;
const MAX_HINTS = 3; // same cap as single-player (logic.js computeHints)
// Hint list size (sprint 2026-12-30 item 6): one FREE vague opening hint at round
// start (list[0], handed out automatically) + the normal cap of 3 bulb hints +
// one extra descriptor beyond the cap for the give-up popup's "try again + 1 hint".
const HINT_LIST_MAX = MAX_HINTS + 2;
// Reconnect grace (user request 2026-12-29): a dropped socket keeps the player's slot,
// score and round state for this long — refresh / browser-back lands back in the game.
// PROJ-071 (2026-12-30): raised 2 min -> 30 min so an accidental TAB CLOSE / browser
// restart also preserves room membership (the client's saved session token carries the
// matching ~30 min TTL). A disconnected player cannot stall the game forever: the
// round-end evaluation after a drop waits out ROUND_HOLD_ON_DISCONNECT_MS and then
// re-reads the live connection state (see scheduleRoundEndCheck).
// Tests shorten it via MP_RECONNECT_GRACE_MS (never set in production).
const RECONNECT_GRACE_MS = Number(process.env.MP_RECONNECT_GRACE_MS) > 0 ? Number(process.env.MP_RECONNECT_GRACE_MS) : 30 * 60_000;
// Abandoned-room TTL: a room with zero connected players for this long ends itself.
// Must be >= RECONNECT_GRACE_MS (PROJ-071): otherwise a fully disconnected room would
// end itself before the last player's 30-minute reconnect window expired.
const ROOM_IDLE_MS = 30 * 60_000;
// Round hold on disconnect (user report 2026-12-30): a refreshing player drops the
// socket for a few seconds; the OLD behaviour ended the round IMMEDIATELY when the
// dropped player was the last unsolved one — so the round "auto-finished" during the
// refresh and the player got no chance to answer after the auto-rejoin. The round-end
// evaluation is now DELAYED by this hold: rejoin in time and the round simply
// continues; stay gone and the round ends after the hold (the 30-min sweeper remains
// the backstop). Tests shorten it via MP_ROUND_HOLD_MS (never set in production).
const ROUND_HOLD_ON_DISCONNECT_MS = Number(process.env.MP_ROUND_HOLD_MS) > 0 ? Number(process.env.MP_ROUND_HOLD_MS) : 30_000;
// Pre-round countdown (user request 2026-12-29): 3-2-1-Begin before EVERY round.
// Tests shorten it via MP_COUNTDOWN_MS (never set in production).
const COUNTDOWN_MS = Number(process.env.MP_COUNTDOWN_MS) > 0 ? Number(process.env.MP_COUNTDOWN_MS) : 3000;
// Style-2 pick countdown (sprint 2026-12-30 item 8): once EVERY player has locked in
// a ship, the client shows "All players have chosen a vehicle / The game will begin
// in" (1.5 s) then 3-2-1-Begin! (1 s each) before the guessing round starts. The
// server waits the full 5.5 s so the client's "Begin!" is not cut off by roundStart.
// Tests shorten it via MP_PICK_COUNTDOWN_MS (never set in production).
const PICK_COUNTDOWN_MS = Number(process.env.MP_PICK_COUNTDOWN_MS) > 0 ? Number(process.env.MP_PICK_COUNTDOWN_MS) : 5500;
// Host kick gate (sprint 2026-12-30 item 10): the host's kick control in the
// inactivity list unlocks once a player has been idle for this long.
const KICK_IDLE_MS = 300_000;
// Idle kick (user request 2026-12-29, revised same day): a player in an active round
// who takes NO action (no guess/hint/pick/mouse activity) for IDLE_KICK_MS is removed;
// from IDLE_WARN_MS on they get a 1-minute on-screen warning first, and any activity
// ("activity" message, incl. mouse moves) resets the clock. Tests shorten both via
// MP_IDLE_KICK_MS / MP_IDLE_WARN_MS.
// IDLE_KICK_MS is 10 minutes (sprint 2026-12-30 item 10, raised from 5): the HOST
// gains a kick control for players idle ≥ KICK_IDLE_MS (5 min) via the inactivity
// list, so the automatic removal must fire LATER than that or the host control
// could never be used. Warning still arrives 1 minute before removal.
const IDLE_KICK_MS = Number(process.env.MP_IDLE_KICK_MS) > 0 ? Number(process.env.MP_IDLE_KICK_MS) : 600_000;
const IDLE_WARN_MS = Number(process.env.MP_IDLE_WARN_MS) > 0
  ? Number(process.env.MP_IDLE_WARN_MS)
  : Math.max(0, IDLE_KICK_MS - 60_000);
// Test-only escape hatch for the lobby briefing gate (the gate itself is covered by
// a dedicated test that runs against a server WITHOUT this flag; never set in prod).
const SKIP_READY_GATE = process.env.MP_SKIP_READY_GATE === "1";

const active = (r: Room) => r.players.filter((p) => !p.left && p.connected && !p.waiting);
const nicknameOk = (s: unknown): s is string =>
  typeof s === "string" && s.trim().length > 0 && s.trim().length <= 16;

function makeCode(): string {
  for (;;) {
    let c = "";
    for (let i = 0; i < 6; i++) c += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    if (!rooms.has(c)) return c;
  }
}

let logicPromise: Promise<any> | null = null;
function loadLogic(): Promise<any> {
  logicPromise ??= import(LOGIC_URL);
  return logicPromise;
}
let poolPromise: Promise<any[]> | null = null;
async function loadPool(settings: Settings): Promise<any[]> {
  const logic = await loadLogic();
  poolPromise ??= readFile(DATA_PATH, "utf8").then((t) => JSON.parse(t).entries as any[]);
  return logic.buildPool(await poolPromise, settings);
}

function send(ws: WebSocket, msg: unknown): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}
function broadcast(room: Room, msg: unknown, exceptId?: string): void {
  for (const p of room.players) {
    if (p.left || !p.connected || p.id === exceptId) continue;
    send(p.ws, msg);
  }
}
// Like broadcast() but SKIPS waiting-room joiners (user report 2026-12-29): a late
// joiner must stay in the waiting room until the NEXT round's beginRound, so they
// must not receive the current round's countdown/roundStart and jump into it.
function broadcastPlaying(room: Room, msg: unknown): void {
  for (const p of room.players) {
    if (p.left || !p.connected || p.waiting) continue;
    send(p.ws, msg);
  }
}
function roomState(r: Room) {
  return {
    code: r.code,
    phase: r.phase,
    round: r.round,
    rounds: r.settings.rounds,
    style: r.settings.style,
    hostId: r.players.find((p) => p.host)?.id ?? null,
    // Session filters the CLIENTS need for UI parity with single-player: manufacturer
    // search changes autocomplete, hints toggle the bulb button (user issue 3).
    // poolSize powers the "Pool: N" counter and the host's settings preview (issue 4).
    options: {
      mfrSearch: r.settings.mfrSearch,
      hints: r.settings.hints,
      ships: r.settings.ships,
      vehicles: r.settings.vehicles,
      includeUnreleased: r.settings.includeUnreleased,
      special: r.settings.special,
    },
    poolSize: r.pool.length,
    guessTimerSec: r.settings.guessTimerSec, // client draws the per-guess countdown (user request 2026-12-29)
    players: r.players.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      connected: p.connected && !p.left,
      left: p.left,
      wins: p.wins,
      guesses: p.guesses,
      hints: p.hintsUsed, // session bulb hints — the scoreboard's "g+h" notation (sprint item 5)
      timeMs: p.timeMs,
      solved: p.solved,
      gaveUp: p.gaveUp,
      extraHintUsed: p.extraHintUsed, // lets the client gray out the popup's "+1 hint" (user request 2026-12-28)
      ready: p.ready, // lobby briefing gate (user request 2026-12-29)
      waiting: p.waiting, // mid-game joiner sitting in the waiting room (user request 2026-12-29)
    })),
  };
}
function broadcastRoom(r: Room): void {
  broadcast(r, { t: "room", room: roomState(r) });
}
function error(ws: WebSocket, code: string, message: string): void {
  send(ws, { t: "error", code, message });
}
// Scoreboard ordered by the session rule: fewest total guesses first, then fastest
// total time ("whoever has less guesses at the top" — user request 2026-12-28).
// Sprint 2026-12-30 item 5: hints are tracked SEPARATELY from guesses (no more
// +1-guess inflation) and sort between guesses and time; clients render them as
// the "g+h" notation (5+2 = 5 guesses and 2 hints).
// Leavers sink to the bottom but keep their row (WR-045 req 10).
function scoreboard(r: Room) {
  return r.players
    .map((p) => ({
      playerId: p.id,
      nickname: p.nickname,
      wins: p.wins,
      guesses: p.guesses,
      hints: p.hintsUsed,
      timeMs: p.timeMs,
      left: p.left,
      participated: p.participated,
    }))
    .sort((a, b) => {
      if (a.left !== b.left) return a.left ? 1 : -1;
      // Never-participating joiners sit below every player who actually played
      // (UX gate 2026-12-29), but above nobody — leavers stay last.
      if (a.participated !== b.participated) return a.participated ? -1 : 1;
      if (a.guesses !== b.guesses) return a.guesses - b.guesses;
      if ((a.hints ?? 0) !== (b.hints ?? 0)) return (a.hints ?? 0) - (b.hints ?? 0);
      if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
      return a.nickname.localeCompare(b.nickname);
    });
}

// Minimal client-facing pool (id + names) so autocomplete and style-2 picks work
// without shipping full stat blocks on every broadcast (MP-PROTOCOL).
function minimalPool(r: Room) {
  return r.pool.map((e: any) => ({
    id: e.id,
    name: e.name,
    manufacturer: e.manufacturer,
    manufacturerCode: e.manufacturerCode,
  }));
}

// Derangement: nobody guesses their own pick (DEC-027 rule 3).
function derange(players: Player[], assignments: Record<string, string>): Record<string, string> {
  const ids = players.map((p) => p.id);
  const ships = players.map((p) => assignments[p.id]);
  for (let attempt = 0; attempt < 60; attempt++) {
    const shuffled = [...ships].sort(() => Math.random() - 0.5);
    if (shuffled.every((s, i) => s !== assignments[ids[i]])) {
      const out: Record<string, string> = {};
      ids.forEach((id, i) => (out[id] = shuffled[i]));
      return out;
    }
  }
  // Fallback when duplicate picks (allowed since user request 2026-12-29) make a
  // perfect self-avoiding arrangement impossible: greedy — give every player a ship
  // that is not their own pick while any such ship remains, otherwise the best left.
  const remaining = [...ships];
  const out: Record<string, string> = {};
  for (const p of players) {
    let idx = remaining.findIndex((s) => s !== assignments[p.id]);
    if (idx === -1) idx = 0;
    out[p.id] = remaining[idx];
    remaining.splice(idx, 1);
  }
  return out;
}

// A round ends when every active player has SOLVED it (unlimited guesses each —
// user request 2026-12-28). Previously "guessed once"; now "solved". Players who
// GAVE UP are out of the round too (they stay in the game for the next round).
function pendingSolvers(r: Room): Player[] {
  return active(r).filter((p) => !p.solved && !p.gaveUp);
}

function targetFor(r: Room, p: Player): unknown {
  return r.settings.style === 2 ? r.pool.find((e: any) => e.id === r.assignments?.[p.id]) : r.target;
}

function endRound(r: Room): void {
  r.phase = "roundEnd";
  const solvers = active(r).filter((p) => p.solved);
  // Round winner: fewest guesses this round; tie-break: fastest solve time.
  let winnerId: string | null = null;
  if (solvers.length) {
    const best = Math.min(...solvers.map((p) => p.roundGuesses));
    const tied = solvers.filter((p) => p.roundGuesses === best);
    const bestTime = Math.min(...tied.map((p) => p.solvedAt ?? 0));
    winnerId = tied.find((p) => (p.solvedAt ?? 0) === bestTime)?.id ?? null;
    if (winnerId) {
      const w = solvers.find((p) => p.id === winnerId);
      if (w) w.wins += 1;
    }
  }
  const rows = r.players
    .filter((p) => !p.left)
    .map((p) => ({
      playerId: p.id,
      shipId: p.guess ?? (r.assignments?.[p.id] ?? null),
      guesses: p.solved ? p.roundGuesses : null,
      hints: p.roundHints, // this round's bulb hints — "g+h" notation (sprint item 5)
      // Absolute solve time so clients can wait for EVERY player's last green-tile
      // animation before the final window (user request 2026-12-29)
      solvedAt: p.solved ? (p.solvedAt ?? null) : null,
      // Round time includes the +15 s hint costs (user request 2026-12-29)
      timeMs: p.solved ? Math.max(0, (p.solvedAt ?? 0) - (p.roundStart ?? 0)) + (p.hintTimeMs ?? 0) : null,
      won: p.id === winnerId,
      gaveUp: p.gaveUp,
    }))
    // Fewest guesses for the CURRENT round on top (user request 2026-12-28), same rule
    // as the scoreboard; unsolved rows sink to the bottom.
    .sort((a, b) => {
      if (a.guesses == null && b.guesses == null) return 0;
      if (a.guesses == null) return 1;
      if (b.guesses == null) return -1;
      if (a.guesses !== b.guesses) return a.guesses - b.guesses;
      return (a.timeMs ?? 0) - (b.timeMs ?? 0);
    });
  const final = r.round >= r.settings.rounds;
  const payload = { t: "roundEnd", round: r.round, final, finished: active(r).length, total: active(r).length, rows, scoreboard: scoreboard(r) };
  r.lastRoundEnd = payload; // reload-during-window restore (user report 2026-12-30)
  broadcast(r, payload);
  broadcastRoom(r);
}

async function startRound(r: Room): Promise<void> {
  r.round = 1;
  await beginRound(r);
}

async function beginRound(r: Room): Promise<void> {
  const logic = await loadLogic();
  r.pool = await loadPool(r.settings);
  if (!r.pool.length) {
    broadcast(r, { t: "error", code: "emptyPool", message: "No ships match the session filters" });
    return;
  }
  // Waiting-room joiners (user request 2026-12-29) take part from THIS round on.
  // Participation flag (UX gate 2026-12-29): a player who NEVER took part in a round
  // must not top the final scoreboard with 0 guesses while everyone else carries
  // give-up/timeout penalties — they sort to the bottom instead.
  for (const p of r.players) if (!p.left && p.connected && !p.waiting) p.participated = true;
  for (const p of r.players) p.waiting = false;
  // Star Citizen-themed countdown before EVERY round (user request 2026-12-29):
  // the client shows 3-2-1-Begin; the round's timers only start after it ends.
  r.phase = "countdown";
  broadcast(r, { t: "countdown", round: r.round, seconds: 3 });
  await new Promise((res) => setTimeout(res, COUNTDOWN_MS));
  const now = Date.now();
  for (const p of r.players) {
    p.solved = false;
    p.roundGuesses = 0;
    p.roundStart = now;
    p.lastGuessAt = now; // per-guess timer starts fresh each round
    p.lastActionAt = now; // idle-kick anchor starts fresh each round
    p.idleWarned = false;
    p.solvedAt = undefined;
    p.guess = undefined;
    p.pick = undefined;
    p.hintIdx = 0;
    p.guessedIds = new Set();
    p.history = [];
    p.hintTimeMs = 0; // fresh hint-cost budget each round
    p.roundHints = 0; // fresh bulb-hint counter each round (sprint item 5)
    p.openingHint = null; // fresh free opening hint each round (sprint item 6)
    p.gaveUp = false;
    p.extraHintUsed = false;
  }
  r.assignments = undefined;
  r.hintList = undefined;
  r.lastRoundEnd = undefined; // the previous round's window must not resurrect on reload
  if (r.settings.style === 1) {
    // Test/QA hook: MP_TEST_TARGET_ID forces a deterministic target so automated
    // clients (and manual browser QA) know the answer without any production leak —
    // the env var is never set on the hosted instance.
    const forced = process.env.MP_TEST_TARGET_ID;
    r.target = (forced && r.pool.find((e: any) => e.id === forced)) || logic.pickTarget(r.pool, null);
    // Hints are computed ONCE per round from the shared target (user request
    // 2026-12-28): every player then receives the IDENTICAL sequence, and no hint
    // can repeat (the old per-request re-shuffle could hand out duplicates). The
    // list holds one extra descriptor beyond the cap for the give-up popup's
    // "try again + 1 hint" reward (user request 2026-12-28).
    r.hintList = logic.computeHints(r.target, Math.random, HINT_LIST_MAX);
    r.phase = "guessing";
    broadcastPlaying(r, { t: "roundStart", round: r.round, rounds: r.settings.rounds, guessTimerSec: r.settings.guessTimerSec, assignments: null, pool: minimalPool(r), poolSize: r.pool.length, options: roomState(r).options });
    sendOpeningHints(r); // free vague opening hint for every player (sprint item 6)
    broadcastRoom(r); // keep clients' phase/roster state fresh (e.g. after a restart)
  } else {
    // Picking phase: clients react to the room broadcast (phase === "picking");
    // roomState already carries poolSize + options for the head counters.
    r.phase = "picking";
    // The pick dropdown must offer THIS round's pool (user report 2026-12-30 item 4):
    // after a restart with changed settings the clients' pool was still the previous
    // game's (roundStart only arrives AFTER picking), so old entries were pickable
    // and failed with "Ship not in session pool".
    broadcast(r, { t: "pool", pool: minimalPool(r) });
    broadcastRoom(r);
  }
}

function maybeEndRound(r: Room): void {
  if (r.phase === "guessing" && pendingSolvers(r).length === 0) endRound(r);
}

// Delayed round-end evaluation after a socket drop (user report 2026-12-30): one
// pending timer per room; when it fires it re-reads the LIVE connection state, so a
// player who rejoined within the hold cancels the end implicitly (they are pending
// solvers again) while a truly gone player still releases the round after the hold.
function scheduleRoundEndCheck(r: Room): void {
  if (r.roundEndCheck) return;
  r.roundEndCheck = setTimeout(() => {
    r.roundEndCheck = undefined;
    if (rooms.has(r.code)) maybeEndRound(r);
  }, ROUND_HOLD_ON_DISCONNECT_MS);
}

// Any action (guess, hint, pick, give-up, mouse move) resets the idle clock and
// cancels a pending idle warning (user request 2026-12-29).
function touch(p: Player): void {
  p.lastActionAt = Date.now();
  p.idleWarned = false;
}

// Free opening hint (sprint 2026-12-30 item 6): every player is handed ONE free,
// intentionally vague hint for their first guess the moment the round begins. It is
// list[0] of the once-per-round hint list (already vague by design), so the bulb
// hints continue with list[1..] and nothing repeats. The hint costs nothing: no
// extra guess, no time penalty. Sent per player (style 2 gives everyone a target
// of their own); delivered even when the session's hints option is off — the bulb
// toggle controls the PAID hints, this one is a freebie.
function sendOpeningHints(r: Room): void {
  for (const p of active(r)) {
    const all = r.settings.style === 2 ? (p.hintList ?? []) : (r.hintList ?? []);
    const h = all[0];
    if (!h) continue;
    p.hintIdx = Math.max(p.hintIdx, 1); // the bulb continues after the free hint
    p.openingHint = h;
    send(p.ws, { t: "openingHint", revealed: h });
  }
}

async function maybeAssignStyle2(r: Room): Promise<void> {
  if (r.phase !== "picking") return;
  const need = active(r).filter((p) => !p.pick);
  if (need.length) return;
  // All ships locked in (sprint 2026-12-30 item 8): full-screen countdown overlay
  // ("All players have chosen a vehicle / The game will begin in" 1.5 s, then
  // 3-2-1-Begin! 1 s each) BEFORE the guessing round starts. The flag keeps a
  // second pick/room message from re-triggering the countdown mid-flight AND from
  // jumping the assignment ahead of it.
  if (r.pickCountdown) return; // countdown in flight — assignment runs when it ends
  r.pickCountdown = true;
  broadcast(r, { t: "pickCountdown" });
  await new Promise((res) => setTimeout(res, PICK_COUNTDOWN_MS));
  r.pickCountdown = false;
  if (r.phase !== "picking") return; // room ended / changed during the countdown
  // Re-check: someone may have dropped (or a waiting joiner became active) while
  // the overlay ran — only proceed while EVERY active player still has a pick.
  if (active(r).some((p) => !p.pick)) return;
  const logic = await loadLogic();
  const picks: Record<string, string> = {};
  for (const p of active(r)) picks[p.id] = p.pick as string;
  r.assignments = derange(active(r), picks);
  // Style 2 giver attribution (user request 2026-12-29): the derange step loses the
  // picker→target pairing, so recompute it here — "your ship came from <giver>".
  const givers: Record<string, string> = {};
  for (const p of active(r)) {
    const g = active(r).find((q) => picks[q.id] === r.assignments?.[p.id]);
    if (g) givers[p.id] = g.id;
  }
  // Style 2: every player has their OWN target, so hints are computed once per round
  // per player (same guarantee: identical to themselves across requests, no repeats).
  // One extra descriptor beyond the cap backs the give-up popup's +1 hint reward.
  for (const p of active(r)) p.hintList = logic.computeHints(targetFor(r, p), Math.random, HINT_LIST_MAX);
  r.phase = "guessing";
  // broadcastPlaying: waiting-room joiners stay out of THIS round (user report 2026-12-29)
  broadcastPlaying(r, { t: "roundStart", round: r.round, rounds: r.settings.rounds, guessTimerSec: r.settings.guessTimerSec, assignments: r.assignments, givers, pool: minimalPool(r), poolSize: r.pool.length, options: roomState(r).options });
  sendOpeningHints(r); // free vague opening hint for every player (sprint item 6)
}

async function handleMessage(ws: WebSocket, msg: any, conn: { player?: Player; room?: Room }): Promise<void> {
  const t = msg?.t;
  if (conn.room) conn.room.lastActivity = Date.now(); // abandoned-room TTL anchor
  if (conn.player && conn.room) {
    const r = conn.room;
    const me = conn.player;
    switch (t) {
      case "pick": {
        if (r.phase !== "picking" || r.settings.style !== 2) return error(ws, "badPhase", "Not picking");
        if (!r.pool.some((e: any) => e.id === msg.shipId)) return error(ws, "badShip", "Ship not in session pool");
        // Duplicate picks are ALLOWED (user request 2026-12-29, supersedes the
        // first-come-first-served guard): any player may pick any ship, even one
        // already picked. derange() spreads the pick multiset over the players and
        // avoids self-picks where a valid arrangement exists.
        me.pick = msg.shipId;
        touch(me);
        await maybeAssignStyle2(r);
        return;
      }
      case "guess": {
        if (r.phase !== "guessing") return error(ws, "badPhase", "Not guessing");
        if (me.solved) return error(ws, "alreadySolved", "Already solved this round");
        const guessEntry = r.pool.find((e: any) => e.id === msg.shipId);
        if (!guessEntry) return error(ws, "badShip", "Ship not in session pool");
        // Duplicate guesses don't count (single-player parity: SP blocks them too)
        if (me.guessedIds.has(msg.shipId)) return error(ws, "alreadyGuessed", "Already guessed that ship");
        const logic = await loadLogic();
        const target = targetFor(r, me);
        const fb = logic.compareGuess(guessEntry, target);
        // The feedback cell bundle is built ONCE and reused for the history snapshot
        // (compareGuess returns individual fields, not a cols object — the resume
        // path needs the exact same shape the live feedback message carries).
        const colsOut = {
          ship: fb.ship,
          manufacturer: fb.manufacturer,
          roles: fb.roles,
          length: fb.length,
          cost: fb.cost,
          cargo: fb.cargo,
          crew: fb.crew,
          year: fb.year,
        };
        me.guessedIds.add(msg.shipId);
        me.guess = msg.shipId;
        me.guesses += 1; // session total (scoreboard)
        me.roundGuesses += 1; // this round (round scoring)
        me.lastGuessAt = Date.now(); // per-guess timer anchor (user request 2026-12-29)
        touch(me); // idle-kick anchor (user request 2026-12-29)
        me.history.push({ shipId: msg.shipId, cols: colsOut }); // reconnect resume snapshot
        if (fb.won) {
          me.solved = true;
          me.solvedAt = Date.now();
          // Solving counts as the last activity: a player waiting in the Round-Over
          // window is exempt from the idle-kick timer (sprint 2026-12-30 item 4 —
          // the sweeper already skips solved players; this makes the exemption
          // explicit and re-anchors the clock for the waiting phase).
          touch(me);
          // Session total solve time (scoreboard tie-break: fastest overall wins),
          // including this round's +15 s hint costs (user request 2026-12-29).
          me.timeMs += Math.max(0, me.solvedAt - (me.roundStart ?? me.solvedAt)) + (me.hintTimeMs ?? 0);
          // Solvers-so-far snapshot (user request 2026-12-28): the round-over window
          // opens PER PLAYER right after their solve, so solved players need the
          // current result list + finished counter. Sent to SOLVED players only —
          // players still guessing never receive other players' rows (anti-cheat).
          const solvers = active(r).filter((p) => p.solved);
          const solversMsg = {
            t: "solversState",
            round: r.round,
            finished: solvers.length,
            total: active(r).length,
            rows: solvers
              .map((p) => ({
                playerId: p.id,
                shipId: p.guess ?? null,
                guesses: p.roundGuesses,
                hints: p.roundHints, // "g+h" notation (sprint item 5)
                timeMs: Math.max(0, (p.solvedAt ?? 0) - (p.roundStart ?? 0)) + (p.hintTimeMs ?? 0),
              }))
              .sort((a, b) => a.guesses - b.guesses || a.timeMs - b.timeMs),
          };
          for (const p of solvers) send(p.ws, solversMsg);
        }
        send(ws, {
          t: "feedback",
          shipId: msg.shipId,
          guesses: me.roundGuesses, // this round's count, like single-player's counter
          won: fb.won,
          entry: guessEntry, // full dataset entry so the client can render the row
          cols: colsOut,
        });
        broadcast(r, { t: "progress", finished: active(r).length - pendingSolvers(r).length, total: active(r).length });
        broadcastRoom(r); // live scoreboard/solved state for everyone
        maybeEndRound(r);
        return;
      }
      case "hint": {
        // Hints come from the list computed ONCE at round start (no duplicates, and
        // identical for every player when everyone guesses the same target).
        if (r.phase !== "guessing") return error(ws, "badPhase", "Not guessing");
        if (!r.settings.hints) return error(ws, "hintsOff", "Hints are disabled for this session");
        const all = r.settings.style === 2 ? (me.hintList ?? []) : (r.hintList ?? []);
        // hintIdx starts at 1 (the free opening hint took list[0] — sprint item 6),
        // so the cap allows MAX_HINTS bulb hints beyond it (list has MAX_HINTS + 2).
        if (me.hintIdx >= Math.min(MAX_HINTS + 1, all.length))
          return send(ws, { t: "hint", done: true, revealed: null });
        const h = all[me.hintIdx++];
        // Hint accounting (sprint 2026-12-30 item 5): hints NO LONGER inflate the
        // guess counters — they are tracked separately and shown as the "g+h"
        // notation (5+2 = 5 guesses and 2 hints). The +15 s time cost stays.
        // (The give-up popup's reward hint stays free, as before.)
        me.hintsUsed += 1;
        me.roundHints += 1;
        me.hintTimeMs += 15_000;
        me.lastGuessAt = Date.now(); // a hint counts as progress on the per-guess timer
        return send(ws, { t: "hint", done: false, revealed: h, guesses: me.roundGuesses, hints: me.roundHints });
      }
      case "activity": {
        // Mouse moves / key presses while the idle warning is up reset the clock
        // (user request 2026-12-29). Throttled client-side; no broadcast needed.
        touch(me);
        return;
      }
      case "giveUpChoice": {
        // Button 1 of the give-up popup (user request 2026-12-28): "give it another
        // try with 1 extra hint" — reveals the next unrevealed hint from the once-
        // per-round list (the list holds one extra descriptor beyond the normal cap).
        // Once per round per player; works even when the session hints option is off.
        if (r.phase !== "guessing") return error(ws, "badPhase", "Not guessing");
        if (me.solved || me.gaveUp) return error(ws, "roundOver", "Round already over for you");
        if (me.extraHintUsed) return send(ws, { t: "hint", done: true, revealed: null });
        me.extraHintUsed = true;
        const all = r.settings.style === 2 ? (me.hintList ?? []) : (r.hintList ?? []);
        if (me.hintIdx >= all.length) return send(ws, { t: "hint", done: true, revealed: null });
        const h = all[me.hintIdx++];
        return send(ws, { t: "hint", done: false, revealed: h });
      }
      case "giveUp": {
        // Button 2 of the give-up popup (user request 2026-12-28): forfeit THIS round
        // only — no round win — with a penalty on the session totals (scoreboard order
        // + tie-break). The player stays in the game for the next round. The round
        // proceeds without them (pendingSolvers excludes gave-up players), so the
        // others can still finish. Penalty reduced to +5 guesses / +3 minutes
        // (sprint 2026-12-30 item 7, from +10 / +5).
        if (r.phase !== "guessing") return error(ws, "badPhase", "Not guessing");
        if (me.solved || me.gaveUp) return error(ws, "roundOver", "Round already over for you");
        me.gaveUp = true;
        touch(me);
        me.guesses += 5; // penalty on the session total (scoreboard order)
        me.timeMs += 3 * 60 * 1000; // +3 minutes on the session total (tie-break)
        broadcast(r, { t: "progress", finished: active(r).length - pendingSolvers(r).length, total: active(r).length });
        broadcastRoom(r);
        maybeEndRound(r);
        return;
      }
      case "kick": {
        if (!me.host) return error(ws, "notHost", "Host only");
        const victim = r.players.find((p) => p.id === msg.playerId);
        if (!victim || victim.left || victim.host) return error(ws, "badKick", "Cannot kick that player");
        // PRIVATE to the victim only (user report 2026-12-29): broadcasting "kicked"
        // made EVERY client run its kicked-handler and dump the whole room (including
        // the host) onto the join screen. The room learns about it via playerLeft.
        send(victim.ws, { t: "kicked", playerId: victim.id, reason: "host" });
        victim.ws.close();
        if (r.phase === "lobby") {
          // Lobby (room-start) kick: same silent removal as a lobby leave (sprint
          // 2026-12-30 item 1) — no "<name> left" toast, no "(left)" row.
          markLeft(r, victim);
          return;
        }
        victim.left = true;
        victim.connected = false;
        // A kick also reads as "<name> left the game" for the remaining players (user request 2026-12-28)
        broadcast(r, { t: "playerLeft", playerId: victim.id, nickname: victim.nickname });
        broadcastRoom(r);
        maybeEndRound(r);
        return;
      }
      case "ping": {
        // Host-only nudge from the inactivity list (user report 2026-12-30 item 2):
        // the target gets a toast; nothing else changes on their side.
        if (!me.host) return error(ws, "notHost", "Host only");
        const target = r.players.find((p) => p.id === msg.playerId);
        if (!target || target.left || !target.connected || target.id === me.id)
          return error(ws, "badPing", "Cannot ping that player");
        return send(target.ws, { t: "ping", fromNickname: me.nickname });
      }
      case "nextRound": {
        if (!me.host) return error(ws, "notHost", "Host only");
        if (r.phase !== "roundEnd") return error(ws, "badPhase", "Round not finished");
        if (r.round >= r.settings.rounds) return endSession(r, "roundsDone");
        r.round += 1;
        await beginRound(r);
        return;
      }
      case "restart": {
        // Host-only restart from the FINAL round-end window (user request 2026-12-28):
        // same room, same players, scores wiped, back to round 1. Since 2026-12-29 the
        // host may also carry NEW settings (edit-before-restart, user request 2026-12-29).
        if (!me.host) return error(ws, "notHost", "Host only");
        if (r.phase !== "roundEnd") return error(ws, "badPhase", "Round not finished");
        if (msg.settings) {
          const s = msg.settings;
          if (!s.ships && !s.vehicles) return error(ws, "badFilter", "Pick at least one type");
          const rounds = Number(s.rounds);
          if (!Number.isInteger(rounds) || rounds < 1 || rounds > 20) return error(ws, "badRounds", "Rounds 1-20");
          r.settings = {
            ships: Boolean(s.ships),
            vehicles: Boolean(s.vehicles),
            includeUnreleased: Boolean(s.includeUnreleased),
            mfrSearch: Boolean(s.mfrSearch),
            hints: Boolean(s.hints),
            special: Boolean(s.special),
            rounds,
            style: s.style === 2 ? 2 : 1,
            guessTimerSec: Math.min(600, Math.max(0, Math.round(Number(s.guessTimerSec) || 0))),
          };
          // Everyone is told the settings changed and where to look (user request 2026-12-29)
          broadcast(r, { t: "settingsChanged" });
        }
        for (const p of r.players) {
          p.wins = 0;
          p.guesses = 0;
          p.hintsUsed = 0; // scoreboard "g+h" notation starts fresh (sprint item 5)
          p.timeMs = 0;
        }
        broadcast(r, { t: "restarted" });
        r.round = 0;
        await startRound(r);
        return;
      }
      case "stop": {
        if (!me.host) return error(ws, "notHost", "Host only");
        await endSession(r, "hostStopped");
        return;
      }
      case "leave": {
        markLeft(r, me);
        return;
      }
      case "start": {
        if (!me.host) return error(ws, "notHost", "Host only");
        if (r.phase !== "lobby") return error(ws, "badPhase", "Already started");
        if (active(r).length < 2) return error(ws, "tooFew", "Need at least 2 players");
        // Briefing gate (user request 2026-12-29): the game starts once EVERY player
        // has confirmed they understood the rules/settings.
        if (!SKIP_READY_GATE && active(r).some((p) => !p.ready)) return error(ws, "notReady", "Waiting for the other players to understand");
        await startRound(r);
        return;
      }
      case "ready": {
        // "Understood" on the lobby briefing (user request 2026-12-29)
        me.ready = true;
        broadcastRoom(r);
        return;
      }
      default:
        return error(ws, "unknown", `Unknown message ${String(t)}`);
    }
  }
  // Pre-connection messages
  switch (t) {
    case "create": {
      const s = msg.settings ?? {};
      if (!nicknameOk(msg.nickname)) return error(ws, "badNickname", "Nickname required (1-16 chars)");
      if (!s.ships && !s.vehicles) return error(ws, "badFilter", "Pick at least one type");
      const rounds = Number(s.rounds);
      if (!Number.isInteger(rounds) || rounds < 1 || rounds > 20) return error(ws, "badRounds", "Rounds 1-20");
      const style = s.style === 2 ? 2 : 1;
      const settings: Settings = {
        ships: Boolean(s.ships),
        vehicles: Boolean(s.vehicles),
        includeUnreleased: Boolean(s.includeUnreleased),
        mfrSearch: Boolean(s.mfrSearch),
        hints: Boolean(s.hints),
        special: Boolean(s.special),
        rounds,
        style,
        guessTimerSec: Math.min(600, Math.max(0, Math.round(Number(s.guessTimerSec) || 0))),
      };
      const code = makeCode();
      const room: Room = { code, phase: "lobby", round: 0, settings, players: [], pool: [], lastActivity: Date.now() };
      const player: Player = {
        id: randomUUID(),
        ws,
        token: randomUUID(),
        nickname: msg.nickname.trim(),
        host: true,
        connected: true,
        left: false,
        wins: 0,
        guesses: 0,
        timeMs: 0,
        solved: false,
        roundGuesses: 0,
        hintIdx: 0,
        guessedIds: new Set(),
        history: [],
        hintTimeMs: 0,
        hintsUsed: 0,
        roundHints: 0,
        openingHint: null,
        gaveUp: false,
        extraHintUsed: false,
        ready: false,
        waiting: false,
        participated: false,
        idleWarned: false,
      };
      room.players.push(player);
      rooms.set(code, room);
      conn.player = player;
      conn.room = room;
      room.pool = await loadPool(room.settings);
      send(ws, { t: "joined", playerId: player.id, code, token: player.token, pool: minimalPool(room), poolSize: room.pool.length });
      broadcastRoom(room);
      return;
    }
    case "join": {
      const room = rooms.get(String(msg.code ?? "").toUpperCase());
      if (!room) return error(ws, "noRoom", "Room not found");
      if (!nicknameOk(msg.nickname)) return error(ws, "badNickname", "Nickname required (1-16 chars)");
      if (room.players.filter((p) => !p.left && p.connected).length >= MAX_PLAYERS)
        return error(ws, "full", "Room is full (8 players)");
      // Mid-game joiners no longer get rejected (user request 2026-12-29): they sit
      // in the waiting room (with music) and take part from the NEXT round. The
      // waiting flag keeps them out of active() until beginRound clears it.
      const midGameJoin = room.phase === "picking" || room.phase === "guessing" || room.phase === "countdown";
      const player: Player = {
        id: randomUUID(),
        ws,
        token: randomUUID(),
        nickname: msg.nickname.trim(),
        host: false,
        connected: true,
        left: false,
        wins: 0,
        guesses: 0,
        timeMs: 0,
        solved: false,
        roundGuesses: 0,
        hintIdx: 0,
        guessedIds: new Set(),
        history: [],
        hintTimeMs: 0,
        hintsUsed: 0,
        roundHints: 0,
        openingHint: null,
        gaveUp: false,
        extraHintUsed: false,
        ready: midGameJoin, // already in the game — no briefing gate for waiting joiners
        waiting: midGameJoin,
        participated: false,
        idleWarned: false,
      };
      room.players.push(player);
      conn.player = player;
      conn.room = room;
      send(ws, { t: "joined", playerId: player.id, code: room.code, token: player.token, pool: minimalPool(room), poolSize: room.pool.length });
      // "<name> joined the game" toast for everyone when someone joins MID-GAME
      // (user request 2026-12-29); lobby joins are already visible in the player list.
      if (midGameJoin) broadcast(room, { t: "playerJoined", playerId: player.id, nickname: player.nickname });
      broadcastRoom(room);
      return;
    }
    case "rejoin": {
      // Accidental-disconnect recovery (user request 2026-12-29): the client kept
      // {code, playerId, token} in localStorage (~30 min TTL, PROJ-071) and reconnects
      // with it after a refresh / browser-back / dropped socket — or a whole tab close /
      // browser restart inside the grace window. The player's slot, score and current
      // round state survived the disconnect (see the ws close handler); this swaps in
      // the new socket and hands back a resume snapshot so the board rebuilds.
      const room = rooms.get(String(msg.code ?? "").toUpperCase());
      if (!room) return error(ws, "noRoom", "Room not found");
      const p = room.players.find((x) => x.id === msg.playerId);
      if (!p || p.token !== msg.token) return error(ws, "badToken", "Rejoin failed");
      if (p.left) return error(ws, "gone", "That session has ended");
      try { p.ws.close(); } catch { /* old socket is gone anyway */ }
      p.ws = ws;
      p.connected = true;
      p.disconnectedAt = undefined;
      // Fresh idle/timer anchor on resume (user request 2026-12-29): a player who was
      // away must not be idle-kicked the moment they come back.
      p.lastGuessAt = Date.now();
      touch(p);
      conn.player = p;
      conn.room = room;
      send(ws, {
        t: "joined", playerId: p.id, code: room.code, token: p.token, reconnected: true,
        pool: minimalPool(room), poolSize: room.pool.length,
        resume: {
          phase: room.phase,
          round: room.round,
          guesses: p.roundGuesses,
          hints: p.roundHints, // "g+h" notation survives a refresh (sprint item 5)
          solved: p.solved,
          gaveUp: p.gaveUp,
          pick: p.pick ?? null,
          hintIdx: p.hintIdx,
          openingHint: p.openingHint ?? null, // the free opening hint is restored too (sprint item 6)
          history: p.history,
          // Live counters so the resume rebuilds "Players Finished: x/y" exactly
          // (user report 2026-12-29: it showed 0/0 after a refresh)
          finished: active(room).length - pendingSolvers(room).length,
          total: active(room).length,
          // Reload WHILE the round-over / game-over window is up (user report
          // 2026-12-30): the cached roundEnd payload re-opens the window verbatim so
          // it stays until the host/player acts (Next round / Leave / Restart / Stop).
          lastRoundEnd: room.phase === "roundEnd" ? (room.lastRoundEnd ?? null) : null,
          // Solved mid-round reload: the per-player round-over window (personal mode)
          // needs the solvers-so-far snapshot the server normally pushes on solve —
          // same shape as the live solversState message (solved players only).
          solvers: p.solved
            ? {
                round: room.round,
                finished: active(room).filter((x) => x.solved).length,
                total: active(room).length,
                rows: active(room)
                  .filter((x) => x.solved)
                  .map((x) => ({
                    playerId: x.id,
                    shipId: x.guess ?? null,
                    guesses: x.roundGuesses,
                    hints: x.roundHints,
                    timeMs: Math.max(0, (x.solvedAt ?? 0) - (x.roundStart ?? 0)) + (x.hintTimeMs ?? 0),
                  }))
                  .sort((a, b) => a.guesses - b.guesses || a.timeMs - b.timeMs),
              }
            : null,
        },
      });
      broadcastRoom(room);
      return;
    }
    case "start": {
      if (!conn.player || !conn.room) return error(ws, "noRoom", "Create or join first");
      const r = conn.room;
      if (!conn.player.host) return error(ws, "notHost", "Host only");
      if (r.phase !== "lobby") return error(ws, "badPhase", "Already started");
      if (active(r).length < 2) return error(ws, "tooFew", "Need at least 2 players");
      if (!SKIP_READY_GATE && active(r).some((p) => !p.ready)) return error(ws, "notReady", "Waiting for the other players to understand");
      await startRound(r);
      return;
    }
    default:
      return error(ws, "unknown", `Unknown message ${String(t)}`);
    }
}

function markLeft(r: Room, p: Player): void {
  if (p.left) return;
  // LOBBY (room-start area) leavers are removed SILENTLY (sprint 2026-12-30 item 1):
  // no "<name> left the game" toast and no "(left)" row on the player list /
  // scoreboards — the player simply disappears from the pre-game room. Host
  // promotion still happens when the lobby host leaves, so the room can start.
  if (r.phase === "lobby") {
    p.left = true;
    p.connected = false;
    const wasHost = p.host;
    p.host = false;
    const idx = r.players.indexOf(p);
    if (idx >= 0) r.players.splice(idx, 1);
    broadcastRoom(r);
    if (wasHost) handleHostGone(r);
    else if (!r.players.some((q) => !q.left && q.connected)) void endSession(r, "allLeft");
    return;
  }
  p.left = true;
  p.connected = false;
  // A leaver is no longer the host — without this, roomState.hostId would keep
  // pointing at the gone host after a promotion and the new host's client
  // (mpIsHost) would never show the host controls.
  const wasHost = p.host;
  p.host = false;
  // A leaver who had not solved yet can no longer hold the round open.
  // "<name> left the game" toast for everyone still in the room (user request 2026-12-28).
  broadcast(r, { t: "playerLeft", playerId: p.id, nickname: p.nickname });
  broadcast(r, { t: "room", room: roomState(r) });
  maybeEndRound(r);
  if (wasHost) handleHostGone(r, p.nickname);
  else if (active(r).length === 0) void endSession(r, "allLeft");
}

// Host-leave rules (user request 2026-12-28):
//  - game OVER (the final round-end window is up): the session ends for everyone,
//  - game RUNNING (lobby, picking, guessing, or a non-final round-end): the next
//    remaining player is promoted to host so the game can continue.
function handleHostGone(r: Room, leftNickname?: string): void {
  if (r.phase === "roundEnd" && r.round >= r.settings.rounds) {
    void endSession(r, "hostLeft");
    return;
  }
  const next = r.players.find((p) => !p.left && p.connected && !p.host);
  if (next) {
    next.host = true;
    // leftNickname lets every remaining client tell the room WHO left and WHO
    // took over (user request 2026-12-29) — they can then restart or stop.
    broadcast(r, { t: "promoted", playerId: next.id, leftNickname: leftNickname ?? null });
    broadcastRoom(r);
  } else {
    void endSession(r, "allLeft");
  }
}

async function endSession(r: Room, reason: string): Promise<void> {
  broadcast(r, { t: "sessionEnd", reason, scoreboard: scoreboard(r) });
  for (const p of r.players) if (!p.left) p.ws.close();
  rooms.delete(r.code);
}

/** Attach the multiplayer layer to the static HTTP server (DEC-028: one process). */
export function attachMultiplayer(server: Server): void {
  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    void req;
    const conn: { player?: Player; room?: Room } = {};
    (ws as any)._alive = true;
    ws.on("pong", () => { (ws as any)._alive = true; });
    ws.on("message", (data) => {
      let msg: any;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return error(ws, "badJson", "Expected JSON");
      }
      handleMessage(ws, msg, conn).catch((e) => {
        console.error("[mp] handler error:", e);
        error(ws, "internal", "Server error");
      });
    });
    ws.on("close", () => {
      if (!conn.player || !conn.room) return;
      const r = conn.room;
      const p = conn.player;
      if (!r.players.includes(p) || p.left) return;
      if (p.ws !== ws) return; // a rejoin already swapped in a newer socket — ignore the stale close
      // Dropped socket: HOLD the slot for the reconnect grace period (user request
      // 2026-12-29) instead of leaving immediately — refresh / browser-back / signal
      // loss can rejoin and continue the current game. The sweeper below turns an
      // expired grace into a real leave (host promotion / all-left end).
      if (p.connected) {
        p.connected = false;
        p.disconnectedAt = Date.now();
        broadcastRoom(r);
        // NOT maybeEndRound here (user report 2026-12-30): ending the round the
        // moment a socket drops stole the answer chance of a player who merely
        // refreshes. The evaluation waits out the disconnect hold and re-reads the
        // live state, so a rejoin resumes the same round and a real leave still
        // releases it after the hold.
        scheduleRoundEndCheck(r);
      }
    });
  });

  // Heartbeat (stale-room repro 2026-12-29): dead sockets (device sleep, signal loss)
  // never emit close on their own — ping every 30 s and terminate anything that
  // missed a pong, so rooms actually die when players vanish.
  setInterval(() => {
    for (const ws of wss.clients) {
      if ((ws as any)._alive === false) {
        (ws as any)._alive = true;
        try { ws.terminate(); } catch { /* ignore */ }
        continue;
      }
      (ws as any)._alive = false;
      try { ws.ping(); } catch { /* ignore */ }
    }
  }, 30_000);

  // Sweeper: (1) expired reconnect grace -> real leave (host-leave rules run there);
  // (2) abandoned rooms — nobody connected and quiet for ROOM_IDLE_MS — end themselves;
  // (3) idle-kick (user request 2026-12-29): a player who takes NO action at all
  // (no guess in a guessing round, no pick in a picking round) for IDLE_KICK_MS is
  // removed from the game — they would otherwise hold the round open forever.
  // 1 s tick so a shortened test grace (MP_RECONNECT_GRACE_MS) is honoured quickly.
  setInterval(() => {
    const now = Date.now();
    for (const r of [...rooms.values()]) {
      for (const p of [...r.players]) {
        if (!p.left && !p.connected && p.disconnectedAt && now - p.disconnectedAt > RECONNECT_GRACE_MS) markLeft(r, p);
      }
      if (!rooms.has(r.code)) continue;
      // Idle kick + warning (user request 2026-12-29): only players IN an active
      // round; warning at IDLE_WARN_MS, removal at IDLE_KICK_MS; any activity
      // (guess/hint/pick/activity message) resets the clock via touch().
      if (r.phase === "guessing" || r.phase === "picking") {
        for (const p of [...r.players]) {
          if (p.left || !p.connected || p.waiting || p.solved || p.gaveUp) continue;
          if (r.phase === "picking" && p.pick) continue; // picked = acted
          const idle = now - (p.lastActionAt ?? p.roundStart ?? now);
          if (idle >= IDLE_KICK_MS) {
            send(p.ws, { t: "kicked", playerId: p.id, reason: "idle" });
            try { p.ws.close(); } catch { /* ignore */ }
            markLeft(r, p);
          } else if (idle >= IDLE_WARN_MS && !p.idleWarned) {
            p.idleWarned = true;
            send(p.ws, { t: "idleWarning", secondsLeft: Math.max(1, Math.ceil((IDLE_KICK_MS - idle) / 1000)) });
          }
        }
      }
      const anyConnected = r.players.some((p) => !p.left && p.connected);
      if (!anyConnected && now - (r.lastActivity ?? now) > ROOM_IDLE_MS) void endSession(r, "idle");
      // Inactivity list feed (sprint 2026-12-30 item 10): the HOST receives every
      // connected player's current idle duration once per second and renders it in
      // the inactivity modal; the kick control there unlocks at KICK_IDLE_MS (5 min).
      // Never sent to non-host clients.
      const host = r.players.find((p) => p.host && !p.left && p.connected);
      if (host) {
        send(host.ws, {
          t: "idleState",
          kickAfterMs: KICK_IDLE_MS,
          players: r.players
            .filter((p) => !p.left && p.connected)
            .map((p) => ({
              playerId: p.id,
              idleMs: Math.max(0, now - (p.lastActionAt ?? p.roundStart ?? now)),
              exempt: p.solved || p.gaveUp || p.waiting, // round-over waiters / give-ups are not idle-kick targets
            })),
        });
      }
    }
  }, 1000);

  // Per-guess timer (user request 2026-12-29): host option guessTimerSec (0 = off).
  // On timeout: +1 guess on the player's totals, timer resets, round continues.
  setInterval(() => {
    const now = Date.now();
    for (const r of [...rooms.values()]) {
      const sec = r.settings.guessTimerSec;
      if (r.phase !== "guessing" || sec <= 0) continue;
      for (const p of active(r)) {
        if (p.solved || p.gaveUp) continue;
        const anchor = p.lastGuessAt ?? p.roundStart ?? now;
        if (now - anchor >= sec * 1000) {
          p.guesses += 1;
          p.roundGuesses += 1;
          p.lastGuessAt = now;
          broadcast(r, { t: "guessTimeout", playerId: p.id, roundGuesses: p.roundGuesses, sessionGuesses: p.guesses });
          broadcastRoom(r);
        }
      }
    }
  }, 1000);
}

