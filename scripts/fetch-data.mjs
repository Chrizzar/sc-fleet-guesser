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
  return yearFromDate(en(cur.sale_date)) ?? yearFromDate(en(cur.concept_date)) ?? yearFromVersion(en(cur.added_in_version));
}

// ---- 2b. Cost derivation ----
// USD-only chain (UI renders `$<costUSD>`): msrp → curated original pledge price →
// warbond price → pledge-store SKU whose title matches this ship.
// NOTE: uex_prices is deliberately NOT used — those are in-game aUEC values, not USD.
function deriveCost(rec) {
  if (typeof rec.msrp === "number") return rec.msrp;
  const cd = rec.curated_data ?? {};
  if (typeof cd.original_pledge_price === "number") return cd.original_pledge_price;
  if (typeof rec.warbond_price === "number") return rec.warbond_price;
  const nm = norm2(rec.name);
  const sku = (Array.isArray(rec.skus) ? rec.skus : [])
    .filter((s) => typeof s?.price === "number" && nm && norm2(s.title ?? "").startsWith(nm))
    .sort((a, b) => Number(b.available ?? false) - Number(a.available ?? false) || a.price - b.price)[0];
  return sku?.price ?? null;
}

// ---- 2c. Base-model fallback for paint/event variants ----
// Names like "MOLE Alliance", "Corsair PYAM Exec", "Dragonfly Star Kitten",
// "Reclaimer 2949 Best In Show Edition" are variants of a base ship; strip known
// trailing variant tokens to find the base record and borrow its missing fields.
const VARIANT_SUFFIX = new Set([
  "wikelo", "pyam", "exec", "special", "war", "sneak", "work", "savior", "speedy",
  "alliance", "edition", "executive", "best", "in", "show", "pirate", "yellowjacket", "kue",
  "force", "velocity", "star", "kitten",
]);

function baseNameOf(name) {
  const toks = String(name ?? "").trim().split(/\s+/);
  while (toks.length > 1) {
    const last = toks[toks.length - 1];
    if (VARIANT_SUFFIX.has(last.toLowerCase()) || /^\d+$/.test(last)) toks.pop();
    else break;
  }
  const base = toks.join(" ");
  return base && base !== String(name) ? base : null;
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
    costUSD: deriveCost(rec),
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
    // production_status can be a locale-keyed object ({en_EN: "flight-ready", ...}).
    const key = norm(rec.shipmatrix_name ?? rec.name);
    const score =
      (en(rec.production_status) === "flight-ready" ? 2 : 0) +
      (/display|bis|concept|placeholder/.test(rec.slug ?? "") ? -2 : 0);
    const prev = byKey.get(key);
    if (!prev || score > prev._score) byKey.set(key, { ...e, _score: score, _key: key });
  }
  const out = [...byKey.values()].map(({ _score, ...e }) => e);
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

// ---- 3b. Gap enrichment ----
// Fill missing cost / releaseYear / image from:
//   (a) other raw records sharing the same dedupe key (variant records),
//   (b) records of the base ship model (paint/event variants like "X Wikelo Special").
function imageUrlsOf(rec) {
  const urls = [];
  const list = Array.isArray(rec.images) ? rec.images : rec.images ? [rec.images] : [];
  for (const img of list) {
    const u = img?.thumbnail_url ?? img?.original_url ?? null;
    if (u && !urls.includes(u)) urls.push(u);
  }
  return urls;
}

function tokenSetOf(s) {
  const toks = String(s ?? "").toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return [...new Set(toks)].sort().join("+");
}

function enrichEntries(inScope, entries) {
  const byKey = new Map(), byName = new Map(), byTokens = new Map();
  const push = (m, k, r) => { if (!m.has(k)) m.set(k, []); m.get(k).push(r); };
  for (const r of inScope) {
    push(byKey, norm2(r.shipmatrix_name ?? r.name), r);
    push(byName, norm2(r.name), r);
    push(byTokens, tokenSetOf(r.name), r);
  }
  let costFix = 0, yearFix = 0, imgFix = 0;
  for (const e of entries) {
    const base = baseNameOf(e.name);
    const candidates = [
      ...(byKey.get(e._key) ?? []),
      ...(base ? byName.get(norm2(base)) ?? [] : []),
      ...(base ? byTokens.get(tokenSetOf(base)) ?? [] : []),
    ];
    if (e.costUSD === null) {
      for (const c of candidates) {
        const v = deriveCost(c);
        if (v !== null) { e.costUSD = v; costFix++; break; }
      }
    }
    if (!e.unreleased && e.releaseYear === null) {
      for (const c of candidates) {
        if (en(c.production_status) !== "flight-ready") continue;
        const y = deriveReleaseYear(c);
        if (y !== null) { e.releaseYear = y; yearFix++; break; }
      }
    }
    const keyUrls = [];
    for (const c of byKey.get(e._key) ?? []) for (const u of imageUrlsOf(c)) if (!keyUrls.includes(u)) keyUrls.push(u);
    const urls = [...keyUrls];
    for (const c of candidates) for (const u of imageUrlsOf(c)) if (!urls.includes(u)) urls.push(u);
    if (keyUrls.length === 0 && urls.length > 0) imgFix++; // saved by base-model fallback
    e._imgUrls = urls;
  }
  process.stdout.write(`  enrichment: +${costFix} cost, +${yearFix} releaseYear, +${imgFix} image candidates\n`);
  return entries;
}

