// mp.test.js — automated multi-client integration tests for the multiplayer server (PROJ-002a).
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
      // The interval MUST be cleared here too — a lingering interval keeps the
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

// Like waitFor, but REMOVES the matched message from the list. Long multi-round
// flows replay the same message types (roundEnd in round 1 and round 2, hints per
// request), so non-consuming waits would keep matching the FIRST occurrence.
// `from` skips messages before a recorded mark (list.splice shifts later indices,
// so marks captured before any splice stay valid).
function waitForTake(list, pred, timeoutMs = 4000, from = 0) {
  return new Promise((resolve, reject) => {
    const take = () => {
      for (let i = from; i < list.length; i++) {
        if (pred(list[i])) {
          const [hit] = list.splice(i, 1);
          return hit;
        }
      }
      return null;
    };
    const iv = setInterval(() => {
      const hit = take();
      if (hit) {
        clearInterval(iv);
        clearTimeout(t);
        resolve(hit);
      }
    }, 20);
    const t = setTimeout(() => {
      clearInterval(iv);
      reject(new Error("timeout waiting for message"));
    }, timeoutMs);
    const first = take();
    if (first) {
      clearInterval(iv);
      clearTimeout(t);
      resolve(first);
    }
  });
}

before(async () => {
  // Read the dataset FIRST so the server can be spawned with a deterministic target
  const data = JSON.parse(readFileSync(new URL("../data/ships.json", import.meta.url), "utf8"));
  const entries = data?.entries ?? [];
  shipIds = entries.filter((e) => e.type === "ship").slice(0, 3).map((e) => e.id);
  assert.ok(shipIds.length >= 3, "need at least three ships for tests");
  server = spawn(process.execPath, ["dist/server.js"], {
    env: { ...process.env, PORT: String(PORT), MP_TEST_TARGET_ID: shipIds[0], MP_RECONNECT_GRACE_MS: "1500", MP_COUNTDOWN_MS: "50", MP_SKIP_READY_GATE: "1" },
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
  //  after the host solves — with two players the round ends the moment both solve.)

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
  // The victim gets a PRIVATE kicked message (user report 2026-12-29: the old global
  // broadcast dumped the whole room, host included, onto the join screen)
  await waitFor(bobMsgs, (m) => m.t === "kicked" && m.reason === "host");
  assert.ok(!annMsgs.some((m) => m.t === "kicked"), "kicked is NOT broadcast to the room");
  assert.ok(!carlMsgs.some((m) => m.t === "kicked"), "kicked is NOT broadcast to the room (2)");
  // Remaining players get the "<name> left the game" toast event (user request 2026-12-28)
  const leftEvt = await waitFor(annMsgs, (m) => m.t === "playerLeft" && m.nickname === "Bob");
  assert.equal(leftEvt.playerId, bobId);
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

test("multiplayer: hints cost +1 guess and +15 s (user request 2026-12-29)", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "CostHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: true, special: false, rounds: 1, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "CostGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  // One bulb hint: the reply carries the charged round count (+1)
  guest.send(JSON.stringify({ t: "hint" }));
  const h = await waitFor(gm, (m) => m.t === "hint" && !m.done);
  assert.equal(h.guesses, 1, "the hint charged +1 guess");
  // Solve (target deterministic via MP_TEST_TARGET_ID): hint +1 and the win +1
  guest.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(gm, (m) => m.t === "feedback" && m.won === true);
  // The host must solve too, or the round stays open (end = everyone solved)
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  const end = await waitFor(hm, (m) => m.t === "roundEnd");
  const guestId = gm.find((m) => m.t === "joined").playerId;
  const row = end.rows.find((r) => r.playerId === guestId);
  assert.equal(row.guesses, 2, "hint (+1) + winning guess (+1) = 2 round guesses");
  assert.ok(row.timeMs >= 15000, `solve time carries the +15 s hint cost (got ${row.timeMs})`);
  const gs = end.scoreboard.find((p) => p.playerId === guestId);
  assert.equal(gs.guesses, 2, "session total also carries the hint cost");
  host.close();
  guest.close();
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
  // Host solved (deterministic target) — guessing again while the round is still open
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

test("multiplayer: solversState reaches solved players only; roundEnd carries finished/total", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "SSHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 2, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "SSGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");

  // Host solves: the solver receives the solvers-so-far snapshot (1 row, 1/2 finished)
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  const ssHost = await waitFor(hm, (m) => m.t === "solversState");
  assert.equal(ssHost.finished, 1);
  assert.equal(ssHost.total, 2);
  assert.equal(ssHost.rows.length, 1);
  assert.equal(ssHost.rows[0].playerId, hj.playerId);
  assert.ok(ssHost.rows[0].timeMs != null, "solver row carries its solve time");
  // The player still guessing must NEVER receive other players' result rows (anti-cheat)
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(!gm.some((m) => m.t === "solversState"), "still-guessing player receives no solvers rows");

  // Guest solves: both solvers get the 2-row snapshot; round ends with finished = total
  guest.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(gm, (m) => m.t === "feedback" && m.won === true);
  const ssGuest = await waitFor(gm, (m) => m.t === "solversState");
  assert.equal(ssGuest.finished, 2);
  assert.equal(ssGuest.rows.length, 2);
  const end = await waitFor(hm, (m) => m.t === "roundEnd");
  assert.equal(end.finished, 2, "roundEnd carries the finished counter");
  assert.equal(end.total, 2);
  host.close();
  guest.close();
});

test("multiplayer: hints are identical across players and never repeat (style 1)", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "HHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: true, special: false, rounds: 1, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "HGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  // Both players walk their hint sequence; the server list is computed ONCE per
  // round, so both sequences must be identical and contain no repeats
  // (user report 2026-12-28: "Manufacturer starts with R." appeared twice).
  // waitForTake CONSUMES each hint so repeated types don't re-match.
  const hostKeys = [];
  const guestKeys = [];
  for (let i = 0; i < 3; i++) {
    host.send(JSON.stringify({ t: "hint" }));
    guest.send(JSON.stringify({ t: "hint" }));
    hostKeys.push((await waitForTake(hm, (m) => m.t === "hint" && !m.done)).revealed.key);
    guestKeys.push((await waitForTake(gm, (m) => m.t === "hint" && !m.done)).revealed.key);
  }
  assert.equal(new Set(hostKeys).size, hostKeys.length, "no duplicate hints for one player");
  assert.deepEqual(guestKeys, hostKeys, "same target -> identical hint sequence for every player");
  host.close();
  guest.close();
});

test("multiplayer: final-round flag, restart resets scores, host promotion, host-leave-at-end kicks", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "RAHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 2, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "RAGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  // All repeated message types are consumed (waitForTake) so later rounds/promotion
  // never re-match an earlier round's message.
  await waitForTake(hm, (m) => m.t === "roundStart" && m.round === 1);

  // Round 1: both solve -> roundEnd with final === false
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitForTake(hm, (m) => m.t === "feedback" && m.won === true);
  guest.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const end1 = await waitForTake(hm, (m) => m.t === "roundEnd" && m.round === 1);
  assert.equal(end1.final, false, "round 1 of 2 is not final");
  host.send(JSON.stringify({ t: "nextRound" }));
  await waitForTake(hm, (m) => m.t === "roundStart" && m.round === 2);

  // Round 2: both solve -> roundEnd with final === true
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitForTake(hm, (m) => m.t === "feedback" && m.won === true);
  guest.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const end2 = await waitForTake(hm, (m) => m.t === "roundEnd" && m.round === 2);
  assert.equal(end2.final, true, "last round is flagged final");
  assert.ok(end2.scoreboard.some((p) => p.guesses >= 2), "scores accumulated before restart");

  // Host restarts from the final window: scores wiped, back to round 1
  const mark = hm.length;
  host.send(JSON.stringify({ t: "restart" }));
  await waitForTake(hm, (m) => m.t === "restarted", 4000, mark);
  const r1again = await waitForTake(hm, (m) => m.t === "roundStart" && m.round === 1, 4000, mark);
  assert.equal(r1again.round, 1);
  const reset = await waitForTake(hm, (m) => m.t === "room" && m.room.players.every((p) => p.guesses === 0 && p.wins === 0), 4000, mark);
  assert.ok(reset, "restart resets guesses and round wins");

  // Host leaves MID-game -> the guest is promoted and can keep playing
  const gmark = gm.length;
  host.close();
  const promoted = await waitFor(gm, (m) => m.t === "promoted");
  const guestId = gm.find((m) => m.t === "joined").playerId;
  assert.equal(promoted.playerId, guestId, "remaining player is promoted to host");
  await waitForTake(gm, (m) => m.t === "room" && m.room.hostId === guestId, 4000, gmark);
  // The new host can still drive the game: solve the round alone (host is gone)
  guest.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitForTake(gm, (m) => m.t === "feedback" && m.won === true, 4000, gmark);
  await waitForTake(gm, (m) => m.t === "roundEnd", 4000, gmark);

  // Now finish the session (round 1 of 2 done; advance to round 2 and finish it)
  guest.send(JSON.stringify({ t: "nextRound" }));
  await waitForTake(gm, (m) => m.t === "roundStart" && m.round === 2, 4000, gmark);
  guest.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  const endFinal = await waitForTake(gm, (m) => m.t === "roundEnd", 4000, gmark);
  assert.equal(endFinal.final, true);
  // Host-leave rule for a DIFFERENT room: game over + host leaves -> everyone kicked
  const host2 = await connect();
  const hm2 = messages(host2);
  host2.send(JSON.stringify({
    t: "create",
    nickname: "KHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1 },
  }));
  const hj2 = await waitFor(hm2, (m) => m.t === "joined");
  const guest2 = await connect();
  const gm2 = messages(guest2);
  guest2.send(JSON.stringify({ t: "join", code: hj2.code, nickname: "KGuest" }));
  await waitFor(hm2, (m) => m.t === "room" && m.room.players.length === 2);
  host2.send(JSON.stringify({ t: "start" }));
  await waitFor(hm2, (m) => m.t === "roundStart");
  host2.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm2, (m) => m.t === "feedback" && m.won === true);
  guest2.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm2, (m) => m.t === "roundEnd"); // final=true (rounds=1)
  // Host leaves at game end -> session ends for everyone (kicked)
  host2.close();
  const kicked = await waitFor(gm2, (m) => m.t === "sessionEnd");
  assert.equal(kicked.reason, "hostLeft", "host leaving at game end ends the session");
  await new Promise((resolve) => {
    if (guest2.readyState === 3) return resolve();
    guest2.once("close", resolve);
    setTimeout(resolve, 2000);
  });
  assert.ok(guest2.readyState === 3, "players are disconnected when the host leaves at game end");
  guest.close();
});

