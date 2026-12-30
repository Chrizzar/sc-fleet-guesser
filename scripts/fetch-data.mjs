// fetch-data.mjs — builds data/vehicles.json from the Star Citizen Wiki API.
// Source: https://api.star-citizen.wiki (credit required for public use; non-commercial fan use).
// Also downloads ship thumbnails and manufacturer logos into public/.
// Image fallback chain (WR-006): wiki API images -> FleetYards dataset (rsi-ship-matrix)
// -> starcitizen.tools page og:image -> null (reported with reason in fetch-report.json).
// Usage: node scripts/fetch-data.mjs [--no-images]

import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const IMG_DIR = path.join(ROOT, "public", "images", "vehicles");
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

// ---- 2a2. Release-year patch table (WR-004, researched 2026-12-26) ----
// Flight-ready / in-game ships whose wiki API record lacks added_in_version /
// sale / concept dates, so they would otherwise stay "Unreleased". Every year
// below was researched from starcitizen.tools (ship-page infobox "addedinversion"
// + development timelines citing official patch notes) and the wiki's dated
// historical pages ("July 24" / "July 31"). Nothing here is guessed: ships not
// covered by this table (or the Wikelo rule below) keep null and are reported.
const RELEASE_YEAR_PATCH = {
  // Alpha 1.1.5 went live 2015-07-24 (starcitizen.tools "July 24" page;
  // comm-link "Star Citizen 1.1.5 now live!"; wiki API added_in_version "Alpha 1.1.5").
  "Vanduul Scythe": 2015,
  // Patch V0.8.5 released 2014-07-31, adding the Vanduul Glaive to the
  // "Vanduul Swarm" mode of Arena Commander (starcitizen.tools "July 31" page;
  // wiki API added_in_version "Patch V0.8.5").
  "Glaive": 2014,
  // starcitizen.tools Dragonfly / Dragonfly Yellowjacket infobox:
  // addedinversion = Alpha 3.0.0; Alpha 3.0 released 2017-11-23.
  "Dragonfly": 2017,
  "Dragonfly Yellowjacket": 2017,
  // Flight ready in Alpha 3.1.0 on 2018-03-31 (3.1.0 patch notes, via
  // starcitizen.tools Nox / Nox Kue pages).
  "Nox": 2018,
  "Nox Kue": 2018,
  // Concept sale + flight ready in Alpha 3.23.0 on 2024-05-10
  // (starcitizen.tools Pulse / Pulse LX pages).
  "Pulse": 2024,
  "Pulse LX": 2024,
  // Became flight ready in Alpha 3.22.0 on 2023-12-14 (3.22.0 patch notes,
  // via starcitizen.tools X1 / X1 Force / X1 Velocity pages).
  "X1": 2023,
  "X1 Force": 2023,
  "X1 Velocity": 2023,
  // User-provided release years 2026-12-30 (PROJ-006n closure; same path as
  // the WR-037/PROJ-042 user-researched corrections): PYAM Exec event
  // editions shipped in 2024, Alliance event editions in 2026.
  "Corsair PYAM Exec": 2024,
  "Cutlass Black PYAM Exec": 2024,
  "F8C Lightning PYAM Exec": 2024,
  "Hornet F7A Mk II PYAM Exec": 2024,
  "Meteor PYAM Exec": 2024,
  "Syulen PYAM Exec": 2024,
  "Golem Alliance": 2026,
  "MISC Prospector Alliance": 2026,
  "MOLE Alliance": 2026,
};

