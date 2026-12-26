// Temporary: dump raw vehicle records for offline analysis.
import { writeFile } from "node:fs/promises";
const API = "https://api.star-citizen.wiki/api/vehicles";
const UA = "sc-ship-guesser/0.1 (private fan project)";
const records = [];
let page = 1;
for (;;) {
  const res = await fetch(`${API}?page[size]=50&page[number]=${page}`, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!res.ok) { console.error("HTTP", res.status, page); process.exit(1); }
  const body = await res.json();
  const batch = body.data ?? [];
  records.push(...batch);
  const totalPages = body.meta?.last_page ?? page;
  process.stdout.write(`page ${page}/${totalPages} (${records.length})\n`);
  if (page >= totalPages || batch.length === 0) break;
  page++;
  await new Promise((r) => setTimeout(r, 300));
}
await writeFile("scripts/_tmp_raw_vehicles.json", JSON.stringify(records));
process.stdout.write(`saved ${records.length} records\n`);