test("multiplayer: give-up applies penalties, skips the round win, extra hint once", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "GUHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: true, special: false, rounds: 1, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "GUGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  const guestId = gm.find((m) => m.t === "joined").playerId;
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");

  // Guest burns the normal 3 hints, then takes the give-up popup's extra-hint
  // path: the list holds one descriptor beyond the cap, so a 4th arrives — and
  // only once per round.
  for (let i = 0; i < 3; i++) {
    guest.send(JSON.stringify({ t: "hint" }));
    await waitFor(gm, (m) => m.t === "hint" && !m.done);
  }
  guest.send(JSON.stringify({ t: "giveUpChoice" }));
  const extra = await waitFor(gm, (m) => m.t === "hint" && !m.done);
  assert.ok(extra.revealed && extra.revealed.key, "extra hint beyond the normal cap");
  guest.send(JSON.stringify({ t: "giveUpChoice" }));
  const again = await waitFor(gm, (m) => m.t === "hint" && m.done);
  assert.ok(again, "the extra hint is once per round");

  // Guest gives up: the round stays open for the host, who then solves it.
  guest.send(JSON.stringify({ t: "giveUp" }));
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(!hm.some((m) => m.t === "roundEnd"), "a give-up alone does not end the round");
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  const end = await waitFor(hm, (m) => m.t === "roundEnd");
  // The room state carries extraHintUsed so the client can gray out the popup button
  // (checked on the LAST room broadcast — giveUp triggers one, after the hint was used)
  const rs = hm.filter((m) => m.t === "room").at(-1);
  const me = rs.room.players.find((p) => p.nickname === "GUGuest");
  assert.equal(me.extraHintUsed, true, "roomState exposes extraHintUsed");
  const guestRow = end.rows.find((r) => r.playerId === guestId);
  const hostRow = end.rows.find((r) => r.playerId === hj.playerId);
  assert.equal(guestRow.gaveUp, true, "row flags the give-up");
  assert.equal(guestRow.guesses, null, "gave-up row carries no guesses");
  assert.equal(guestRow.won, false);
  assert.equal(hostRow.won, true, "the solver takes the round win");
  const gs = end.scoreboard.find((p) => p.playerId === guestId);
  assert.ok(gs.guesses >= 10, "give-up penalty added guesses to the session total");
  assert.ok(gs.timeMs >= 300000, "give-up penalty added 5 minutes to the session total");
  host.close();
  guest.close();
});

