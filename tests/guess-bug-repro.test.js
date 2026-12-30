// guess-bug-repro.test.js — EXPLORATORY protocol-level investigation of the user bug:
// "Reset guesses from game to game. Do not have guesses already present when I start a
// new game. I have seen a game I had with 3 of my friends, that they already had 4
// guesses in the bank before the game was even started."
//
// This file does NOT change production code. It drives the REAL server (dist/server.js,
// built from src/mp.ts) with real WebSocket clients and documents, per scenario, exactly
// which guess counters clients can see and WHEN. Anything suspicious (nonzero guesses at
// unexpected times) is dumped via console.log with a [SUSPICIOUS] marker.
//
// Scenarios (checklist from the bug report):
//  1. Fresh create + 3 joins + start  -> is every visible guess state zero?
//  2. Join during phase "roundEnd"    -> what does the late joiner see?
//  3. Restart flow                    -> do scores/roundGuesses/guessedIds/hintIdx/timeMs survive?
//  4. Room-code lifecycle (makeCode)  -> can a code be reused while a stale room lives?
//  5. markLeft/rejoin                 -> fresh player object or reused? ghost rows?
//  6. Style 2 picking broadcasts      -> any guesses-like counters in them?
//  7. giveUp penalties                -> leaking across rounds?
//
// Run with: node --test tests/guess-bug-repro.test.js   (or npm.cmd test)

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import net from "node:net";
import { WebSocket } from "ws";

let PORT = 0;
let BASE = "";
let server = null;
let shipIds = [];

// ---------- helpers (same shape as tests/mp.test.js) ----------

async function ephemeralPort() {
  // Ask the OS for a free port, then release it for the server to bind.
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/`);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function messages(ws) {
  const list = [];
  ws.on("message", (d) => list.push(JSON.parse(String(d))));
  return list;
}

function waitFor(list, pred, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const iv = setInterval(() => {
      const hit = list.find(pred);
      if (hit) { clearInterval(iv); clearTimeout(t); resolve(hit); }
    }, 20);
    const t = setTimeout(() => { clearInterval(iv); reject(new Error("timeout waiting for message")); }, timeoutMs);
    const scan = () => {
      const hit = list.find(pred);
      if (hit) { clearInterval(iv); clearTimeout(t); resolve(hit); }
    };
    scan();
  });
}

function waitForTake(list, pred, timeoutMs = 6000, from = 0) {
  return new Promise((resolve, reject) => {
    const take = () => {
      for (let i = from; i < list.length; i++) {
        if (pred(list[i])) { const [hit] = list.splice(i, 1); return hit; }
      }
      return null;
    };
    const iv = setInterval(() => {
      const hit = take();
      if (hit) { clearInterval(iv); clearTimeout(t); resolve(hit); }
    }, 20);
    const t = setTimeout(() => { clearInterval(iv); reject(new Error("timeout waiting for message")); }, timeoutMs);
    const first = take();
    if (first) { clearInterval(iv); clearTimeout(t); resolve(first); }
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Dump helper: flag any payload where a player/scoreboard entry carries nonzero guesses
// while the caller says that should be impossible (e.g. before the first guess).
function scanNonzero(label, msgs) {
  let found = 0;
  for (const m of msgs) {
    const players = m.room?.players ?? m.scoreboard ?? m.rows ?? [];
    for (const p of players) {
      if ((p.guesses ?? 0) > 0) {
        found++;
        console.log(`[SUSPICIOUS] ${label}: msg t=${m.t} player=${p.nickname ?? p.playerId} guesses=${p.guesses}`);
      }
    }
  }
  if (!found) console.log(`[clean] ${label}: no nonzero guesses in any payload`);
  return found;
}

async function closeAll(...soks) {
  for (const ws of soks) { try { ws.close(); } catch { /* ignore */ } }
  await sleep(150); // let the server process the closes
}

function createMsg(nick, opts = {}) {
  return {
    t: "create",
    nickname: nick,
    settings: {
      ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false,
      hints: opts.hints ?? false, special: false,
      rounds: opts.rounds ?? 1, style: opts.style ?? 1,
    },
  };
}

// ---------- server lifecycle ----------

before(async () => {
  const data = JSON.parse(readFileSync(new URL("../data/vehicles.json", import.meta.url), "utf8"));
  shipIds = data.entries.filter((e) => e.type === "ship").slice(0, 4).map((e) => e.id);
  assert.ok(shipIds.length >= 4, "need four ship ids (target + 3 wrong guesses)");

  for (let attempt = 0; attempt < 4 && !server; attempt++) {
    const port = await ephemeralPort();
    const proc = spawn(process.execPath, ["dist/server.js"], {
      env: { ...process.env, PORT: String(port), MP_TEST_TARGET_ID: shipIds[0], MP_RECONNECT_GRACE_MS: "1500", MP_COUNTDOWN_MS: "50", MP_SKIP_READY_GATE: "1" },
      stdio: "ignore",
    });
    PORT = port;
    BASE = `http://localhost:${PORT}`;
    let up = false;
    for (let i = 0; i < 50; i++) {
      try { const r = await fetch(`${BASE}/`); if (r.ok) { up = true; break; } } catch { /* not up */ }
      await sleep(100);
    }
    if (up) server = proc;
    else { proc.kill(); PORT = 0; }
  }
  assert.ok(server, "server did not come up on an ephemeral port");
  console.log(`[info] test server on port ${PORT}`);
});

