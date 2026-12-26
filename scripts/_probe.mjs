// temp probe: fetch all pages once, cache to scripts/_raw-cache.json
import { writeFile } from "node:fs/promises";
const API = "https://api.star-citizen.wiki/api/vehicles";
const UA = "sc-ship-guesser/0.1 (private fan project)";
const records = [];
let page = 1;
for (;;) {
  const url = `${API}?page[size]=50&page[number]=${page}`;
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  const batch = body.data ?? [];
  records.push(...batch);
  const total = body.meta?.last_page ?? page;
  console.error(`page ${page}/${total}`);
  if (page >= total || batch.length === 0) break;
  page++;
  await new Promise((r) => setTimeout(r, 400));
}
await writeFile(new URL("./_raw-cache.json", import.meta.url), JSON.stringify(records));
console.error("cached", records.length);