test("multiplayer: a never-playing joiner does not top the final scoreboard (UX gate 2026-12-29)", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "SFHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "SFGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  // Joins mid-round: waiting room, and with rounds=1 they NEVER play a round
  const late = await connect();
  const lm = messages(late);
  late.send(JSON.stringify({ t: "join", code: hj.code, nickname: "SFLate" }));
  await waitFor(lm, (m) => m.t === "joined");
  // Both active players solve; the (final) round ends
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  guest.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(gm, (m) => m.t === "feedback" && m.won === true);
  const end = await waitFor(hm, (m) => m.t === "roundEnd");
  const sb = end.scoreboard;
  assert.equal(sb[sb.length - 1].nickname, "SFLate", "the never-playing joiner sorts to the bottom");
  assert.notEqual(sb[0].nickname, "SFLate", "…and cannot win the game with 0 guesses");
  host.close();
  guest.close();
  late.close();
});

test("multiplayer: briefing gate blocks start until everyone is 'Understood'; countdown precedes every round", async () => {
  // Dedicated server WITHOUT the MP_SKIP_READY_GATE bypass (the suite's main server
  // skips the gate so the pre-gate tests stay unchanged).
  const gatePort = 3298;
  const srv = spawn(process.execPath, ["dist/server.js"], {
    env: { ...process.env, PORT: String(gatePort), MP_TEST_TARGET_ID: shipIds[0], MP_COUNTDOWN_MS: "50" },
    stdio: "ignore",
  });
  try {
    for (let i = 0; i < 50; i++) {
      try { const r = await fetch(`http://localhost:${gatePort}/`); if (r.ok) break; } catch { /* not up yet */ }
      await new Promise((res) => setTimeout(res, 100));
    }
    const open = () => new Promise((resolve, reject) => {
      const s = new WebSocket(`ws://localhost:${gatePort}/`);
      s.once("open", () => resolve(s));
      s.once("error", reject);
    });
    const host = await open();
    const hm = messages(host);
    host.send(JSON.stringify({ t: "create", nickname: "GateHost",
      settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1 },
    }));
    const hj = await waitFor(hm, (m) => m.t === "joined");
    const guest = await open();
    const gm = messages(guest);
    guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "GateGuest" }));
    await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
    // Nobody has pressed "Understood" -> start is rejected
    host.send(JSON.stringify({ t: "start" }));
    const err = await waitFor(hm, (m) => m.t === "error" && m.code === "notReady");
    assert.ok(err, "start blocked while someone hasn't understood");
    // Both ready -> start proceeds, and a countdown precedes the round. Wait for the
    // room broadcast to show everyone ready FIRST (the client's Start button is
    // gated the same way) —” otherwise the host's start can overtake the guest's
    // ready message, which travels on a different socket with no ordering guarantee.
    host.send(JSON.stringify({ t: "ready" }));
    guest.send(JSON.stringify({ t: "ready" }));
    await waitFor(hm, (m) => m.t === "room" && m.room.players.every((p) => p.ready));
    host.send(JSON.stringify({ t: "start" }));
    const cd = await waitFor(hm, (m) => m.t === "countdown");
    assert.equal(cd.seconds, 3);
    const rs = await waitFor(hm, (m) => m.t === "roundStart");
    assert.equal(rs.round, 1);
    host.close();
    guest.close();
  } finally {
    srv.kill();
  }
});