after(() => { server?.kill(); });

// ============================================================================
// 1. Fresh create + 3 joins + start: is EVERYTHING zero everywhere?
// ============================================================================
test("scenario 1: fresh game (create + 3 joins + start) shows zero guesses everywhere", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify(createMsg("Host1", { rounds: 3 })));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const code = hj.code;

  // The `joined` payload itself must carry NO guess state at all. (The reconnect
  // token added 2026-12-29 is a session credential, not score state.)
  console.log("[scenario 1] joined payload keys:", Object.keys(hj).join(","));
  assert.deepEqual(Object.keys(hj).sort(), ["code", "playerId", "pool", "poolSize", "t", "token"],
    "joined carries no scoreboard/guess fields (token = reconnect credential)");

  const guests = [];
  let expected = 1; // host only; each join bumps it
  for (const nick of ["F2", "F3", "F4"]) {
    const g = await connect();
    const gm = messages(g);
    g.send(JSON.stringify({ t: "join", code, nickname: nick }));
    guests.push({ ws: g, msgs: gm, nick });
    expected += 1;
    await waitFor(hm, (m) => m.t === "room" && m.room.players.length === expected);
  }

  // Before ANY guess is sent: every room broadcast on EVERY socket must be all-zero.
  const allBefore = [hm, ...guests.map((g) => g.msgs)];
  for (const list of allBefore) {
    const rooms = list.filter((m) => m.t === "room");
    assert.ok(rooms.length > 0, "room broadcasts arrived");
    for (const r of rooms) {
      for (const p of r.room.players) {
        assert.equal(p.guesses, 0, `fresh room: ${p.nickname} guesses must be 0`);
        assert.equal(p.wins, 0, `fresh room: ${p.nickname} wins must be 0`);
        assert.equal(p.timeMs, 0, `fresh room: ${p.nickname} timeMs must be 0`);
      }
    }
  }
  scanNonzero("scenario 1: before start", allBefore.flat());

  // Start: roundStart carries no guess counters; first round is solved 1-guess each.
  host.send(JSON.stringify({ t: "start" }));
  const rs = await waitFor(hm, (m) => m.t === "roundStart");
  assert.equal(rs.round, 1);
  const guessishKeys = Object.keys(rs).filter((k) => /guess|score|win|time/i.test(k));
  console.log("[scenario 1] roundStart guess-ish keys:", guessishKeys.length ? guessishKeys.join(",") : "(none)");

  for (const w of [host, ...guests.map((g) => g.ws)]) w.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const end = await waitFor(hm, (m) => m.t === "roundEnd");
  assert.ok(end.rows.every((r) => r.guesses === 1), "round 1 rows: 1 guess each");
  assert.ok(end.scoreboard.every((p) => p.guesses === 1), "first scoreboard: session totals == this round only");
  console.log("[scenario 1] first roundEnd scoreboard:", JSON.stringify(end.scoreboard));

  await closeAll(host, ...guests.map((g) => g.ws));
});

