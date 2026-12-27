// mp.test.js — automated multi-client integration tests for the multiplayer server (PROJ-002a).
// Spawns dist/server.js on a private port and drives real WebSocket clients through:
// nickname gate, room codes, style 2 (cross assignment), scoring with ties, kick,
// session scoreboard incl. leavers, style 1 flow, next-round and host stop.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { WebSocket } from "ws";

const PORT = 3199;
const BASE = `http://localhost:${PORT}`;
let server;
let shipIds = [];

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/`);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

function messages(ws) {
  const list = [];
  ws.on("message", (d) => {
    const m = JSON.parse(String(d));
    list.push(m);
    if (process.env.MP_TRACE) console.log("[msg]", m.t, JSON.stringify(m).slice(0, 80));
  });
  return list;
}

function waitFor(list, pred, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout waiting for message")), timeoutMs);
    const scan = () => {
      const hit = list.find(pred);
      if (hit) {
        clearTimeout(t);
        resolve(hit);
      }
    };
    scan();
    const iv = setInterval(() => {
      const hit = list.find(pred);
      if (hit) {
        clearInterval(iv);
        clearTimeout(t);
        resolve(hit);
      }
    }, 20);
  });
}

before(async () => {
  const res = await fetch(`${BASE}/data/ships.json`).catch(() => null);
  server = spawn(process.execPath, ["dist/server.js"], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: "ignore",
  });
  // wait for the server to accept connections
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`${BASE}/`);
      if (r.ok) break;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const data = await (await fetch(`${BASE}/data/ships.json`)).json();
  shipIds = data.entries.filter((e) => e.type === "ship").slice(0, 3).map((e) => e.id);
  assert.ok(shipIds.length >= 2, "need at least two ships for tests");
  void res;
});

after(() => {
  server?.kill();
});

test("multiplayer: nickname gate, room codes, style 2 round, scoring, kick, session end", async () => {
  const ann = await connect();
  const annMsgs = messages(ann);
  ann.send(JSON.stringify({
    t: "create",
    nickname: "Ann",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 2 },
  }));
  const joined = await waitFor(annMsgs, (m) => m.t === "joined");
  const code = joined.code;
  assert.match(code, /^[A-Z2-9]{6}$/, "room code format");

  const bob = await connect();
  const bobMsgs = messages(bob);
  bob.send(JSON.stringify({ t: "join", code, nickname: "Bob" }));
  const room2 = await waitFor(annMsgs, (m) => m.t === "room" && m.room.players.length === 2);
  assert.equal(room2.room.phase, "lobby");

  // nickname gate + unknown room
  const carl = await connect();
  const carlMsgs = messages(carl);
  carl.send(JSON.stringify({ t: "join", code }));
  assert.equal((await waitFor(carlMsgs, (m) => m.t === "error")).code, "badNickname");
  const dora = await connect();
  const doraMsgs = messages(dora);
  dora.send(JSON.stringify({ t: "join", code: "ZZZZZZ", nickname: "Dora" }));
  assert.equal((await waitFor(doraMsgs, (m) => m.t === "error")).code, "noRoom");

  // host starts a style-2 round: picking phase, then derangement assignment
  ann.send(JSON.stringify({ t: "start" }));
  await waitFor(annMsgs, (m) => m.t === "room" && m.room.phase === "picking");
  ann.send(JSON.stringify({ t: "pick", shipId: shipIds[0] }));
  bob.send(JSON.stringify({ t: "pick", shipId: shipIds[1] }));
  const startMsg = await waitFor(annMsgs, (m) => m.t === "roundStart");
  const asg = startMsg.assignments;
  const annId = joined.playerId;
  const bobId = bobMsgs.find((m) => m.t === "room")?.room?.players?.find((p) => p.nickname === "Bob")?.id;
  assert.equal(asg[annId], shipIds[1], "nobody guesses own pick");
  assert.equal(asg[bobId], shipIds[0]);

  // both guess their assignment -> both correct, tie -> both win the round
  ann.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  const fbAnn = await waitFor(annMsgs, (m) => m.t === "feedback");
  assert.equal(fbAnn.won, true);
  assert.equal(fbAnn.cols.ship.state, "green");
  const prog = await waitFor(annMsgs, (m) => m.t === "progress");
  assert.equal(prog.finished, 1);
  assert.equal(prog.total, 2);
  bob.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const end = await waitFor(annMsgs, (m) => m.t === "roundEnd");
  assert.equal(end.rows.length, 2);
  assert.ok(end.rows.every((r) => r.guesses === 1 && r.won));
  assert.ok(end.scoreboard.every((p) => p.wins === 1), "tie shares the win");

  // kick + session scoreboard keeps the leaver
  ann.send(JSON.stringify({ t: "kick", playerId: bobId }));
  await waitFor(bobMsgs, (m) => m.t === "error" && m.code === "kicked");
  const roomKick = await waitFor(annMsgs, (m) => m.t === "room" && m.room.players.some((p) => p.left && p.nickname === "Bob"));
  assert.ok(roomKick);
  ann.send(JSON.stringify({ t: "nextRound" })); // rounds = 1 -> session ends
  const fin = await waitFor(annMsgs, (m) => m.t === "sessionEnd");
  const bobRow = fin.scoreboard.find((p) => p.nickname === "Bob");
  assert.equal(bobRow.left, true);
  assert.equal(bobRow.wins, 1);

  ann.close();
  bob.close();
  carl.close();
  dora.close();
});

test("multiplayer: kick mid-round ends the round; join allowed between rounds", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "KickHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 2, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "KickGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  const guestId = (await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2)).room.players.find((p) => p.nickname === "KickGuest").id;
  // host guesses, then kicks the guest mid-round: round must end without them
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  host.send(JSON.stringify({ t: "kick", playerId: guestId }));
  const end = await waitFor(hm, (m) => m.t === "roundEnd");
  assert.equal(end.rows.length, 1, "kicked player excluded from reveal rows");
  assert.equal(end.rows[0].playerId, hj.playerId);
  const kickedRow = end.scoreboard.find((p) => p.playerId === guestId);
  assert.equal(kickedRow.left, true, "scoreboard keeps the kicked player");
  // joining is allowed between rounds (roundEnd phase)
  const late = await connect();
  const lm = messages(late);
  late.send(JSON.stringify({ t: "join", code: hj.code, nickname: "LateJoiner" }));
  assert.equal((await waitFor(lm, (m) => m.t === "joined")).code, hj.code);
  host.send(JSON.stringify({ t: "stop" }));
  host.close();
  guest.close();
  late.close();
});

test("multiplayer: style 1 same target for all, next round, host stop", async () => {
  const h1 = await connect();
  const m1 = messages(h1);
  h1.send(JSON.stringify({
    t: "create",
    nickname: "Host",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 2, style: 1 },
  }));
  const j1 = await waitFor(m1, (m) => m.t === "joined");
  const h2 = await connect();
  const m2 = messages(h2);
  h2.send(JSON.stringify({ t: "join", code: j1.code, nickname: "Guest" }));
  await waitFor(m1, (m) => m.t === "room" && m.room.players.length === 2);
  h1.send(JSON.stringify({ t: "start" }));
  const r1 = await waitFor(m1, (m) => m.t === "roundStart");
  assert.equal(r1.assignments, null, "style 1 has no per-player assignment");
  assert.equal(r1.round, 1);
  h1.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const fb = await waitFor(m1, (m) => m.t === "feedback");
  assert.ok(fb.cols.length && fb.cols.year, "feedback carries every column");
  const prog = await waitFor(m1, (m) => m.t === "progress");
  assert.equal(prog.finished, 1);
  assert.equal(prog.total, 2);
  // second player guesses -> round ends; host advances to round 2 then stops
  h2.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  await waitFor(m1, (m) => m.t === "roundEnd" && m.round === 1);
  h1.send(JSON.stringify({ t: "nextRound" }));
  const r2 = await waitFor(m1, (m) => m.t === "roundStart" && m.round === 2);
  assert.equal(r2.round, 2);
  h1.send(JSON.stringify({ t: "stop" }));
  const fin = await waitFor(m1, (m) => m.t === "sessionEnd");
  assert.equal(fin.reason, "hostStopped");
  assert.equal(fin.scoreboard.length, 2);
  h1.close();
  h2.close();
});