test("multiplayer: mid-game joiner waits for the next round; per-guess timer penalises +1 and resets", async () => {
  // --- waiting room ---
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "WRHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 2, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const g1 = await connect();
  const g1m = messages(g1);
  g1.send(JSON.stringify({ t: "join", code: hj.code, nickname: "WRGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  // Late joiner DURING guessing: allowed, flagged waiting, skips the briefing gate
  const late = await connect();
  const lm = messages(late);
  late.send(JSON.stringify({ t: "join", code: hj.code, nickname: "WRLate" }));
  await waitFor(lm, (m) => m.t === "joined");
  const lateRoom = await waitFor(lm, (m) => m.t === "room" && m.room.players.some((p) => p.nickname === "WRLate"));
  const lateP = lateRoom.room.players.find((p) => p.nickname === "WRLate");
  assert.equal(lateP.waiting, true, "mid-game joiner is flagged waiting");
  assert.equal(lateP.ready, true, "waiting joiner skips the briefing gate");
  // The two active players solve; the round ends WITHOUT the waiting joiner
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  g1.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(g1m, (m) => m.t === "feedback" && m.won === true);
  const end = await waitFor(hm, (m) => m.t === "roundEnd");
  assert.equal(end.finished, 2, "the waiting joiner does not hold the round open");
  // Next round: the waiting joiner is in
  host.send(JSON.stringify({ t: "nextRound" }));
  await waitFor(hm, (m) => m.t === "countdown");
  const rs2 = await waitFor(lm, (m) => m.t === "roundStart");
  assert.equal(rs2.round, 2, "the waiting joiner takes part from the next round");
  host.close();
  g1.close();
  late.close();

  // --- per-guess timer ---
  const host2 = await connect();
  const hm2 = messages(host2);
  host2.send(JSON.stringify({
    t: "create",
    nickname: "TMHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1, guessTimerSec: 2 },
  }));
  const hj2 = await waitFor(hm2, (m) => m.t === "joined");
  const guest2 = await connect();
  const gm2 = messages(guest2);
  guest2.send(JSON.stringify({ t: "join", code: hj2.code, nickname: "TMGuest" }));
  await waitFor(hm2, (m) => m.t === "room" && m.room.players.length === 2);
  host2.send(JSON.stringify({ t: "start" }));
  await waitFor(hm2, (m) => m.t === "roundStart");
  const guestId2 = gm2.find((m) => m.t === "joined").playerId;
  // No guesses for >2 s: timeout fires with +1, timer resets. NOTE: waitFor resolves
  // on the FIRST match, so count the events instead of waiting twice on the same list.
  const timeoutMsgs = () => hm2.filter((m) => m.t === "guessTimeout" && m.playerId === guestId2);
  const waitCount = async (n) => {
    for (let i = 0; i < 100; i++) {
      if (timeoutMsgs().length >= n) return;
      await new Promise((res) => setTimeout(res, 100));
    }
    throw new Error(`timeout waiting for ${n} guessTimeout events`);
  };
  await waitCount(1);
  assert.equal(timeoutMsgs()[0].roundGuesses, 1, "first timeout charges +1 guess");
  await waitCount(2);
  assert.equal(timeoutMsgs()[1].roundGuesses, 2, "timer reset: the next timeout charges another +1");
  host2.close();
  guest2.close();
});

test("multiplayer: late joiner stays in the waiting room until the NEXT round (user report 2026-12-29)", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "LJHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 2, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "LJGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart" && m.round === 1);
  // Late joiner DURING round 1: waiting room, not the current round
  const late = await connect();
  const lm = messages(late);
  late.send(JSON.stringify({ t: "join", code: hj.code, nickname: "LJLate" }));
  await waitFor(lm, (m) => m.t === "joined");
  const lateRoom = await waitFor(lm, (m) => m.t === "room" && m.room.players.some((p) => p.nickname === "LJLate"));
  assert.equal(lateRoom.room.players.find((p) => p.nickname === "LJLate").waiting, true);
  await new Promise((r) => setTimeout(r, 300)); // give a stray roundStart time to arrive
  assert.ok(!lm.some((m) => m.t === "roundStart"), "late joiner must not be pulled into the current round");
  // Round 1 ends (both solve the shared target), then round 2 admits the late joiner
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  guest.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "roundEnd");
  host.send(JSON.stringify({ t: "nextRound" }));
  const rs2 = await waitFor(lm, (m) => m.t === "roundStart" && m.round === 2, 6000);
  assert.equal(rs2.round, 2, "late joiner takes part from the next round");
  const lateRoom2 = await waitFor(lm, (m) => m.t === "room" && m.room.players.find((p) => p.nickname === "LJLate")?.waiting === false);
  assert.ok(lateRoom2, "waiting flag cleared at the next round");
  host.close();
  guest.close();
  late.close();
});

test("multiplayer: style-2 picks may duplicate and the derangement stays true (user request 2026-12-29)", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "UPHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 2 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "UPGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.phase === "picking");
  // DUPLICATE picks are allowed (user request 2026-12-29): both players pick the
  // same ship; the round must still start and every pick must be in play.
  host.send(JSON.stringify({ t: "pick", shipId: shipIds[0] }));
  guest.send(JSON.stringify({ t: "pick", shipId: shipIds[0] }));
  const rs = await waitFor(hm, (m) => m.t === "roundStart", 6000);
  const gid = gm.find((m) => m.t === "joined").playerId;
  const targets = [rs.assignments[hj.playerId], rs.assignments[gid]];
  assert.deepEqual([...targets].sort(), [shipIds[0], shipIds[0]], "both picks in play as targets");
  host.close();
  guest.close();

  // With DISTINCT picks the derangement stays true: nobody gets their own ship.
  const host2 = await connect();
  const hm2 = messages(host2);
  host2.send(JSON.stringify({
    t: "create",
    nickname: "UP2Host",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 2 },
  }));
  const hj2 = await waitFor(hm2, (m) => m.t === "joined");
  const guest2 = await connect();
  const gm2 = messages(guest2);
  guest2.send(JSON.stringify({ t: "join", code: hj2.code, nickname: "UP2Guest" }));
  await waitFor(hm2, (m) => m.t === "room" && m.room.players.length === 2);
  host2.send(JSON.stringify({ t: "start" }));
  await waitFor(hm2, (m) => m.t === "room" && m.room.phase === "picking");
  host2.send(JSON.stringify({ t: "pick", shipId: shipIds[0] }));
  guest2.send(JSON.stringify({ t: "pick", shipId: shipIds[1] }));
  const rs2 = await waitFor(hm2, (m) => m.t === "roundStart");
  const gid2 = gm2.find((m) => m.t === "joined").playerId;
  assert.notEqual(rs2.assignments[hj2.playerId], shipIds[0], "host does not get their own pick");
  assert.notEqual(rs2.assignments[gid2], shipIds[1], "guest does not get their own pick");
  assert.notEqual(rs2.assignments[hj2.playerId], rs2.assignments[gid2], "no two players share a ship");
  // Giver attribution: each player's ship came from the OTHER player
  assert.equal(rs2.givers[hj2.playerId], gid2);
  assert.equal(rs2.givers[gid2], hj2.playerId);
  host2.close();
  guest2.close();
});