// ============================================================================
// 2. Joining DURING phase "roundEnd" — what does the late joiner receive?
// ============================================================================
test("scenario 2: late join during roundEnd sees OTHERS' accumulated guesses (own row zero)", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify(createMsg("S2Host", { rounds: 2 })));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const code = hj.code;
  const g1 = await connect();
  const g1m = messages(g1);
  g1.send(JSON.stringify({ t: "join", code, nickname: "S2Guest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);

  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");

  // Guest burns 2 wrong guesses, then solves (3 session guesses). Host solves in 1.
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  await waitFor(g1m, (m) => m.t === "feedback");
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[2] }));
  await waitFor(g1m, (m) => m.t === "feedback");
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const end1 = await waitFor(hm, (m) => m.t === "roundEnd" && m.round === 1);
  assert.ok(end1.scoreboard.find((p) => p.nickname === "S2Guest").guesses === 3);

  // ---- LATE JOINER while phase === "roundEnd" (between rounds) ----
  const late = await connect();
  const lm = messages(late);
  late.send(JSON.stringify({ t: "join", code, nickname: "LateS2" }));
  const lj = await waitFor(lm, (m) => m.t === "joined");
  console.log("[scenario 2] late joiner joined payload keys:", Object.keys(lj).join(","), "(no scores)");
  const lateRoom = await waitFor(lm, (m) => m.t === "room");
  console.log("[scenario 2] late joiner's first room broadcast players:",
    JSON.stringify(lateRoom.room.players.map((p) => ({ n: p.nickname, guesses: p.guesses, wins: p.wins }))));
  const lateOwn = lateRoom.room.players.find((p) => p.nickname === "LateS2");
  const lateGuest = lateRoom.room.players.find((p) => p.nickname === "S2Guest");
  assert.equal(lateOwn.guesses, 0, "late joiner's OWN row starts at zero");
  assert.equal(lateGuest.guesses, 3, "late joiner SEES the guest's 3 accumulated session guesses immediately");
  console.log("[SUSPICIOUS-ISH] scenario 2: a join between rounds is shown the full session scoreboard " +
    "(others' guesses) before round 2 even starts — the only protocol path where a player " +
    "'sees guesses in the bank' in a room that is NOT brand-new");

  // cleanup: end the session so the room is deleted
  host.send(JSON.stringify({ t: "stop" }));
  await waitFor(hm, (m) => m.t === "sessionEnd");
  await closeAll(host, g1, late);
});

