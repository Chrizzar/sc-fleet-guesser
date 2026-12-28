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
const DATA_PATH = fileURLToPath(new URL("../data/ships.json", import.meta.url));

type Settings = {
  ships: boolean;
  vehicles: boolean;
  includeUnreleased: boolean;
  mfrSearch: boolean;
  hints: boolean;
  special: boolean;
  rounds: number;
  style: 1 | 2;
};

type Player = {
  id: string;
  ws: WebSocket;
  nickname: string;
  host: boolean;
  connected: boolean;
  left: boolean;
  wins: number; // round wins across the session
  guesses: number; // total guesses across the session (scoreboard order)
  timeMs: number; // total solve time across the session (tie-break)
  solved: boolean; // solved the CURRENT round (guessing locked)
  roundGuesses: number; // guesses used in the current round
  guessedIds: Set<string>; // ships already guessed THIS round (duplicates don't count)
  roundStart?: number; // ms timestamp when the current round began
  solvedAt?: number; // ms timestamp of the winning guess this round
  guess?: string; // last ship id guessed this round (reveal row)
  pick?: string; // ship id chosen in style 2
  hintIdx: number; // hints revealed this round (server-side, capped at 3)
  hintList?: { key: string; arg: string }[]; // style 2: per-player hints, computed ONCE per round
  gaveUp: boolean; // gave up the CURRENT round (penalty applied; round proceeds)
  extraHintUsed: boolean; // the give-up popup's "try again + 1 hint" was used this round
};

type Room = {
  code: string;
  phase: "lobby" | "picking" | "guessing" | "roundEnd";
  round: number;
  settings: Settings;
  players: Player[]; // every player who ever joined (left flagged)
  pool: unknown[];
  target?: unknown;
  assignments?: Record<string, string>;
  hintList?: { key: string; arg: string }[]; // style 1: shared hints, computed ONCE per round
};

const rooms = new Map<string, Room>();
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no O/0/I/1 (MP-PROTOCOL)
const MAX_PLAYERS = 8;
const MAX_HINTS = 3; // same cap as single-player (logic.js computeHints)
const HINT_LIST_MAX = MAX_HINTS + 1; // one extra beyond the cap: the give-up popup's reward