test("multiplayer: stop works from the round-end (final) phase (user report 2026-12-29)", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "SF2Host",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "SF2Guest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  guest.send(JSON.stringify({ t: "giveUp" }));
  const end = await waitFor(hm, (m) => m.t === "roundEnd");
  assert.equal(end.final, true);
  // The host stops FROM the final (round-end) phase —” the window the user reported as dead
  host.send(JSON.stringify({ t: "stop" }));
  const fin = await waitFor(hm, (m) => m.t === "sessionEnd");
  assert.equal(fin.reason, "hostStopped");
  host.close();
  guest.close();
});

test("multiplayer: idle player gets a 1-minute warning, activity resets, then removal (user request 2026-12-29)", async () => {
  const port = 3294;
  const srv = spawn(process.execPath, ["dist/server.js"], {
    env: { ...process.env, PORT: String(port), MP_TEST_TARGET_ID: shipIds[0], MP_COUNTDOWN_MS: "50", MP_SKIP_READY_GATE: "1", MP_IDLE_KICK_MS: "2500", MP_IDLE_WARN_MS: "1200" },
    stdio: "ignore",
  });
  try {
    for (let i = 0; i < 50; i++) {
      try { const r = await fetch(`http://localhost:${port}/`); if (r.ok) break; } catch { /* not up */ }
      await new Promise((res) => setTimeout(res, 100));
    }
    const open = () => new Promise((res, rej) => {
      const s = new WebSocket(`ws://localhost:${port}/`);
      s.once("open", () => res(s));
      s.once("error", rej);
    });
    const host = await open();
    const hm = messages(host);
    host.send(JSON.stringify({
      t: "create",
      nickname: "IKHost",
      settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1 },
    }));
    const hj = await waitFor(hm, (m) => m.t === "joined");
    const guest = await open();
    const gm = messages(guest);
    guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "IKGuest" }));
    await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
    host.send(JSON.stringify({ t: "start" }));
    await waitFor(hm, (m) => m.t === "roundStart");
    // Host solves; the guest never acts -> warning first (1 min scaled down by env)
    host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
    await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
    const warn = await waitFor(gm, (m) => m.t === "idleWarning", 6000);
    assert.ok(warn.secondsLeft >= 1 && warn.secondsLeft <= 2, `warning carries the remaining seconds (got ${warn.secondsLeft})`);
    // Activity resets the clock: no kick at the ORIGINAL anchor any more
    guest.send(JSON.stringify({ t: "activity" }));
    await new Promise((res) => setTimeout(res, 1600));
    assert.ok(!gm.some((m) => m.t === "kicked"), "activity reset the idle clock (no kick yet)");
    // ...but continued inactivity still removes the player after the full window
    const kick = await waitFor(gm, (m) => m.t === "kicked" && m.reason === "idle", 6000);
    assert.ok(kick, "idle player is removed after the full window");
    const left = await waitFor(hm, (m) => m.t === "playerLeft" && m.nickname === "IKGuest", 4000);
    assert.ok(left, "room is told the idle player left");
    host.close();
    guest.close();
  } finally {
    srv.kill();
  }
});

