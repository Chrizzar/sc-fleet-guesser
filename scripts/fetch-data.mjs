// fetch-data.mjs — builds data/ships.json from the Star Citizen Wiki API.
// Source: https://api.star-citizen.wiki (credit required for public use; non-commercial fan use).
// Also downloads ship thumbnails and manufacturer logos into public/.
// Usage: node scripts/fetch-data.mjs [--no-images]

import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const IMG_DIR = path.join(ROOT, "public", "images", "ships");
const LOGO_DIR = path.join(ROOT, "public", "logos");
const API = "https://api.star-citizen.wiki/api/vehicles";
const WITH_IMAGES = !process.argv.includes("--no-images");

const UA = "sc-ship-guesser/0.1 (private fan project; contact: local)";

async function getJson(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

// ---- 1. Fetch all vehicle records (paginated) ----
async function fetchAllVehicles() {
  const records = [];
  let page = 1;
  for (;;) {
    const url = `${API}?page[size]=50&page[number]=${page}`;
    const body = await getJson(url);
    const batch = body.data ?? [];
    records.push(...batch);
    const totalPages = body.meta?.last_page ?? page;
    process.stdout.write(`  page ${page}/${totalPages} (${records.length} records)\n`);
    if (page >= totalPages || batch.length === 0) break;
    page++;
    await new Promise((r) => setTimeout(r, 300)); // be polite
  }
  return records;
}

// ---- 2. Release-year derivation ----
const ALPHA_YEAR = {
  "2.6": 2017, "3.0": 2018, "3.1": 2018, "3.2": 2018, "3.3": 2019, "3.4": 2019,
  "3.5": 2020, "3.6": 2021, "3.7": 2021, "3.8": 2022, "3.9": 2022, "3.10": 2022,
  "3.11": 2022, "3.12": 2022, "3.13": 2022, "3.14": 2022, "3.15": 2022, "3.16": 2022,
  "3.17": 2023, "3.18": 2023, "3.19": 2023, "3.20": 2024, "3.21": 2024, "3.22": 2024,
  "3.23": 2024, "3.24": 2024, "3.25": 2025, "3.26": 2025, "3.27": 2025, "3.28": 2025,
  "3.29": 2025, "4.0": 2025, "4.1": 2025, "4.2": 2025, "4.3": 2025, "4.4": 2025,
  "4.5": 2025, "4.6": 2026, "4.7": 2026, "4.8": 2026, "4.9": 2026, "4.10": 2026,
};

function yearFromDate(s) {
  if (!s) return null;
  const m = /^(\d{4})/.exec(String(s));
  return m ? Number(m[1]) : null;
}

function yearFromVersion(v) {
  if (!v) return null;
  const m = /Alpha\s+(\d+\.\d+)/i.exec(String(v));
  if (!m) return null;
  return ALPHA_YEAR[m[1]] ?? null;
}

function deriveReleaseYear(rec) {
  const cur = rec.curated_data ?? {};
  return yearFromDate(cur.sale_date) ?? yearFromDate(cur.concept_date) ?? yearFromVersion(cur.added_in_version);
}

// ---- 3. Map + dedupe ----
// Some fields are locale-keyed objects ({en_EN, de_DE, ...}) — take English.
const en = (v) => (v && typeof v === "object" && !Array.isArray(v) ? (v.en_EN ?? Object.values(v)[0] ?? null) : v);

function mapRecord(rec) {
  const status = String(en(rec.production_status) ?? "");
  const unreleased = status !== "flight-ready";
  const roles = [];
  if (rec.role) roles.push(String(en(rec.role)));
  for (const f of rec.foci ?? []) {
    const fv = en(f);
    if (fv && !roles.includes(fv)) roles.push(fv);
  }
  const crewMin = rec.crew?.min ?? null;
  const crewMax = rec.crew?.max ?? crewMin;
  return {
    id: rec.slug || rec.name.toLowerCase().replace(/\s+/g, "-"),
    name: rec.name,
    type: rec.is_spaceship ? "ship" : "vehicle",
    manufacturer: rec.manufacturer?.name ?? "Unknown",
    manufacturerCode: rec.manufacturer?.code ?? null,
    roles,
    lengthM: rec.sizes?.length > 0 ? rec.sizes.length : null,
    costUSD: typeof rec.msrp === "number" ? rec.msrp : null,
    cargoSCU: typeof rec.cargo_capacity === "number" && rec.cargo_capacity > 0 ? rec.cargo_capacity : 0,
    crewMin,
    crewMax,
    unreleased,
    releaseYear: unreleased ? null : deriveReleaseYear(rec),
    image: null, // filled in step 4
    logo: null,  // filled in step 5
    source: { api: "api.star-citizen.wiki", page: rec.curated_data?.page_url ?? null },
  };
}

const norm2 = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");

function dedupe(records) {
  const norm = norm2;
  const byKey = new Map();
  for (const rec of records) {
    const e = mapRecord(rec);
    // Key on distinct ship-matrix model names; prefer canonical over display/BIS variants.
    const key = norm(rec.shipmatrix_name ?? rec.name);
    const score =
      (rec.production_status === "flight-ready" ? 2 : 0) +
      (/display|bis|concept|placeholder/.test(rec.slug ?? "") ? -2 : 0);
    const prev = byKey.get(key);
    if (!prev || score > prev._score) byKey.set(key, { ...e, _score: score, _key: key });
  }
  const out = [...byKey.values()].map(({ _score, ...e }) => e);
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

// ---- 4. Download ship thumbnails ----
async function downloadThumbs(entries) {
  if (!WITH_IMAGES) return entries;
  await mkdir(IMG_DIR, { recursive: true });
  let ok = 0, fail = 0;
  const queue = entries.filter((e) => e._imgUrl);
  const worker = async () => {
    while (queue.length) {
      const e = queue.shift();
      const url = e._imgUrl;
      const ext = (/\.(webp|png|jpe?g)/i.exec(new URL(url).pathname)?.[0] ?? ".webp").toLowerCase();
      const dest = path.join(IMG_DIR, `${e.id}${ext}`);
      try {
        if (!existsSync(dest)) {
          const res = await fetch(url, { headers: { "User-Agent": UA } });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = Buffer.from(await res.arrayBuffer());
          await writeFile(dest, buf);
        }
        e.image = `images/ships/${e.id}${ext}`;
        ok++;
      } catch (err) {
        fail++;
        e.image = null;
      }
      await new Promise((r) => setTimeout(r, 60));
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  process.stdout.write(`  images: ${ok} ok, ${fail} failed\n`);
  return entries;
}

// ---- 5. Manufacturer logos from Citizens-Hub/App ----
async function fetchLogos(entries) {
  const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  try {
    const listing = await getJson("https://api.github.com/repos/Citizens-Hub/App/contents/public/rsi-manufacturers");
    if (!Array.isArray(listing)) throw new Error("unexpected listing");
    await mkdir(LOGO_DIR, { recursive: true });
    const bySlug = new Map();
    for (const f of listing) if (f.name.endsWith(".svg")) bySlug.set(slugify(f.name.replace(/\.svg$/, "")), f.download_url);
    let ok = 0;
    for (const e of entries) {
      const s = slugify(e.manufacturer);
      const url = bySlug.get(s);
      if (!url) continue;
      const dest = path.join(LOGO_DIR, `${s}.svg`);
      try {
        if (!existsSync(dest)) {
          const res = await fetch(url, { headers: { "User-Agent": UA } });
          if (!res.ok) continue;
          await writeFile(dest, Buffer.from(await res.arrayBuffer()));
        }
        e.logo = `logos/${s}.svg`;
        ok++;
      } catch { /* leave null */ }
    }
    process.stdout.write(`  logos matched: ${ok}\n`);
  } catch (err) {
    process.stdout.write(`  logos: unavailable (${err.message}); manufacturer cells will use text badges\n`);
  }
  return entries;
}

// ---- main ----
async function main() {
  process.stdout.write("Fetching vehicles from api.star-citizen.wiki ...\n");
  const raw = await fetchAllVehicles();
  process.stdout.write(`Total raw records: ${raw.length}\n`);

  // Exclude powersuits (DEC-009); keep ships + ground vehicles.
  const inScope = raw.filter((r) => !r.is_power_suit);
  let entries = dedupe(inScope);
  process.stdout.write(`After dedupe/filter: ${entries.length}\n`);

  // Attach image URLs before downloading (images is an array of image objects).
  const imgUrlByKey = new Map();
  for (const r of inScope) {
    const img = Array.isArray(r.images) ? r.images[0] : r.images;
    const u = img?.thumbnail_url ?? img?.original_url ?? null;
    if (u) {
      const k = norm2(r.shipmatrix_name ?? r.name);
      if (!imgUrlByKey.has(k)) imgUrlByKey.set(k, u);
    }
  }
  for (const e of entries) e._imgUrl = imgUrlByKey.get(e._key) ?? null;

  entries = await downloadThumbs(entries);
  entries = await fetchLogos(entries);
  for (const e of entries) { delete e._imgUrl; delete e._key; }

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(path.join(DATA_DIR, "ships.json"), JSON.stringify({ generated: new Date().toISOString(), source: "api.star-citizen.wiki", count: entries.length, entries }, null, 1));

  const report = {
    total: entries.length,
    ships: entries.filter((e) => e.type === "ship").length,
    vehicles: entries.filter((e) => e.type === "vehicle").length,
    unreleased: entries.filter((e) => e.unreleased).length,
    missingImage: entries.filter((e) => !e.image).length,
    missingLogoManufacturers: [...new Set(entries.filter((e) => !e.logo).map((e) => e.manufacturer))],
    missingReleaseYear: entries.filter((e) => !e.unreleased && !e.releaseYear).map((e) => e.name),
    missingCost: entries.filter((e) => e.costUSD === null).length,
  };
  await writeFile(path.join(DATA_DIR, "fetch-report.json"), JSON.stringify(report, null, 2));
  process.stdout.write(`Wrote data/ships.json (${entries.length} entries) and data/fetch-report.json\n`);
}

main().catch((err) => { console.error(err); process.exit(1); });