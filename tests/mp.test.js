// mp.test.js — automated multi-client integration tests for the multiplayer server (PROJ-002a).
// Spawns dist/server.js on a private port and drives real WebSocket clients through:
// nickname gate, room codes, style 2 (cross assignment), UNLIMITED guesses with
// fewest-guesses → fastest-time scoring (user request 2026-12-28), duplicate-guess
// rejection, server-side hints, kick, session scoreboard incl. leavers, style 1 flow,
// next-round and host stop. The server is spawned with MP_TEST_TARGET_ID so style-1
// targets are deterministic (test-only env hook; never set in production).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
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
    const iv = setInterval(() => {
      const hit = list.find(pred);
      if (hit) {
        clearInterval(iv);
        clearTimeout(t);
        resolve(hit);
      }
    }, 20);
    const t = setTimeout(() => {
      // The interval MUST be cleared here too — a lingering interval keeps the
      // event loop (and the test runner) alive forever after a failed wait.
      clearInterval(iv);
      reject(new Error("timeout waiting for message"));
    }, timeoutMs);
    const scan = () => {
      const hit = list.find(pred);
      if (hit) {
        clearInterval(iv);
        clearTimeout(t);
        resolve(hit);
      }
    };
    scan();
  });
}

before(async () => {
  // Read the dataset FIRST so the server can be spawned with a deterministic target
  const data = JSON.parse(readFileSync(new URL("../data/ships.json", import.meta.url), "utf8"));
  const entries = data?.entries ?? [];
  shipIds = entries.filter((e) => e.type === "ship").slice(0, 3).map((e) => e.id);
  assert.ok(shipIds.length >= 3, "need at least three ships for tests");
  server = spawn(process.execPath, ["dist/server.js"], {
    env: { ...process.env, PORT: String(PORT), MP_TEST_TARGET_ID: shipIds[0] },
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
});

after(() => {
  server?.kill();
});

test("multiplayer: style 2 round, unlimited guesses, fewest-guesses wins, kick, session end", async () => {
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
  assert.ok(joined.poolSize > 0, "joined carries the pool size (host settings preview)");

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

  // Ann burns a wrong guess first (unlimited guesses), plus a duplicate attempt
  ann.send(JSON.stringify({ t: "guess", shipId: shipIds[2] }));
  const fbWrong = await waitFor(annMsgs, (m) => m.t === "feedback" && m.won === false);
  assert.equal(fbWrong.guesses, 1, "wrong guess counts, round continues");
  ann.send(JSON.stringify({ t: "guess", shipId: shipIds[2] }));
  assert.equal((await waitFor(annMsgs, (m) => m.t === "error" && m.code === "alreadyGuessed")).code, "alreadyGuessed",
    "duplicate guess is rejected and does not count");

  // Bob solves in ONE guess -> fewer guesses than Ann, so Bob wins the round outright
  bob.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const fbBob = await waitFor(bobMsgs, (m) => m.t === "feedback");
  assert.equal(fbBob.won, true);
  assert.equal(fbBob.cols.ship.state, "green");

  // Ann keeps guessing until she solves (2 guesses total)
  ann.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  const fbAnn = await waitFor(annMsgs, (m) => m.t === "feedback" && m.won === true);
  assert.equal(fbAnn.guesses, 2);
  // (The post-solve lock is asserted in the style-1 test, where the round stays open
  //  after the host solves — with two players the round ends the moment both solve.)

  const end = await waitFor(annMsgs, (m) => m.t === "roundEnd");
  assert.equal(end.rows.length, 2);
  const annRow = end.rows.find((r) => r.playerId === annId);
  const bobRow = end.rows.find((r) => r.playerId === bobId);
  assert.equal(annRow.guesses, 2);
  assert.equal(bobRow.guesses, 1);
  assert.equal(bobRow.won, true, "fewest guesses wins the round");
  assert.equal(annRow.won, false);
  // Scoreboard is sorted fewest-guesses-first and Bob holds the round win
  assert.equal(end.scoreboard[0].nickname, "Bob");
  assert.equal(end.scoreboard.find((p) => p.playerId === bobId).wins, 1);
  assert.equal(end.scoreboard.find((p) => p.playerId === annId).wins, 0);
  assert.ok(end.scoreboard.every((p) => p.timeMs != null), "scoreboard carries solve time");

  // kick + session scoreboard keeps the leaver
  ann.send(JSON.stringify({ t: "kick", playerId: bobId }));
  await waitFor(bobMsgs, (m) => m.t === "error" && m.code === "kicked");
  const roomKick = await waitFor(annMsgs, (m) => m.t === "room" && m.room.players.some((p) => p.left && p.nickname === "Bob"));
  assert.ok(roomKick);
  ann.send(JSON.stringify({ t: "nextRound" })); // rounds = 1 -> session ends
  const fin = await waitFor(annMsgs, (m) => m.t === "sessionEnd");
  const bobFinal = fin.scoreboard.find((p) => p.nickname === "Bob");
  assert.equal(bobFinal.left, true);
  assert.equal(bobFinal.wins, 1);
  assert.equal(fin.scoreboard[fin.scoreboard.length - 1].nickname, "Bob", "leaver sinks to the bottom");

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
  // Host SOLVES (target is deterministic via MP_TEST_TARGET_ID), then kicks the guest
  // mid-round: the round must end without them (a leaver can no longer hold it open).
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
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

test("multiplayer: hints are server-side, capped at 3, and gated by the session setting", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "HintHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: true, hints: true, special: false, rounds: 1, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  assert.ok(hj.poolSize > 0);
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "HintGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  // Options must reach the clients so the UI can show the bulb / manufacturer search
  const roomOpts = (await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2)).room;
  assert.equal(roomOpts.options.hints, true);
  assert.equal(roomOpts.options.mfrSearch, true);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  // Three hints max, then "done"
  const keys = new Set();
  for (let i = 0; i < 3; i++) {
    guest.send(JSON.stringify({ t: "hint" }));
    const h = await waitFor(gm, (m) => m.t === "hint" && !m.done);
    assert.ok(h.revealed && h.revealed.key, "hint descriptor");
    keys.add(h.revealed.key);
  }
  guest.send(JSON.stringify({ t: "hint" }));
  const done = await waitFor(gm, (m) => m.t === "hint" && m.done);
  assert.equal(done.revealed, null);
  void keys;
  // Hints disabled session -> rejected
  const host2 = await connect();
  const hm2 = messages(host2);
  host2.send(JSON.stringify({
    t: "create",
    nickname: "NoHintHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1 },
  }));
  const j2 = await waitFor(hm2, (m) => m.t === "joined");
  const guest2 = await connect();
  const gm2 = messages(guest2);
  guest2.send(JSON.stringify({ t: "join", code: j2.code, nickname: "NoHintGuest" }));
  await waitFor(hm2, (m) => m.t === "room" && m.room.players.length === 2);
  host2.send(JSON.stringify({ t: "start" }));
  await waitFor(hm2, (m) => m.t === "roundStart");
  guest2.send(JSON.stringify({ t: "hint" }));
  assert.equal((await waitFor(gm2, (m) => m.t === "error" && m.code === "hintsOff")).code, "hintsOff");
  host.close();
  guest.close();
  host2.close();
  guest2.close();
});

test("multiplayer: style 1 same target for all, wrong guesses keep the round open, next round, host stop", async () => {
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
  // Host solved (deterministic target) — guessing again while the round is still open
  // must be rejected with alreadySolved (the lock, user request 2026-12-28)
  h1.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  assert.equal((await waitFor(m1, (m) => m.t === "error" && m.code === "alreadySolved")).code, "alreadySolved");
  // Guest makes a WRONG guess first: the round must NOT end (unlimited guesses)
  h2.send(JSON.stringify({ t: "guess", shipId: shipIds[1] }));
  await waitFor(m2, (m) => m.t === "feedback");
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(!m2.some((m) => m.t === "roundEnd"), "a wrong guess does not end the round");
  // Guest then solves; host had already solved -> round ends
  h2.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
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