test("multiplayer: host edits settings from the game-over window before restarting (user request 2026-12-29)", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "ESHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "ESGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  host.send(JSON.stringify({ t: "start" }));
  await waitFor(hm, (m) => m.t === "roundStart");
  host.send(JSON.stringify({ t: "guess", shipId: shipIds[0] }));
  await waitFor(hm, (m) => m.t === "feedback" && m.won === true);
  guest.send(JSON.stringify({ t: "giveUp" }));
  const end = await waitFor(hm, (m) => m.t === "roundEnd");
  assert.equal(end.final, true);
  // Invalid settings are rejected (room stays on the final window)
  host.send(JSON.stringify({ t: "restart", settings: { ships: true, vehicles: false, rounds: 99, style: 1 } }));
  const bad = await waitFor(hm, (m) => m.t === "error" && m.code === "badRounds");
  assert.ok(bad, "invalid rounds rejected");
  // Valid edit: 3 rounds + manufacturer search on -> everyone told, new game starts
  // with the new settings (style stays 1 so the round starts immediately)
  const rsBefore = hm.filter((m) => m.t === "roundStart").length;
  host.send(JSON.stringify({
    t: "restart",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: true, hints: false, special: false, rounds: 3, style: 1, guessTimerSec: 0 },
  }));
  await waitFor(hm, (m) => m.t === "settingsChanged");
  await waitFor(gm, (m) => m.t === "settingsChanged");
  await waitFor(hm, (m) => m.t === "restarted");
  // A NEW roundStart (the list already holds the original round 1)
  await new Promise((res, rej) => {
    const iv = setInterval(() => {
      if (hm.filter((m) => m.t === "roundStart").length > rsBefore) { clearInterval(iv); res(); }
    }, 20);
    setTimeout(() => { clearInterval(iv); rej(new Error("timeout waiting for new roundStart")); }, 4000);
  });
  const rs = hm.filter((m) => m.t === "roundStart").at(-1);
  assert.equal(rs.options.mfrSearch, true, "new options reach the clients");
  const room = hm.filter((m) => m.t === "room").at(-1);
  assert.equal(room.room.rounds, 3, "rounds updated");
  assert.equal(room.room.style, 1, "style kept");
  host.close();
  guest.close();
});

