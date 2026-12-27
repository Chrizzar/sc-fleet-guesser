// mp-bot.js — manual demo bot: hosts a room over WebSocket so a human (or the
// browser tooling) can join from the UI and verify the multiplayer flow end to end.
// Usage: node scripts/mp-bot.js [rounds=2]
// Prints the room code and two ship names for typing in the UI, then follows the
// session: start -> guess -> (waits for the human's guess) -> roundEnd -> nextRound
// ... -> stop -> sessionEnd. Manual QA helper; not part of the automated suite.
import WebSocket from "ws";

const PORT = process.env.PORT ?? 3000;
const ROUNDS = Number(process.argv[2] ?? 2);
const ws = new WebSocket(`ws://localhost:${PORT}/`);
const log = (...a) => console.log("[bot]", ...a);

let shipEntries = [];
ws.on("open", async () => {
  const data = await (await fetch(`http://localhost:${PORT}/data/ships.json`)).json();
  shipEntries = data.entries.filter((e) => e.type === "ship").slice(0, 2);
  ws.send(JSON.stringify({
    t: "create",
    nickname: "BotHost",
    settings: { ships: true, vehicles: false, includeUnreleased: false, mfrSearch: false, hints: false, special: false, rounds: ROUNDS, style: 1 },
  }));
  log("HUMAN SHIP NAMES:", shipEntries.map((e) => e.name).join(" | "));
});

ws.on("message", (d) => {
  const m = JSON.parse(String(d));
  if (m.t === "joined") return log("joined as host, room", m.code);
  if (m.t === "room" && m.room.players.filter((p) => p.connected && !p.left).length >= 2 && m.room.phase === "lobby") {
    log("second player in — starting");
    ws.send(JSON.stringify({ t: "start" }));
    return;
  }
  if (m.t === "roundStart") {
    localRound = m.round;
    log("round", m.round, "— bot guessing");
    ws.send(JSON.stringify({ t: "guess", shipId: shipEntries[(m.round - 1) % shipEntries.length].id }));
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