// ============================================================================
// 3. Restart flow: do scores / per-round state survive?
// ============================================================================
test("scenario 3: restart wipes wins/guesses/timeMs and all per-round state", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify(createMsg("S3Host", { rounds: 1, hints: true })));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const code = hj.code;
  const g1 = await connect();
  const g1m = messages(g1);
  g1.send(JSON.stringify({ t: "join", code, nickname: "S3Guest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);

  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  // Accumulate: guest 2 wrong + hint usage, host 1 right.
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  await waitFor(g1m, (m) => m.t === "feedback");
  g1.send(JSON.stringify({ t: "hint" }));
  await waitFor(g1m, (m) => m.t === "hint" && !m.done);
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const end1 = await waitFor(hm, (m) => m.t === "roundEnd"); // rounds=1 -> final
  assert.ok(end1.final === true);
  // Guest: 1 wrong guess + 1 hint (tracked SEPARATELY since sprint 2026-12-30 —
  // hints no longer inflate the guess total) + 1 solve = 2 session guesses
  assert.ok(end1.scoreboard.find((p) => p.nickname === "S3Guest").guesses === 2);

  // Host restarts from the final window.
  host.send(JSON.stringify({ t: "restart" }));
  await waitFor(hm, (m) => m.t === "restarted");
  const rs = await waitFor(hm, (m) => m.t === "roundStart" && m.round === 1);
  assert.equal(rs.round, 1);
  const zeroed = await waitFor(hm, (m) => m.t === "room" && m.room.players.every((p) => p.guesses === 0 && p.wins === 0 && p.timeMs === 0));
  console.log("[scenario 3] room after restart:", JSON.stringify(zeroed.room.players.map((p) => ({ n: p.nickname, g: p.guesses, w: p.wins, t: p.timeMs, gaveUp: p.gaveUp }))));

  // Per-round state must be fresh too: guest can guess again, counter starts at 1,
  // hint index reset (first hint request reveals a hint again), giveUp flag cleared.
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  const fb = await waitFor(g1m, (m) => m.t === "feedback");
  assert.equal(fb.guesses, 1, "roundGuesses restarts at 1 after restart");
  g1.send(JSON.stringify({ t: "hint" }));
  const h = await waitFor(g1m, (m) => m.t === "hint" && !m.done);
  assert.ok(h.revealed, "hintIdx reset: a hint is available again after restart");

  await closeAll(host, g1);
});

// ============================================================================
// 4. Room-code lifecycle: makeCode collision + rooms Map deletion paths
// ============================================================================
test("scenario 4: a stopped room's code dies; a live room's code survives host departure", async () => {
  // 4a. stop -> sessionEnd -> room deleted -> code no longer joinable.
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify(createMsg("S4Host", { rounds: 1 })));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const code = hj.code;
  const g1 = await connect();
  const g1m = messages(g1);
  g1.send(JSON.stringify({ t: "join", code, nickname: "S4Guest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "stop" }));
  await waitFor(hm, (m) => m.t === "sessionEnd");

  const probe = await connect();
  const pm = messages(probe);
  probe.send(JSON.stringify({ t: "join", code, nickname: "Probe" }));
  assert.equal((await waitFor(pm, (m) => m.t === "error")).code, "noRoom",
    "stopped room: code is deleted, rejoining fails with noRoom");
  console.log("[scenario 4a] clean: endSession deletes the room; stale codes get noRoom");

  // 4b. A brand-new create after a stop is fully zero (no cross-room carryover).
  const host2 = await connect();
  const h2m = messages(host2);
  host2.send(JSON.stringify(createMsg("S4Host2", { rounds: 1 })));
  const j2 = await waitFor(h2m, (m) => m.t === "joined");
  assert.notEqual(j2.code, code, "new room gets a different code (makeCode skips live keys)");
  const r2 = await waitFor(h2m, (m) => m.t === "room");
  assert.ok(r2.room.players.every((p) => p.guesses === 0 && p.wins === 0));
  console.log("[scenario 4b] clean: fresh create after a stopped session is all-zero");

  // 4c. ZOMBIE-CODE PATH: host closes its socket while a guest remains.
  // markLeft promotes the guest; the ROOM (with all session scores) STAYS ALIVE.
  // Anybody still holding the old code / invite link can join this 'finished' room.
  const host3 = await connect();
  const h3m = messages(host3);
  // rounds=2 so the host's disappearance happens at a NON-final roundEnd:
  // handleHostGone then promotes instead of ending the session (room stays alive).
  host3.send(JSON.stringify(createMsg("S4ZHost", { rounds: 2 })));
  const j3 = await waitFor(h3m, (m) => m.t === "joined");
  const zcode = j3.code;
  const gz = await connect();
  const gzm = messages(gz);
  gz.send(JSON.stringify({ t: "join", code: zcode, nickname: "S4ZGuest" }));
  await waitFor(h3m, (m) => m.t === "room" && m.room.players.length === 2);
  host3.send(JSON.stringify({ t: "start" }));
  await waitFor(h3m, (m) => m.t === "roundStart");
  host3.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(h3m, (m) => m.t === "feedback" && m.won === true);
  gz.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  await waitFor(gzm, (m) => m.t === "feedback");
  gz.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(gzm, (m) => m.t === "roundEnd"); // final window now open, room ALIVE

  // Host vanishes (tab close / signal loss — no 'leave' sent, just socket close).
  host3.close();
  const promoted = await waitFor(gzm, (m) => m.t === "promoted");
  assert.ok(promoted, "guest is promoted, room survives the host's disappearance");
  console.log("[SUSPICIOUS-ISH] scenario 4c: after the host vanished the room + its scores " +
    "STAY ALIVE (promoted guest holds it). The old code remains joinable:");

  // A brand-new client using the OLD code joins the zombie room and immediately
  // sees the previous session's scoreboard.
  const late = await connect();
  const lm = messages(late);
  late.send(JSON.stringify({ t: "join", code: zcode, nickname: "ZombieLate" }));
  const lj = await waitFor(lm, (m) => m.t === "joined");
  assert.equal(lj.code, zcode, "OLD CODE STILL RESOLVES to the leftover room");
  const lr = await waitFor(lm, (m) => m.t === "room");
  console.log("[SUSPICIOUS] scenario 4c: zombie-room joiner sees:",
    JSON.stringify(lr.room.players.map((p) => ({ n: p.nickname, guesses: p.guesses, wins: p.wins }))));
  assert.ok(lr.room.players.some((p) => p.guesses > 0),
    "joiner of a stale-but-alive room sees previous guesses immediately");

  await closeAll(gz, late);
  await closeAll(probe);
  await closeAll(host2);
});

// ============================================================================
// 5. markLeft/rejoin: fresh player object or reused? ghost scoreboard rows?
// ============================================================================
test("scenario 5: disconnect + rejoin with same code creates a FRESH player but KEEPS the ghost row", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify(createMsg("S5Host", { rounds: 2 })));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const code = hj.code;
  const g1 = await connect();
  const g1m = messages(g1);
  g1.send(JSON.stringify({ t: "join", code, nickname: "SameName" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  const guestId1 = hj && (await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2)).room.players.find((p) => p.nickname === "SameName").id;

  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  // Guest accumulates 3 session guesses, host 1; round ends.
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  await waitFor(g1m, (m) => m.t === "feedback");
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[2] }));
  await waitFor(g1m, (m) => m.t === "feedback");
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "roundEnd" && m.round === 1);

  // Guest's connection DROPS (no leave message — socket close only).
  g1.close();
  await waitFor(hm, (m) => m.t === "playerLeft");

  // Same person reconnects and joins with the SAME code + SAME nickname, between rounds.
  const g2 = await connect();
  const g2m = messages(g2);
  g2.send(JSON.stringify({ t: "join", code, nickname: "SameName" }));
  const j2 = await waitFor(g2m, (m) => m.t === "joined");
  assert.notEqual(j2.playerId, guestId1, "rejoin creates a NEW player object (fresh id, zeroed counters)");
  const roomAfter = await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 3);
  const ghost = roomAfter.room.players.find((p) => p.id === guestId1);
  const fresh = roomAfter.room.players.find((p) => p.id === j2.playerId);
  console.log("[scenario 5] roster after rejoin:",
    JSON.stringify(roomAfter.room.players.map((p) => ({ n: p.nickname, id: p.id.slice(0, 8), left: p.left, guesses: p.guesses }))));
  assert.equal(ghost.guesses, 3, "GHOST row keeps the old 3 guesses (left=true)");
  assert.equal(fresh.guesses, 0, "fresh row is zero");
  console.log("[SUSPICIOUS] scenario 5: the rejoined player's name now appears TWICE on the " +
    "scoreboard — an old ghost row with 3 guesses and a fresh zero row. A player glancing " +
    "at 'their' row can read the ghost's 4 guesses as 'already in the bank'.");

  // Finish round 2 to see the ghost row on the final scoreboard too.
  host.send(JSON.stringify({ t: "nextRound" }));
  await waitFor(hm, (m) => m.t === "roundStart" && m.round === 2);
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  g2.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const end2 = await waitFor(hm, (m) => m.t === "roundEnd" && m.round === 2);
  const ghostRow = end2.scoreboard.find((p) => p.playerId === guestId1);
  const freshRow = end2.scoreboard.find((p) => p.playerId === j2.playerId);
  assert.equal(ghostRow.guesses, 3, "ghost row survives onto the final scoreboard");
  assert.equal(freshRow.guesses, 1, "fresh row only has this round's guess");
  console.log("[scenario 5] final scoreboard rows:", JSON.stringify(end2.scoreboard.map((p) => ({ n: p.nickname, left: p.left, g: p.guesses }))));

  await closeAll(host, g2);
});