test("multiplayer: the last player leaving terminates the session (user request 2026-12-29)", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "LPHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const guest = await connect();
  const gm = messages(guest);
  guest.send(JSON.stringify({ t: "join", code: hj.code, nickname: "LPGuest" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 2);
  // Guest leaves first: the host is still here, so the session lives on
  guest.send(JSON.stringify({ t: "leave" }));
  await waitFor(hm, (m) => m.t === "playerLeft" && m.nickname === "LPGuest");
  assert.ok(!hm.some((m) => m.t === "sessionEnd"), "session survives while one player remains");
  // The host is now the LAST player: leaving must terminate the session (no hanging
  // room). The leaver's own socket is skipped by broadcasts, so the proof is that the
  // room no longer exists: a fresh join gets "noRoom".
  host.send(JSON.stringify({ t: "leave" }));
  await new Promise((r) => setTimeout(r, 500));
  const probe = await connect();
  const pm = messages(probe);
  probe.send(JSON.stringify({ t: "join", code: hj.code, nickname: "LPProbe" }));
  const gone = await waitFor(pm, (m) => m.t === "error", 4000);
  assert.equal(gone.code, "noRoom", "the room is gone once the last player leaves");
  probe.close();
  guest.close();
  host.close();
});

test("multiplayer: room capacity is 8 including the host", async () => {
  const host = await connect();
  const hm = messages(host);
  host.send(JSON.stringify({
    t: "create",
    nickname: "CapHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: 1, style: 1 },
  }));
  const hj = await waitFor(hm, (m) => m.t === "joined");
  const sockets = [host];
  for (let i = 0; i < 6; i++) {
    const g = await connect();
    sockets.push(g);
    g.send(JSON.stringify({ t: "join", code: hj.code, nickname: `Cap${i}` }));
    await waitFor(hm, (m) => m.t === "room" && m.room.players.length === i + 2);
  }
  // 7th guest = 8th player: allowed; 9th connection: rejected
  const g7 = await connect();
  sockets.push(g7);
  g7.send(JSON.stringify({ t: "join", code: hj.code, nickname: "Cap7" }));
  await waitFor(hm, (m) => m.t === "room" && m.room.players.length === 8);
  const g8 = await connect();
  const g8m = messages(g8);
  g8.send(JSON.stringify({ t: "join", code: hj.code, nickname: "Cap8" }));
  const full = await waitFor(g8m, (m) => m.t === "error" && m.code === "full");
  assert.ok(full, "9th player rejected");
  for (const s of sockets) s.close();
  g8.close();
});






