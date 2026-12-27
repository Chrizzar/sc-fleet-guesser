// mp.ts — multiplayer WebSocket layer (PROJ-002a, WR-045 spec, DEC-027/028).
// Rooms are in-memory; ALL feedback is computed server-side from public/js/logic.js
// so clients never hold the hidden target. Contract: docs/MP-PROTOCOL.md.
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
  wins: number;
  guesses: number;
  guess?: string; // ship id guessed this round
  pick?: string; // ship id chosen in style 2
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
};

const rooms = new Map<string, Room>();
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no O/0/I/1 (MP-PROTOCOL)
const MAX_PLAYERS = 8;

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
    players: r.players.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      connected: p.connected && !p.left,
      left: p.left,
      wins: p.wins,
      guesses: p.guesses,
    })),
  };
}
function broadcastRoom(r: Room): void {
  broadcast(r, { t: "room", room: roomState(r) });
}
function error(ws: WebSocket, code: string, message: string): void {
  send(ws, { t: "error", code, message });
}
function scoreboard(r: Room) {
  return r.players.map((p) => ({
    playerId: p.id,
    nickname: p.nickname,
    wins: p.wins,
    guesses: p.guesses,
    left: p.left,
  }));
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

function pendingGuesses(r: Room): Player[] {
  return active(r).filter((p) => !p.guess);
}

function endRound(r: Room): void {
  r.phase = "roundEnd";
  const guessers = active(r).filter((p) => p.guess);
  const best = guessers.length ? Math.min(...guessers.map((p) => p.guesses)) : 0;
  for (const p of guessers) if (p.guesses === best) p.wins += 1; // ties share the win
  const rows = r.players
    .filter((p) => !p.left)
    .map((p) => ({
      playerId: p.id,
      shipId: p.guess ?? (r.assignments?.[p.id] ?? null),
      guesses: p.guess ? p.guesses : null,
      won: Boolean(p.guess) && p.guesses === best,
    }));
  broadcast(r, { t: "roundEnd", round: r.round, rows, scoreboard: scoreboard(r) });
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
  for (const p of r.players) {
    p.guess = undefined;
    p.pick = undefined;
  }
  r.assignments = undefined;
  if (r.settings.style === 1) {
    r.target = logic.pickTarget(r.pool, null);
    r.phase = "guessing";
    broadcast(r, { t: "roundStart", round: r.round, assignments: null, pool: minimalPool(r) });
  } else {
    r.phase = "picking";
    broadcastRoom(r);
  }
}

function maybeEndRound(r: Room): void {
  if (r.phase === "guessing" && pendingGuesses(r).length === 0) endRound(r);
}

function maybeAssignStyle2(r: Room): void {
  if (r.phase !== "picking") return;
  const need = active(r).filter((p) => !p.pick);
  if (need.length) return;
  const picks: Record<string, string> = {};
  for (const p of active(r)) picks[p.id] = p.pick as string;
  r.assignments = derange(active(r), picks);
  r.phase = "guessing";
  broadcast(r, { t: "roundStart", round: r.round, assignments: r.assignments, pool: minimalPool(r) });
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
        maybeAssignStyle2(r);
        return;
      }
      case "guess": {
        if (r.phase !== "guessing") return error(ws, "badPhase", "Not guessing");
        if (me.guess) return error(ws, "alreadyGuessed", "One guess per round");
        const logic = await loadLogic();
        const target = r.settings.style === 2 ? r.pool.find((e: any) => e.id === r.assignments?.[me.id]) : r.target;
        const guessEntry = r.pool.find((e: any) => e.id === msg.shipId);
        if (!guessEntry) return error(ws, "badShip", "Ship not in session pool");
        const fb = logic.compareGuess(guessEntry, target);
        me.guess = msg.shipId;
        me.guesses += 1;
        send(ws, {
          t: "feedback",
          shipId: msg.shipId,
          guesses: me.guesses,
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
        broadcast(r, { t: "progress", finished: active(r).length - pendingGuesses(r).length, total: active(r).length });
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
      };
      room.players.push(player);
      rooms.set(code, room);
      conn.player = player;
      conn.room = room;
      room.pool = await loadPool(room.settings);
      send(ws, { t: "joined", playerId: player.id, code, pool: minimalPool(room) });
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
      };
      room.players.push(player);
      conn.player = player;
      conn.room = room;
      send(ws, { t: "joined", playerId: player.id, code: room.code, pool: minimalPool(room) });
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
  broadcast(r, { t: "room", room: roomState(r) });
  maybeEndRound(r);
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
      if (conn.room.players.includes(conn.player) && !conn.player.left) {
        conn.player.connected = false;
        conn.player.left = true;
        broadcastRoom(conn.room);
        maybeEndRound(conn.room);
        if (active(conn.room).length === 0) void endSession(conn.room, "allLeft");
      }
    });
  });
}