// Wikelo special ships are in-game contract rewards ("only available in-game as
// a reward", per starcitizen.tools). Wikelo + his collection contracts were
// implemented in Alpha 4.1.0 (2025-03-27, starcitizen.tools Wikelo page), so
// that is the earliest year any Wikelo build could exist. The only later-dated
// Wikelo ship is documented in the same timeline: the "Red Fight" ship
// (Apollo Triage) arrived in Alpha 4.7.1 (2026-04-11). Later patches (4.2–4.6)
// added recipes/items without naming ships; per-ship dates there are unknown,
// so all other Wikelo builds use the 4.1.0 introduction year.
function wikeloSpecialYear(name) {
  if (norm2(name) === norm2("Apollo Triage Wikelo Sneak Special")) return 2026;
  return 2025;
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

// ---- 2b2. Special-edition flag (WR-004) ----
// true when the ship is not buyable with real money / not standard store stock:
// Wikelo builds, PYAM Exec event editions, convention/BIS editions, etc.
const SPECIAL_MARKERS = [
  "wikelo", "teach", "pyam", "best in show", "citizencon",
  "alliance", "sneak", "work", "savior", "speedy", "2949",
];
// Exact giveaway/reward-only ships (not standard store stock) -> special.
// Sabre Raven: AMD promo giveaway; Sabre Raven EX: event upgrade for Raven owners;
// 600i Executive Edition: Concierge reward. Mauler Destroyer stays non-special.
const SPECIAL_EXACT_NAMES = new Set(["Sabre Raven", "Sabre Raven EX", "600i Executive Edition"]);

function isSpecial(name) {
  const raw = String(name ?? "");
  if (SPECIAL_EXACT_NAMES.has(raw.trim())) return true;
  const n = raw.toLowerCase();
  return SPECIAL_MARKERS.some((m) => n.includes(m));
}

// ---- 2b3. aUEC price (WR-004) ----
// Minimum in-game purchase price across uex_prices.purchase[]. The UI shows aUEC
// for special ships that have no msrp; this is the number it renders.
function deriveUexPrice(rec) {
  const list = rec.uex_prices?.purchase;
  if (!Array.isArray(list)) return null;
  let min = null;
  for (const p of list) {
    const v = p?.price_buy;
    if (typeof v === "number" && (min === null || v < min)) min = v;
  }
  return min;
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

// WR-005 (role union, user feedback 2026-12-26): starcitizen.tools shows a
// ship's career AND role (e.g. UTV = "Transporter / Passenger"), while the
// wiki API splits them into `career` ("Transporter") and `role`
// ("Passenger", possibly combined like "Starter / Light Freight"). Roles are
// the unique tokens in order [career, then role split on " / "], skipping
// empties and case-insensitive duplicates. Shared by mapRecord and the
// concept addendum below so both sources map roles identically.
function unionRoles(careerVal, roleVal) {
  const roles = [];
  const seen = new Set();
  const push = (t) => {
    const v = String(t ?? "").trim();
    if (!v) return;
    const k = v.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    roles.push(v);
  };
  push(careerVal);
  for (const part of String(roleVal ?? "").split("/")) push(part);
  return roles;
}

function mapRecord(rec) {
  const status = String(en(rec.production_status) ?? "");
  const unreleased = status !== "flight-ready";
  // WR-005: roles = career + role tokens (see unionRoles). The `foci`
  // fallback is kept ONLY when both career and role are empty.
  const careerVal = String(en(rec.career) ?? "").trim();
  const roleVal = String(en(rec.role) ?? "").trim();
  const roles = unionRoles(careerVal, roleVal);
  if (!careerVal && !roleVal) {
    for (const f of rec.foci ?? []) {
      const fv = String(en(f) ?? "").trim();
      if (fv && !roles.some((r) => r.toLowerCase() === fv.toLowerCase())) roles.push(fv);
    }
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
    special: isSpecial(rec.name),
    uexPrice: deriveUexPrice(rec),
    cargoSCU: typeof rec.cargo_capacity === "number" && rec.cargo_capacity > 0 ? rec.cargo_capacity : 0,
    crewMin,
    crewMax,
    unreleased,
    releaseYear: unreleased ? null : deriveReleaseYear(rec),
    image: null, // filled in step 4
    logo: null,  // filled in step 5
    // starcitizen.tools vehicle page for the ship-name link (user feedback 2026-12-27)
    wikiUrl: rec.curated_data?.page_url ?? null,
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

// ---- 3a2. FleetYards-derived secondary index (WR-004 length gaps, WR-006 images) ----
// FleetYards-derived dataset (rsi-ship-matrix): has a length for ships the wiki
// API reports as sizes.length 0 (e.g. MOTH / Javelin) AND image URLs (api.
// fleetyards.net redirect links, verified downloadable as webp) for ships the
// wiki API has no images for (e.g. Odyssey, Hull D/E, Kraken, G12 rovers).
// Matched by normalized name; the caller retries with the base name
// (special-edition suffix tokens stripped).
const FLEETYARDS_URL = "https://raw.githubusercontent.com/meoiswa/rsi-ship-matrix/main/data/ships.json";
async function fetchFleetYardsIndex() {
  const lengths = new Map();
  const images = new Map();
  try {
    const list = await getJson(FLEETYARDS_URL);
    for (const s of Array.isArray(list) ? list : []) {
      const k = norm2(s.name);
      if (!k) continue;
      if (typeof s.length === "number" && s.length > 0 && !lengths.has(k)) lengths.set(k, s.length);
      if (typeof s.image === "string" && s.image.startsWith("http") && !images.has(k)) images.set(k, s.image);
    }
    process.stdout.write(`  FleetYards index: ${lengths.size} lengths, ${images.size} images\n`);
  } catch (err) {
    process.stdout.write(`  FleetYards source unavailable: ${err.message}\n`);
  }
  return { lengths, images };
}

function enrichEntries(inScope, entries, fy) {
  const byKey = new Map(), byName = new Map(), byTokens = new Map();
  const push = (m, k, r) => { if (!m.has(k)) m.set(k, []); m.get(k).push(r); };
  for (const r of inScope) {
    push(byKey, norm2(r.shipmatrix_name ?? r.name), r);
    push(byName, norm2(r.name), r);
    push(byTokens, tokenSetOf(r.name), r);
  }
  let costFix = 0, yearFix = 0, yearPatch = 0, lenFix = 0, imgFix = 0;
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
    // WR-004: fill missing lengths from other raw records with the same
    // shipmatrix_name / base model, then from the FleetYards index (exact name,
    // then base name after stripping special-edition suffix tokens).
    if (e.lengthM === null) {
      for (const c of candidates) {
        if (c.sizes?.length > 0) { e.lengthM = c.sizes.length; lenFix++; break; }
      }
      if (e.lengthM === null) {
        const fyLen = fy.lengths.get(norm2(e.name)) ?? (base ? fy.lengths.get(norm2(base)) : undefined);
        if (typeof fyLen === "number" && fyLen > 0) { e.lengthM = fyLen; lenFix++; }
      }
    }
    if (!e.unreleased && e.releaseYear === null) {
      for (const c of candidates) {
        if (en(c.production_status) !== "flight-ready") continue;
        const y = deriveReleaseYear(c);
        if (y !== null) { e.releaseYear = y; yearFix++; break; }
      }
    }
    // WR-004: researched patch-table years for in-game-only ships (flight-ready
    // snubs + Wikelo specials). Ships that are in-game obtainable but whose API
    // status is merely missing (Wikelo builds) stop counting as "unreleased".
    if (e.releaseYear === null) {
      const y = RELEASE_YEAR_PATCH[e.name] ??
        (e.special && /\bwikelo\b/i.test(e.name) ? wikeloSpecialYear(e.name) : null);
      if (y !== null) {
        e.releaseYear = y;
        yearPatch++;
        if (e.unreleased) e.unreleased = false;
      }
    }
    const keyUrls = [];
    for (const c of byKey.get(e._key) ?? []) for (const u of imageUrlsOf(c)) if (!keyUrls.includes(u)) keyUrls.push(u);
    const urls = [...keyUrls];
    for (const c of candidates) for (const u of imageUrlsOf(c)) if (!urls.includes(u)) urls.push(u);
    if (keyUrls.length === 0 && urls.length > 0) imgFix++; // saved by base-model fallback
    // WR-006 (user feedback 2026-12-27): when the wiki API offers no image at all
    // (own record, same-key variants, base model), fall back to the FleetYards
    // dataset's image URL (exact normalized name, then base name). Tried only
    // after all wiki-API candidates, keeping wiki images preferred.
    if (urls.length === 0) {
      const fyUrl = fy.images.get(norm2(e.name)) ?? (base ? fy.images.get(norm2(base)) : undefined);
      if (fyUrl) { urls.push(fyUrl); e._imgOrigin = "fleetyards"; }
    }
    e._imgUrls = urls;
  }
  process.stdout.write(`  enrichment: +${costFix} cost, +${yearFix} releaseYear (variants), +${yearPatch} releaseYear (patch table), +${lenFix} length, +${imgFix} image candidates\n`);
  return entries;
}

// ---- 3c. Concept/unreleased addendum (WR-005, researched 2026-12-26) ----
// Why this exists: the api.star-citizen.wiki game DB contains NO records for
// vehicles that have not shipped yet (production_status across all 311 raw
// records: 254 "flight-ready", 56 absent — all special/PYAM/Alliance/Wikelo
// variants — and exactly one "in-concept": Javelin). The authoritative list
// of not-yet-flight-ready pledge vehicles is starcitizen.tools' "Upcoming
// vehicles" page (https://starcitizen.tools/Upcoming_vehicles, retrieved
// 2026-12-26, 26 entries), whose per-ship pages carry a curated {{Vehicle}}
// infobox (family/size/manufacturer/career/role/crew/length/cargocapacity/
// pledgecost/productionstate). Every value below was transcribed verbatim
// from those infoboxes on 2026-12-26 — nothing is guessed. Fields the wiki
// leaves blank stay null (Legionnaire cargo, Kraken/Odyssey min crew).
// Roles use the same career+role union as the API records (unionRoles).
// None of these ships is flight-ready per the wiki, so unreleased=true and
// releaseYear=null (existing rule). They get no image (not in the wiki API
// image set); manufacturer logos still resolve via fetchLogos.
const CONCEPT_MFR = {
  RSI: "Roberts Space Industries",
  ANVL: "Anvil Aerospace",
  CRUS: "Crusader Industries",
  MISC: "Musashi Industrial and Starflight Concern",
  ORIG: "Origin Jumpworks",
  DRAK: "Drake Interplanetary",
  BANU: "Banu Souli",
  AEGS: "Aegis Dynamics",
  CNOU: "Consolidated Outland",
  TMBL: "Tumbril Land Systems",
};

// name / family (ship|ground) / manufacturer code / career / role / crew min–max /
// length m / cargo SCU / pledge price USD — all from the ship's starcitizen.tools
// infobox (production state at retrieval: all "In concept" / "Active production" /
// "Long term production", i.e. none flight-ready).
const CONCEPT_ADDENDUM = [
  { name: "Arrastra", family: "ship", mfr: "RSI", career: "Industrial", role: "Mining / Refining", crewMin: 2, crewMax: 5, lengthM: 124, cargoSCU: 576, costUSD: 575 },
  { name: "Crucible", family: "ship", mfr: "ANVL", career: "Support", role: "", crewMin: 3, crewMax: 8, lengthM: 90, cargoSCU: 230, costUSD: 350 },
  { name: "E1 Spirit", family: "ship", mfr: "CRUS", career: "Transport", role: "Passenger", crewMin: 1, crewMax: 2, lengthM: 46.5, cargoSCU: 0, costUSD: 150 },
  { name: "Endeavor", family: "ship", mfr: "MISC", career: "Industrial", role: "", crewMin: 3, crewMax: 5, lengthM: 200, cargoSCU: 500, costUSD: 350 },
  { name: "Expanse", family: "ship", mfr: "MISC", career: "Industrial", role: "", crewMin: 1, crewMax: 1, lengthM: 35.5, cargoSCU: 64, costUSD: 150 },
  { name: "G12", family: "ground", mfr: "ORIG", career: "Ground", role: "", crewMin: 1, crewMax: 2, lengthM: 7.25, cargoSCU: 2, costUSD: 60 },
  { name: "G12a", family: "ground", mfr: "ORIG", career: "Ground", role: "", crewMin: 1, crewMax: 2, lengthM: 7.25, cargoSCU: 0, costUSD: 65 },
  { name: "G12r", family: "ground", mfr: "ORIG", career: "Competition", role: "", crewMin: 1, crewMax: 2, lengthM: 7.25, cargoSCU: 0, costUSD: 60 },
  { name: "Genesis Starliner", family: "ship", mfr: "CRUS", career: "Transport", role: "Passenger", crewMin: 2, crewMax: 8, lengthM: 85, cargoSCU: 300, costUSD: 400 },
  { name: "Hull D", family: "ship", mfr: "MISC", career: "Transport", role: "Heavy Freight", crewMin: 3, crewMax: 5, lengthM: 209, cargoSCU: 6912, costUSD: 550 },
  { name: "Hull E", family: "ship", mfr: "MISC", career: "Transport", role: "Heavy Freight", crewMin: 4, crewMax: 5, lengthM: 372, cargoSCU: 12288, costUSD: 750 },
  { name: "Kraken", family: "ship", mfr: "DRAK", career: "Industrial", role: "Carrier", crewMin: null, crewMax: 10, lengthM: 260, cargoSCU: 3792, costUSD: 1650 },
  { name: "Kraken Privateer", family: "ship", mfr: "DRAK", career: "Industrial", role: "Multi-role / Light carrier", crewMin: 1, crewMax: 10, lengthM: 260, cargoSCU: 768, costUSD: 2000 },
  { name: "Legionnaire", family: "ship", mfr: "ANVL", career: "Combat", role: "", crewMin: 1, crewMax: 2, lengthM: 32, cargoSCU: null, costUSD: 120 },
  { name: "Merchantman", family: "ship", mfr: "BANU", career: "Transport", role: "", crewMin: 1, crewMax: 8, lengthM: 237, cargoSCU: 2880, costUSD: 650 },
  { name: "Nautilus", family: "ship", mfr: "AEGS", career: "Combat", role: "", crewMin: 4, crewMax: 8, lengthM: 125, cargoSCU: 64, costUSD: 725 },
  { name: "Odin", family: "ship", mfr: "ANVL", career: "Combat", role: "", crewMin: 33, crewMax: 65, lengthM: 752, cargoSCU: 8000, costUSD: 5900 },
  { name: "Odyssey", family: "ship", mfr: "MISC", career: "Exploration", role: "", crewMin: null, crewMax: 6, lengthM: 140, cargoSCU: 252, costUSD: 700 },
  { name: "Orion", family: "ship", mfr: "RSI", career: "Industrial", role: "Mining / Refining", crewMin: 4, crewMax: 7, lengthM: 340, cargoSCU: 384, costUSD: 650 },
  { name: "Pioneer", family: "ship", mfr: "CNOU", career: "Multi-role", role: "", crewMin: 4, crewMax: 8, lengthM: 247, cargoSCU: 1000, costUSD: 925 },
  { name: "Ranger CV", family: "ground", mfr: "TMBL", career: "Ground", role: "Touring", crewMin: 1, crewMax: 1, lengthM: 3.7, cargoSCU: 0.375, costUSD: 35 },
  { name: "Ranger RC", family: "ground", mfr: "TMBL", career: "Ground", role: "Racing", crewMin: 1, crewMax: 1, lengthM: 3.7, cargoSCU: 0, costUSD: 35 },
  { name: "Ranger TR", family: "ground", mfr: "TMBL", career: "Ground", role: "Combat", crewMin: 1, crewMax: 1, lengthM: 3.7, cargoSCU: 0, costUSD: 40 },
  { name: "Vulcan", family: "ship", mfr: "AEGS", career: "Multi-role", role: "Medium repair / Medium refuel", crewMin: 1, crewMax: 3, lengthM: 38.5, cargoSCU: 12, costUSD: 200 },
  { name: "Zeus Mk II MR", family: "ship", mfr: "RSI", career: "Combat", role: "Interdiction", crewMin: 1, crewMax: 3, lengthM: 46, cargoSCU: 16, costUSD: 190 },
];
// Javelin is the 26th upcoming vehicle and is already present from the API
// (production_status "in-concept"); it is deliberately NOT in the table.

function mergeConceptAddendum(entries) {
  const have = new Set(entries.map((e) => norm2(e.name)));
  let added = 0;
  for (const a of CONCEPT_ADDENDUM) {
    if (have.has(norm2(a.name))) continue; // the API may start carrying it later
    entries.push({
      id: a.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
      name: a.name,
      type: a.family === "ground" ? "vehicle" : "ship",
      manufacturer: CONCEPT_MFR[a.mfr] ?? a.mfr,
      manufacturerCode: a.mfr,
      roles: unionRoles(a.career, a.role),
      lengthM: a.lengthM,
      costUSD: a.costUSD,
      special: false,
      uexPrice: null, // not in-game yet: no aUEC price exists
      cargoSCU: a.cargoSCU,
      crewMin: a.crewMin ?? null,
      crewMax: a.crewMax ?? null,
      unreleased: true,
      releaseYear: null,
      image: null,
      logo: null,
      source: { api: "starcitizen.tools", page: `https://starcitizen.tools/${encodeURIComponent(a.name.replace(/ /g, "_"))}` },
    });
    have.add(norm2(a.name));
    added++;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  process.stdout.write(`  concept addendum: +${added} researched unreleased entries (starcitizen.tools Upcoming vehicles)\n`);
  return entries;
}

// ---- 4. Download ship thumbnails ----
// File extension: prefer the fetched content-type (several sources serve webp
// bytes under a .jpg/.png URL, e.g. FleetYards redirects and starcitizen.tools
// og:image thumbnails); fall back to the URL extension, then .webp. Naming
// convention stays `${entry.id}${ext}`.
function extFor(url, contentType) {
  const t = String(contentType ?? "").toLowerCase();
  if (t.includes("webp")) return ".webp";
  if (t.includes("png")) return ".png";
  if (t.includes("jpeg") || t.includes("jpg")) return ".jpg";
  return (/\.(webp|png|jpe?g)/i.exec(new URL(url).pathname)?.[0] ?? ".webp").toLowerCase();
}

async function downloadThumbs(entries) {
  if (!WITH_IMAGES) return entries;
  await mkdir(IMG_DIR, { recursive: true });
  let ok = 0, fail = 0;
  const queue = entries.filter((e) => (e._imgUrls ?? []).length > 0);
  const worker = async () => {
    while (queue.length) {
      const e = queue.shift();
      // Try every candidate URL (own record, same-key variants, base-model
      // variants, FleetYards) until one downloads successfully.
      let saved = null;
      for (const url of e._imgUrls) {
        try {
          // Re-run friendly: if any convention-named file for this entry already
          // exists on disk, reuse it instead of downloading again.
          const already = [".webp", ".png", ".jpg"]
            .map((x) => path.join(IMG_DIR, `${e.id}${x}`))
            .find((p) => existsSync(p));
          if (already) {
            saved = `images/vehicles/${path.basename(already)}`;
            break;
          }
          const res = await fetch(url, { headers: { "User-Agent": UA } });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const ext = extFor(url, res.headers.get("content-type"));
          const dest = path.join(IMG_DIR, `${e.id}${ext}`);
          await writeFile(dest, Buffer.from(await res.arrayBuffer()));
          saved = `images/vehicles/${e.id}${ext}`;
          break;
        } catch {
          // this candidate URL failed; try the next one
        }
      }
      if (saved) {
        e.image = saved;
        if (!e._imgOrigin) e._imgOrigin = "wiki-api";
        ok++;
      } else { fail++; e.image = null; }
      await new Promise((r) => setTimeout(r, 60));
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  process.stdout.write(`  images: ${ok} ok, ${fail} failed\n`);
  return entries;
}

// ---- 4b. starcitizen.tools og:image fallback (WR-006, user feedback 2026-12-27) ----
// Last-resort image source for entries that still have no image after the wiki
// API and FleetYards attempts: fetch the ship's starcitizen.tools page HTML and
// take its og:image meta tag (media.starcitizen.tools URLs have worked before).
// Page URL: the entry's curated wiki page when known, else constructed from the
// ship name. Politely: sequential with a 700 ms delay, UA header, only for
// entries that are still imageless.
// Alias table: ships with no dedicated starcitizen.tools page or image anywhere
// but which are visually a special edition of a documented base ship — use the
// base ship's page image. "F7 Hornet Mk Wikelo" is a Wikelo-contract special of
// the F7A Hornet Mk II (wiki API images: [], not in FleetYards, no dedicated
// starcitizen.tools page as of 2026-12-27), so the F7A Mk II og:image stands in.
const OG_PAGE_ALIAS = { [norm2("F7 Hornet Mk Wikelo")]: "F7A_Hornet_Mk_II" };

async function fetchOgImageFallback(entries) {
  if (!WITH_IMAGES) return entries;
  const targets = entries.filter((e) => !e.image);
  if (!targets.length) return entries;
  await mkdir(IMG_DIR, { recursive: true });
  let ok = 0;
  for (const e of targets) {
    const alias = OG_PAGE_ALIAS[norm2(e.name)];
    const p = e.wikiUrl ?? e.source?.page ?? null;
    // Candidate page URLs, tried in order: alias page, curated wiki page,
    // constructed from the full name, then constructed from the name with a
    // leading manufacturer-code token stripped ("MISC PELICAN" -> "Pelican";
    // starcitizen.tools titles those pages without the prefix).
    const pageUrls = [];
    if (alias) {
      pageUrls.push(`https://starcitizen.tools/${alias}`);
    } else {
      if (p && /starcitizen\.tools/i.test(p)) pageUrls.push(p);
      pageUrls.push(`https://starcitizen.tools/${encodeURIComponent(String(e.name).replace(/ /g, "_"))}`);
      const m = /^\s*([A-Z]{2,5})\s+(.+)$/.exec(String(e.name));
      if (m) pageUrls.push(`https://starcitizen.tools/${encodeURIComponent(m[2].replace(/ /g, "_"))}`);
    }
    for (const pageUrl of pageUrls) {
      try {
        const res = await fetch(pageUrl, { headers: { "User-Agent": UA, Accept: "text/html" } });
        if (!res.ok) continue;
        const html = await res.text();
        const m =
          /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/.exec(html) ??
          /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/.exec(html);
        const og = m?.[1] ?? null;
        if (og && /^https?:\/\//.test(og) && !/sitelogo|resources\/assets/i.test(og)) {
          const imgRes = await fetch(og, { headers: { "User-Agent": UA } });
          if (imgRes.ok) {
            const ext = extFor(og, imgRes.headers.get("content-type"));
            const dest = path.join(IMG_DIR, `${e.id}${ext}`);
            if (!existsSync(dest)) {
              await writeFile(dest, Buffer.from(await imgRes.arrayBuffer()));
            }
            e.image = `images/vehicles/${e.id}${ext}`;
            e._imgOrigin = alias ? "starcitizen.tools og:image (base-ship alias)" : "starcitizen.tools og:image";
            ok++;
            break;
          }
        }
      } catch { /* try next candidate page */ }
      await new Promise((r) => setTimeout(r, 700)); // be polite to starcitizen.tools
    }
  }
  process.stdout.write(`  og:image fallback: +${ok} images from starcitizen.tools pages (${targets.length} tried)\n`);
  return entries;
}

// ---- 5. Manufacturer logos ----
// Primary source: Citizens-Hub/App (public/rsi-manufacturers). Fallback:
// The-Star-Citizen-Wikis/star-citizen-assets (logos/). Matching is fuzzy:
// exact slug → alphanumeric-equal ("Grey's Market" → greys-market) → prefix in
// either direction ("Banu Souli" → banu, "Tumbril Land Systems" → tumbril) →
// alias table ("Musashi Industrial and Starflight Concern" → MISC).
// User-provided real-data corrections keyed by entry id (file received 2026-12-27:
// "I found some data missing in the ship json file. I found some of the real data.").
// Fields exactly as supplied: wikiUrl fixes, a pledge price for the C8 Pisces,
// researched 2026 release years, and confirmed-null crew/cargo/price fields.
const USER_DATA_OVERRIDES = {
  arrastra: { wikiUrl: "https://starcitizen.tools/Arrastra" },
  "anvl-c8-pisces": { costUSD: 45 },
  "drak-caterpillar-pirate": { wikiUrl: "https://starcitizen.tools/Caterpillar_Pirate" },
  "drak-command-module-collector-industrial": { costUSD: null, wikiUrl: "https://starcitizen.tools/Caterpillar_Command_Module" },
  "rsi-constellation-taurus-gs": { wikiUrl: "https://starcitizen.tools/Constellation_Taurus" },
  crucible: { wikiUrl: "https://starcitizen.tools/Crucible" },
  "drak-dragonfly": { wikiUrl: "https://starcitizen.tools/Dragonfly" },
  "drak-dragonfly-pink": { wikiUrl: "https://starcitizen.tools/Dragonfly_Star_Kitten" },
  "drak-dragonfly-yellow": { wikiUrl: "https://starcitizen.tools/Dragonfly_Yellowjacket" },
  "e1-spirit": { wikiUrl: "https://starcitizen.tools/E1_Spirit" },
  endeavor: { wikiUrl: "https://starcitizen.tools/Endeavor" },
  expanse: { wikiUrl: "https://starcitizen.tools/Expanse" },
  "anvl-hornet-f7a-mk1": { costUSD: null },
  g12: { wikiUrl: "https://starcitizen.tools/G12" },
  g12a: { wikiUrl: "https://starcitizen.tools/G12a" },
  g12r: { wikiUrl: "https://starcitizen.tools/G12r" },
  "rsi-galaxy-temp-cargo": { wikiUrl: "https://starcitizen.tools/Galaxy" },
  "genesis-starliner": { wikiUrl: "https://starcitizen.tools/Genesis_Starliner" },
  "anvl-auxilia": { releaseYear: 2026, wikiUrl: "https://starcitizen.tools/Auxilia" },
  "hull-d": { wikiUrl: "https://starcitizen.tools/Hull_D" },
  "hull-e": { wikiUrl: "https://starcitizen.tools/Hull_E" },
  kraken: { crewMin: null, wikiUrl: "https://starcitizen.tools/Kraken" },
  "kraken-privateer": { wikiUrl: "https://starcitizen.tools/Kraken_Privateer" },
  legionnaire: { cargoSCU: null, wikiUrl: "https://starcitizen.tools/Legionnaire" },
  "orig-m60": { releaseYear: 2026, wikiUrl: "https://starcitizen.tools/M60" },
  "vncl-mauler": { costUSD: null },
  merchantman: { wikiUrl: "https://starcitizen.tools/Merchantman" },
  "grin-mfc": { releaseYear: 2026, wikiUrl: "https://starcitizen.tools/MFC" },
  "misc-raptor-cargo": { costUSD: null, wikiUrl: "https://starcitizen.tools/Pelican" },
  "misc-raptor": { costUSD: 50, releaseYear: 2026, wikiUrl: "https://starcitizen.tools/Raptor" },
  nautilus: { wikiUrl: "https://starcitizen.tools/Nautilus" },
  "xian-nox": { wikiUrl: "https://starcitizen.tools/Nox" },
  "xian-nox-kue": { wikiUrl: "https://starcitizen.tools/Nox_Kue" },
  odin: { wikiUrl: "https://starcitizen.tools/Odin" },
  odyssey: { crewMin: null, wikiUrl: "https://starcitizen.tools/Odyssey" },
  orion: { wikiUrl: "https://starcitizen.tools/Orion" },
  pioneer: { wikiUrl: "https://starcitizen.tools/Pioneer" },
  "mrai-pulse": { wikiUrl: "https://starcitizen.tools/Pulse" },
  "mrai-pulse-lx": { wikiUrl: "https://starcitizen.tools/Pulse_LX" },
  "ranger-cv": { wikiUrl: "https://starcitizen.tools/Ranger_CV" },
  "ranger-rc": { wikiUrl: "https://starcitizen.tools/Ranger_RC" },
  "ranger-tr": { wikiUrl: "https://starcitizen.tools/Ranger_TR" },
  "rsi-ursa-rover-survey": { wikiUrl: "https://starcitizen.tools/Ursa" },
  vulcan: { wikiUrl: "https://starcitizen.tools/Vulcan" },
  "orig-x1": { wikiUrl: "https://starcitizen.tools/X1" },
  "orig-x1-force": { wikiUrl: "https://starcitizen.tools/X1_Force" },
  "orig-x1-velocity": { wikiUrl: "https://starcitizen.tools/X1_Velocity" },
  "zeus-mk-ii-mr": { wikiUrl: "https://starcitizen.tools/Zeus_Mk_II_MR" },
};

/** Merge the user's researched corrections into the dataset by id (last step of the pipeline). */
function applyUserDataOverrides(entries) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  let applied = 0;
  for (const [id, patch] of Object.entries(USER_DATA_OVERRIDES)) {
    const e = byId.get(id);
    if (!e) continue;
    Object.assign(e, patch);
    applied++;
  }
  const missing = Object.keys(USER_DATA_OVERRIDES).filter((id) => !byId.has(id));
  if (missing.length) process.stdout.write(`  WARNING: override ids not in dataset: ${missing.join(", ")}\n`);
  process.stdout.write(`  user data overrides applied: ${applied}/${Object.keys(USER_DATA_OVERRIDES).length}\n`);
  return entries;
}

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

  // Fill gaps from same-key variant records and base ship models (plus the
  // FleetYards length/image indexes), then download thumbnails (trying every
  // candidate URL per entry), then the starcitizen.tools og:image fallback for
  // anything still imageless, then logos.
  const fy = await fetchFleetYardsIndex();
  // WR-005: add researched concept/unreleased ships that the wiki API lacks.
  // Merged BEFORE enrichment so the FleetYards image/length fallbacks below also
  // apply to addendum entries (source order: wiki API -> FleetYards -> og:image).
  entries = mergeConceptAddendum(entries);
  entries = enrichEntries(inScope, entries, fy);
  entries = await downloadThumbs(entries);
  entries = await fetchOgImageFallback(entries);
  entries = await fetchLogos(entries);
  // User-researched corrections (Missing_Information_Updated_With_IDs.txt, 2026-12-27):
  // applied last by id so API/enrichment values never overwrite the real data.
  entries = applyUserDataOverrides(entries);
  // WR-006: capture fallback provenance for the report before stripping temps.
  const imageFallbackSources = entries
    .filter((e) => e.image && e._imgOrigin && e._imgOrigin !== "wiki-api")
    .map((e) => ({ name: e.name, source: e._imgOrigin }));
  for (const e of entries) { delete e._imgUrls; delete e._key; delete e._imgOrigin; }

  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(path.join(DATA_DIR, "vehicles.json"), JSON.stringify({ generated: new Date().toISOString(), source: "api.star-citizen.wiki", count: entries.length, entries }, null, 1));

  const report = {
    total: entries.length,
    ships: entries.filter((e) => e.type === "ship").length,
    vehicles: entries.filter((e) => e.type === "vehicle").length,
    unreleased: entries.filter((e) => e.unreleased).length,
    missingImage: entries.filter((e) => !e.image).length,
    missingImageNames: entries.filter((e) => !e.image).map((e) => e.name),
    missingImageReasons: entries
      .filter((e) => !e.image)
      .map((e) => `${e.name}: no usable image in wiki API (incl. images[] beyond [0] / curated_data), FleetYards dataset, or starcitizen.tools page og:image`),
    // WR-006: which fallback source supplied each non-wiki-API image.
    imageFallbackSources,
    missingLogoManufacturers: [...new Set(entries.filter((e) => !e.logo).map((e) => e.manufacturer))],
    missingReleaseYear: entries.filter((e) => !e.unreleased && !e.releaseYear).map((e) => e.name),
    missingCost: entries.filter((e) => e.costUSD === null).length,
    missingCostNames: entries.filter((e) => e.costUSD === null).map((e) => e.name),
    // WR-004 additions
    special: entries.filter((e) => e.special).length,
    specialNames: entries.filter((e) => e.special).map((e) => e.name),
    missingLength: entries.filter((e) => e.lengthM === null).length,
    missingLengthNames: entries.filter((e) => e.lengthM === null).map((e) => e.name),
    specialUnknownReleaseYear: entries.filter((e) => e.special && e.releaseYear === null).map((e) => e.name),
    entriesWithUexPrice: entries.filter((e) => typeof e.uexPrice === "number").length,
    // WR-005 additions
    addendumConcept: entries.filter((e) => e.source?.api === "starcitizen.tools").length,
    addendumConceptNames: entries.filter((e) => e.source?.api === "starcitizen.tools").map((e) => e.name),
    notes: "costUSD is USD-only (msrp / pledge price / matching SKU; for addendum entries the starcitizen.tools pledgecost); uexPrice is the minimum in-game aUEC purchase price (UI shows aUEC for special ships without msrp); special = not buyable with real money / not standard store stock; release years for in-game-only ships come from the researched RELEASE_YEAR_PATCH table in fetch-data.mjs; addendumConcept = unreleased concept/upcoming ships researched from starcitizen.tools Upcoming_vehicles infoboxes (2026-12-26) because the wiki API has no records for them",
  };
  await writeFile(path.join(DATA_DIR, "fetch-report.json"), JSON.stringify(report, null, 2));
  process.stdout.write(`Wrote data/vehicles.json (${entries.length} entries) and data/fetch-report.json\n`);
}

main().catch((err) => { console.error(err); process.exit(1); });