const active = (r: Room) => r.players.filter((p) => !p.left && p.connected);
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
    players: r.players.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      connected: p.connected && !p.left,
      left: p.left,
      wins: p.wins,
      guesses: p.guesses,
      timeMs: p.timeMs,
      solved: p.solved,
      gaveUp: p.gaveUp,
      extraHintUsed: p.extraHintUsed, // lets the client gray out the popup's "+1 hint" (user request 2026-12-28)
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
// Leavers sink to the bottom but keep their row (WR-045 req 10).
function scoreboard(r: Room) {
  return r.players
    .map((p) => ({
      playerId: p.id,
      nickname: p.nickname,
      wins: p.wins,
      guesses: p.guesses,
      timeMs: p.timeMs,
      left: p.left,
    }))
    .sort((a, b) => {
      if (a.left !== b.left) return a.left ? 1 : -1;
      if (a.guesses !== b.guesses) return a.guesses - b.guesses;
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
  // Fallback: rotate by one (guaranteed fixed-point-free for n >= 2).
  const out: Record<string, string> = {};
  ids.forEach((id, i) => (out[id] = ships[(i + 1) % ships.length]));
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
      timeMs: p.solved ? Math.max(0, (p.solvedAt ?? 0) - (p.roundStart ?? 0)) : null,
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
  broadcast(r, { t: "roundEnd", round: r.round, final, finished: active(r).length, total: active(r).length, rows, scoreboard: scoreboard(r) });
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
  const now = Date.now();
  for (const p of r.players) {
    p.solved = false;
    p.roundGuesses = 0;
    p.roundStart = now;
    p.solvedAt = undefined;
    p.guess = undefined;
    p.pick = undefined;
    p.hintIdx = 0;
    p.guessedIds = new Set();
    p.gaveUp = false;
    p.extraHintUsed = false;
  }
  r.assignments = undefined;
  r.hintList = undefined;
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
    broadcast(r, { t: "roundStart", round: r.round, assignments: null, pool: minimalPool(r), poolSize: r.pool.length, options: roomState(r).options });
    broadcastRoom(r); // keep clients' phase/roster state fresh (e.g. after a restart)
  } else {
    // Picking phase: clients react to the room broadcast (phase === "picking");
    // roomState already carries poolSize + options for the head counters.
    r.phase = "picking";
    broadcastRoom(r);
  }
}

function maybeEndRound(r: Room): void {
  if (r.phase === "guessing" && pendingSolvers(r).length === 0) endRound(r);
}

async function maybeAssignStyle2(r: Room): Promise<void> {
  if (r.phase !== "picking") return;
  const need = active(r).filter((p) => !p.pick);
  if (need.length) return;
  const logic = await loadLogic();
  const picks: Record<string, string> = {};
  for (const p of active(r)) picks[p.id] = p.pick as string;
  r.assignments = derange(active(r), picks);
  // Style 2: every player has their OWN target, so hints are computed once per round
  // per player (same guarantee: identical to themselves across requests, no repeats).
  // One extra descriptor beyond the cap backs the give-up popup's +1 hint reward.
  for (const p of active(r)) p.hintList = logic.computeHints(targetFor(r, p), Math.random, HINT_LIST_MAX);
  r.phase = "guessing";
  broadcast(r, { t: "roundStart", round: r.round, assignments: r.assignments, pool: minimalPool(r), poolSize: r.pool.length, options: roomState(r).options });
}

async function handleMessage(ws: WebSocket, msg: any, conn: { player?: Player; room?: Room }): Promise<void> {
  const t = msg?.t;
  if (conn.player && conn.room) {
    const r = conn.room;
    const me = conn.player;
    switch (t) {
      case "pick": {
        if (r.phase !== "picking" || r.settings.style !== 2) return error(ws, "badPhase", "Not picking");
        if (!r.pool.some((e: any) => e.id === msg.shipId)) return error(ws, "badShip", "Ship not in session pool");
        me.pick = msg.shipId;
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
        me.guessedIds.add(msg.shipId);
        me.guess = msg.shipId;
        me.guesses += 1; // session total (scoreboard)
        me.roundGuesses += 1; // this round (round scoring)
        if (fb.won) {
          me.solved = true;
          me.solvedAt = Date.now();
          // Session total solve time (scoreboard tie-break: fastest overall wins).
          me.timeMs += Math.max(0, me.solvedAt - (me.roundStart ?? me.solvedAt));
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
                timeMs: Math.max(0, (p.solvedAt ?? 0) - (p.roundStart ?? 0)),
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
          cols: {
            ship: fb.ship,
            manufacturer: fb.manufacturer,
            roles: fb.roles,
            length: fb.length,
            cost: fb.cost,
            cargo: fb.cargo,
            crew: fb.crew,
            year: fb.year,
          },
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
        if (me.hintIdx >= Math.min(MAX_HINTS, all.length))
          return send(ws, { t: "hint", done: true, revealed: null });
        const h = all[me.hintIdx++];
        return send(ws, { t: "hint", done: false, revealed: h });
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
        // only — no round win — with a penalty on the session totals: +10 guesses and
        // +5 minutes (scoreboard order + tie-break). The player stays in the game for
        // the next round. The round proceeds without them (pendingSolvers excludes
        // gave-up players), so the others can still finish.
        if (r.phase !== "guessing") return error(ws, "badPhase", "Not guessing");
        if (me.solved || me.gaveUp) return error(ws, "roundOver", "Round already over for you");
        me.gaveUp = true;
        me.guesses += 10; // penalty on the session total (scoreboard order)
        me.timeMs += 5 * 60 * 1000; // +5 minutes on the session total (tie-break)
        broadcast(r, { t: "progress", finished: active(r).length - pendingSolvers(r).length, total: active(r).length });
        broadcastRoom(r);
        maybeEndRound(r);
        return;
      }
      case "kick": {
        if (!me.host) return error(ws, "notHost", "Host only");
        const victim = r.players.find((p) => p.id === msg.playerId);
        if (!victim || victim.left || victim.host) return error(ws, "badKick", "Cannot kick that player");
        victim.left = true;
        victim.connected = false;
        send(victim.ws, { t: "error", code: "kicked", message: "Kicked by host" });
        victim.ws.close();
        broadcast(r, { t: "kicked", playerId: victim.id });
        // A kick also reads as "<name> left the game" for the remaining players (user request 2026-12-28)
        broadcast(r, { t: "playerLeft", playerId: victim.id, nickname: victim.nickname });
        broadcastRoom(r);
        maybeEndRound(r);
        return;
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
        // same room, same players, scores wiped, back to round 1.
        if (!me.host) return error(ws, "notHost", "Host only");
        if (r.phase !== "roundEnd") return error(ws, "badPhase", "Round not finished");
        for (const p of r.players) {
          p.wins = 0;
          p.guesses = 0;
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
        await startRound(r);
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
      };
      const code = makeCode();
      const room: Room = { code, phase: "lobby", round: 0, settings, players: [], pool: [] };
      const player: Player = {
        id: randomUUID(),
        ws,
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
        gaveUp: false,
        extraHintUsed: false,
      };
      room.players.push(player);
      rooms.set(code, room);
      conn.player = player;
      conn.room = room;
      room.pool = await loadPool(room.settings);
      send(ws, { t: "joined", playerId: player.id, code, pool: minimalPool(room), poolSize: room.pool.length });
      broadcastRoom(room);
      return;
    }
    case "join": {
      const room = rooms.get(String(msg.code ?? "").toUpperCase());
      if (!room) return error(ws, "noRoom", "Room not found");
      if (!nicknameOk(msg.nickname)) return error(ws, "badNickname", "Nickname required (1-16 chars)");
      if (room.phase === "picking" || room.phase === "guessing")
        return error(ws, "inProgress", "Round in progress — join between rounds");
      if (active(room).length >= MAX_PLAYERS) return error(ws, "full", "Room is full (8 players)");
      const player: Player = {
        id: randomUUID(),
        ws,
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
        gaveUp: false,
        extraHintUsed: false,
      };
      room.players.push(player);
      conn.player = player;
      conn.room = room;
      send(ws, { t: "joined", playerId: player.id, code: room.code, pool: minimalPool(room), poolSize: room.pool.length });
      broadcastRoom(room);
      return;
    }
    case "start": {
      if (!conn.player || !conn.room) return error(ws, "noRoom", "Create or join first");
      const r = conn.room;
      if (!conn.player.host) return error(ws, "notHost", "Host only");
      if (r.phase !== "lobby") return error(ws, "badPhase", "Already started");
      if (active(r).length < 2) return error(ws, "tooFew", "Need at least 2 players");
      await startRound(r);
      return;
    }
    default:
      return error(ws, "unknown", `Unknown message ${String(t)}`);
    }
}

function markLeft(r: Room, p: Player): void {
  if (p.left) return;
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
  if (wasHost) handleHostGone(r);
  else if (active(r).length === 0) void endSession(r, "allLeft");
}

// Host-leave rules (user request 2026-12-28):
//  - game OVER (the final round-end window is up): the session ends for everyone,
//  - game RUNNING (lobby, picking, guessing, or a non-final round-end): the next
//    remaining player is promoted to host so the game can continue.
function handleHostGone(r: Room): void {
  if (r.phase === "roundEnd" && r.round >= r.settings.rounds) {
    void endSession(r, "hostLeft");
    return;
  }
  const next = r.players.find((p) => !p.left && p.connected && !p.host);
  if (next) {
    next.host = true;
    broadcast(r, { t: "promoted", playerId: next.id });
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
      // Mid-session disconnect: scoreboard entry survives, flagged as left (WR-045 req 10, DEC-027 rule 5).
      // markLeft also applies the host-leave rules (promote / end session).
      if (conn.room.players.includes(conn.player) && !conn.player.left) {
        markLeft(conn.room, conn.player);
      }
    });
  });
}