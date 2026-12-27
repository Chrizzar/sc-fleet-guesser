// mp-join.js — minimal joining client for local manual verification:
// usage: node scripts/mp-join.js <CODE> <nickname>
// Joins the room, prints server events, stays connected until closed.
import WebSocket from "ws";

const [, , code, nick] = process.argv;
const ws = new WebSocket("ws://localhost:3000/");
ws.on("open", () => {
  ws.send(JSON.stringify({ t: "join", code, nickname: nick || "JoinerBot" }));
  console.log("[joiner] joined", code, "as", nick || "JoinerBot");
});
ws.on("message", (d) => {
  const m = JSON.parse(String(d));
  if (m.t === "error") {
    console.error("[joiner] error:", m.code, m.message);
    process.exit(1);
  }
  console.log("[joiner]", m.t, m.phase ?? m.round ?? "");
});
ws.on("close", () => {
  console.log("[joiner] closed");
  process.exit(0);
});