// ---- 4. Download ship thumbnails ----
async function downloadThumbs(entries) {
  if (!WITH_IMAGES) return entries;
  await mkdir(IMG_DIR, { recursive: true });
  let ok = 0, fail = 0;
  const queue = entries.filter((e) => (e._imgUrls ?? []).length > 0);
  const worker = async () => {
    while (queue.length) {
      const e = queue.shift();
      // Try every candidate URL (own record, same-key variants, base-model variants)
      // until one downloads successfully.
      let saved = null;
      for (const url of e._imgUrls) {
        try {
          const ext = (/\.(webp|png|jpe?g)/i.exec(new URL(url).pathname)?.[0] ?? ".webp").toLowerCase();
          const dest = path.join(IMG_DIR, `${e.id}${ext}`);
          if (!existsSync(dest)) {
            const res = await fetch(url, { headers: { "User-Agent": UA } });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            await writeFile(dest, Buffer.from(await res.arrayBuffer()));
          }
          saved = `images/ships/${e.id}${ext}`;
          break;
        } catch {
          // this candidate URL failed; try the next one
        }
      }
      if (saved) { e.image = saved; ok++; } else { fail++; e.image = null; }
      await new Promise((r) => setTimeout(r, 60));
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  process.stdout.write(`  images: ${ok} ok, ${fail} failed\n`);
  return entries;
}

// ---- 5. Manufacturer logos ----
// Primary source: Citizens-Hub/App (public/rsi-manufacturers). Fallback:
// The-Star-Citizen-Wikis/star-citizen-assets (logos/). Matching is fuzzy:
// exact slug → alphanumeric-equal ("Grey's Market" → greys-market) → prefix in
// either direction ("Banu Souli" → banu, "Tumbril Land Systems" → tumbril) →
// alias table ("Musashi Industrial and Starflight Concern" → MISC).
async function fetchLogos(entries) {
  const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  const alnum = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
  const ALIASES = { musashi: "misc" };
  const sources = [
    { url: "https://api.github.com/repos/Citizens-Hub/App/contents/public/rsi-manufacturers", strip: "" },
    { url: "https://api.github.com/repos/The-Star-Citizen-Wikis/star-citizen-assets/contents/logos", strip: /^sc-logo-/ },
  ];
  const maps = [];
  for (const src of sources) {
    try {
      const listing = await getJson(src.url);
      if (!Array.isArray(listing)) throw new Error("unexpected listing");
      const m = new Map();
      for (const f of listing) {
        if (!f.name.endsWith(".svg")) continue;
        const base = f.name.replace(/\.svg$/, "").replace(src.strip, "");
        m.set(slugify(base), f.download_url);
      }
      maps.push(m);
      process.stdout.write(`  logo source ok: ${src.url} (${m.size} files)\n`);
    } catch (err) {
      process.stdout.write(`  logo source unavailable: ${src.url} (${err.message})\n`);
    }
  }
  if (!maps.length) {
    process.stdout.write("  logos: no sources available; manufacturer cells will use text badges\n");
    return entries;
  }
  const findUrl = (manufacturer) => {
    const s = slugify(manufacturer);
    const a = alnum(manufacturer);
    const alias = ALIASES[s.split("-")[0]] ?? null;
    const keys = alias ? [s, alias] : [s];
    for (const m of maps) {
      for (const k of keys) {
        if (m.has(k)) return m.get(k);
        for (const [fs, url] of m) {
          const fa = alnum(fs);
          if (fa === alnum(k)) return url;
          if (fa.length >= 4 && a.length >= 4 && (fa.startsWith(a) || a.startsWith(fa))) return url;
        }
      }
    }
    return null;
  };
  await mkdir(LOGO_DIR, { recursive: true });
  let ok = 0;
  for (const e of entries) {
    const url = findUrl(e.manufacturer);
    if (!url) continue;
    const s = slugify(e.manufacturer);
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
    await new Promise((r) => setTimeout(r, 40)); // be polite to GitHub
  }
  process.stdout.write(`  logos matched: ${ok}\n`);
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

  // Fill gaps from same-key variant records and base ship models, then
  // download thumbnails (trying every candidate URL per entry).
  entries = enrichEntries(inScope, entries);
  entries = await downloadThumbs(entries);
  entries = await fetchLogos(entries);
  for (const e of entries) { delete e._imgUrls; delete e._key; }

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(path.join(DATA_DIR, "ships.json"), JSON.stringify({ generated: new Date().toISOString(), source: "api.star-citizen.wiki", count: entries.length, entries }, null, 1));

  const report = {
    total: entries.length,
    ships: entries.filter((e) => e.type === "ship").length,
    vehicles: entries.filter((e) => e.type === "vehicle").length,
    unreleased: entries.filter((e) => e.unreleased).length,
    missingImage: entries.filter((e) => !e.image).length,
    missingImageNames: entries.filter((e) => !e.image).map((e) => e.name),
    missingLogoManufacturers: [...new Set(entries.filter((e) => !e.logo).map((e) => e.manufacturer))],
    missingReleaseYear: entries.filter((e) => !e.unreleased && !e.releaseYear).map((e) => e.name),
    missingCost: entries.filter((e) => e.costUSD === null).length,
    missingCostNames: entries.filter((e) => e.costUSD === null).map((e) => e.name),
    notes: "costUSD is USD-only (msrp / pledge price / matching SKU); uex_prices holds in-game aUEC values and is intentionally not used",
  };
  await writeFile(path.join(DATA_DIR, "fetch-report.json"), JSON.stringify(report, null, 2));
  process.stdout.write(`Wrote data/ships.json (${entries.length} entries) and data/fetch-report.json\n`);
}

main().catch((err) => { console.error(err); process.exit(1); });