// ============================================================================
// 6. Style 2 picking-phase broadcasts: any guesses-like counters?
// ============================================================================
test("scenario 6: style-2 picking broadcasts carry session guess totals in roomState", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify(createMsg("S6Host", { rounds: 2, style: 2 })));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const code = hj.code;
  const g1 = await connect();
  const g1m = messages(g1);
  g1.send(JSON.stringify({ t: "join", code, nickname: "S6Guest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);

  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.phase === "picking");
  const pickRoom1 = hm.filter((m) => m.t === "room" && m.room.phase === "picking").at(-1);
  console.log("[scenario 6] round-1 picking room broadcast players:",
    JSON.stringify(pickRoom1.room.players.map((p) => ({ n: p.nickname, guesses: p.guesses }))));

  // Round 1: everyone picks, both solve in one guess.
  host.send(JSON.stringify({ t: "pick", shipId: shipIds[0] }));
  g1.send(JSON.stringify({ t: "pick", shipId: shipIds[1] }));
  const start = await waitFor(hm, (m) => m.t === "roundStart" && m.round === 1 && m.assignments);
  // assignments: nobody guesses own pick
  host.send(JSON.stringify({ t: "guess", shipId: start.assignments[hj.playerId] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  g1.send(JSON.stringify({ t: "guess", shipId: start.assignments[g1m.find((m) => m.t === "joined").playerId] }));
  await waitFor(hm, (m) => m.t === "roundEnd" && m.round === 1);

  // Round 2 picking phase: roomState now carries the session totals DURING picking.
  host.send(JSON.stringify({ t: "nextRound" }));
  const pickRoom2 = await waitFor(hm, (m) => m.t === "room" && m.room.phase === "picking" && m.room.round === 2);
  console.log("[scenario 6] round-2 picking room broadcast players:",
    JSON.stringify(pickRoom2.room.players.map((p) => ({ n: p.nickname, guesses: p.guesses, wins: p.wins }))));
  assert.ok(pickRoom2.room.players.every((p) => p.guesses === 1),
    "picking broadcasts expose the session guess totals (expected here: 1 each)");
  console.log("[note] scenario 6: picking-phase broadcasts include players[].guesses (session " +
    "totals) — harmless in a fresh room (0), but a joiner of a live room sees them here too");

  await closeAll(host, g1);
});

// ============================================================================
// 7. giveUp penalties: per-round or leaking?
// ============================================================================
test("scenario 7: giveUp +5 guesses/+3min is session-scoped by design, cleared per round", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify(createMsg("S7Host", { rounds: 2 })));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const code = hj.code;
  const g1 = await connect();
  const g1m = messages(g1);
  g1.send(JSON.stringify({ t: "join", code, nickname: "S7Guest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);

  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  // Round 1: guest gives up, host solves.
  g1.send(JSON.stringify({ t: "giveUp" }));
  await waitFor(g1m, (m) => m.t === "progress");
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "roundEnd" && m.round === 1);
  const sb1 = (await waitFor(hm, (m) => m.t === "roundEnd" && m.round === 1)).scoreboard;
  const g7 = sb1.find((p) => p.nickname === "S7Guest");
  // Penalty reduced to +5 guesses / +3 minutes (sprint 2026-12-30 item 7)
  assert.ok(g7.guesses >= 5, "give-up penalty lands on the session total");
  console.log("[scenario 7] after round-1 giveUp:", JSON.stringify(sb1.map((p) => ({ n: p.nickname, g: p.guesses, t: p.timeMs }))));

  // Round 2: gaveUp flag must be cleared; the penalty must NOT re-apply.
  host.send(JSON.stringify({ t: "nextRound" }));
  await waitFor(hm, (m) => m.t === "roundStart" && m.round === 2);
  const rs2 = await waitFor(hm, (m) => m.t === "room" && m.room.round === 2);
  const g7b = rs2.room.players.find((p) => p.nickname === "S7Guest");
  assert.equal(g7b.gaveUp, false, "gaveUp is per-round and cleared at round start");
  g1.send(JSON.stringify({ t: "giveUp" })); // must be accepted again (not 'roundOver')
  await waitFor(g1m, (m) => m.t === "progress");
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const end2 = await waitFor(hm, (m) => m.t === "roundEnd" && m.round === 2);
  const g7c = end2.scoreboard.find((p) => p.nickname === "S7Guest");
  assert.ok(g7c.guesses >= 10, "second give-up adds another +5 (session-scoped by design)");
  console.log("[note] scenario 7: penalties intentionally persist within a session; they reset " +
    "only via restart (test 3) or a brand-new room (test 1). No cross-round re-application bug, " +
    "but a zombie room (test 4c) would carry these into what feels like a new game.");
  console.log("[scenario 7] final scoreboard:", JSON.stringify(end2.scoreboard.map((p) => ({ n: p.nickname, g: p.guesses }))));

  await closeAll(host, g1);
});