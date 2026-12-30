// mp-bot.js — manual demo bot: hosts a room over WebSocket so a human (or the
// browser tooling) can join from the UI and verify the multiplayer flow end to end.
// Usage: node scripts/mp-bot.js [rounds=2] [style=1|2]
// Prints the room code and two ship names for typing in the UI, then follows the
// session: start -> guess -> (waits for the human's guess) -> roundEnd -> nextRound
// ... -> stop -> sessionEnd. In style 2 the bot also picks a ship and guesses the
// ship assigned to it. Manual QA helper; not part of the automated suite.
import WebSocket from "ws";

const PORT = process.env.PORT ?? 3000;
const ROUNDS = Number(process.argv[2] ?? 2);
const STYLE = Number(process.argv[3] ?? 1);
const ws = new WebSocket(`ws://localhost:${PORT}/`);
const log = (...a) => console.log("[bot]", ...a);

let shipEntries = [];
let myId = null;
let botPicked = false;
ws.on("open", async () => {
  const data = await (await fetch(`http://localhost:${PORT}/data/vehicles.json`)).json();
  shipEntries = data.entries.filter((e) => e.type === "ship").slice(0, 2);
  ws.send(JSON.stringify({
    t: "create",
    nickname: "BotHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: ROUNDS, style: STYLE },
  }));
  log("HUMAN SHIP NAMES:", shipEntries.map((e) => e.name).join(" | "));
});

ws.on("message", (d) => {
  const m = JSON.parse(String(d));
  if (m.t === "joined") {
    myId = m.playerId;
    return log("joined as host, room", m.code);
  }
  if (m.t === "room" && m.room.phase === "picking" && STYLE === 2 && !botPicked) {
    botPicked = true;
    ws.send(JSON.stringify({ t: "pick", shipId: shipEntries[0].id }));
    return;
  }
  if (m.t === "room" && m.room.players.filter((p) => p.connected && !p.left).length >= 2 && m.room.phase === "lobby") {
    log("second player in — starting");
    ws.send(JSON.stringify({ t: "start" }));
    return;
  }
  if (m.t === "roundStart") {
    localRound = m.round;
    botPicked = false;
    const shipId = STYLE === 2 ? m.assignments?.[myId] : shipEntries[(m.round - 1) % shipEntries.length].id;
    log("round", m.round, "— bot guessing", shipId);
    ws.send(JSON.stringify({ t: "guess", shipId }));
    return;
  }
  if (m.t === "roundEnd") {
    log("roundEnd rows:", JSON.stringify(m.rows), "score:", JSON.stringify(m.scoreboard));
    if (localRound < ROUNDS) {
      ws.send(JSON.stringify({ t: "nextRound" }));
      return;
    }
    ws.send(JSON.stringify({ t: "stop" }));
    return;
  }
  if (m.t === "sessionEnd") {
    log("sessionEnd:", JSON.stringify(m.scoreboard));
    ws.close();
    process.exit(0);
  }
});

let localRound = 0;