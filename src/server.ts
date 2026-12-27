// server.ts — static file server (single-player) + multiplayer WebSocket layer (PROJ-002a).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { attachMultiplayer } from "./mp.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = Number(process.env.PORT ?? 3000);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    let pathname = decodeURIComponent(url.pathname);

    if (pathname === "/") pathname = "/index.html";

    // Route map: /data/* and /public/* served from repo; everything else from public/.
    let filePath: string;
    if (pathname.startsWith("/data/")) {
      filePath = path.join(ROOT, pathname);
    } else if (pathname.startsWith("/public/")) {
      filePath = path.join(ROOT, pathname);
    } else {
      filePath = path.join(ROOT, "public", pathname);
    }

    // Prevent path traversal.
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    const buf = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(buf);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
});

attachMultiplayer(server);

server.listen(PORT, () => {
  console.log(`SC Ship Guesser running at http://localhost:${PORT} (static + multiplayer ws)`);
});