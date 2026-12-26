import { readFile } from "node:fs/promises";
const records = JSON.parse(await readFile("scripts/_tmp_raw_vehicles.json", "utf8"));
const inScope = records.filter((r) => !r.is_power_suit);
const norm2 = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
const en = (v) => (v && typeof v === "object" && !Array.isArray(v) ? (v.en_EN ?? Object.values(v)[0] ?? null) : v);

// A) curated_data structure — is it locale-keyed?
const withCd = inScope.find(r => r.curated_data && Object.keys(r.curated_data).length);
console.log("curated_data sample keys:", Object.keys(withCd?.curated_data ?? {}));
console.log(JSON.stringify(withCd?.curated_data, null, 1).slice(0, 1500));

// B) top-level uex_prices / skus / warbond_price shapes
const withUex = inScope.find(r => r.uex_prices && (Array.isArray(r.uex_prices) ? r.uex_prices.length : true));
console.log("\nuex_prices present on", inScope.filter(r => r.uex_prices).length, "records");
console.log("uex sample:", JSON.stringify(withUex?.uex_prices).slice(0, 400));
const withSku = inScope.find(r => Array.isArray(r.skus) && r.skus.length);
console.log("skus sample:", JSON.stringify(withSku?.skus?.[0]).slice(0, 500));
console.log("warbond_price non-null count:", inScope.filter(r => typeof r.warbond_price === "number").length);

// C) For each dedupe winner missing msrp: what fallbacks exist (top-level uex_prices, skus, warbond, cd.original_pledge_price incl. locale-keyed)?
const byKey = new Map();
for (const rec of inScope) {
  const key = norm2(rec.shipmatrix_name ?? rec.name);
  const score = (en(rec.production_status) === "flight-ready" ? 2 : 0) + (/display|bis|concept|placeholder/.test(rec.slug ?? "") ? -2 : 0);
  const prev = byKey.get(key);
  if (!prev || score > prev.score) byKey.set(key, { rec, score, key });
}
console.log("\n=== fallback availability for msrp-missing winners ===");
let nFixable = 0;
for (const { rec } of byKey.values()) {
  if (typeof rec.msrp === "number") continue;
  const cd = rec.curated_data ?? {};
  const opp = en(cd.original_pledge_price);
  const uex = rec.uex_prices;
  let uexVal = null;
  if (Array.isArray(uex) && uex.length) uexVal = uex[0];
  else if (uex && typeof uex === "object") uexVal = uex;
  const skus = Array.isArray(rec.skus) && rec.skus.length ? rec.skus : null;
  const wb = typeof rec.warbond_price === "number" ? rec.warbond_price : null;
  const any = opp ?? uexVal ?? skus ?? wb;
  if (any) nFixable++;
  console.log(JSON.stringify({ name: rec.name, opp, uex: uexVal, skuCount: skus?.length ?? 0, skuSample: skus?.[0] ?? null, wb }));
}
console.log("fixable:", nFixable);

// D) images array entry shape
const imgRec = inScope.find(r => Array.isArray(r.images) && r.images.length);
console.log("\nimages[0] keys:", Object.keys(imgRec.images[0] ?? {}));
console.log("images sample:", JSON.stringify(imgRec.images[0]).slice(0, 300));
// any record where images[0] lacks both urls but later entry has one?
let idxFix = 0;
for (const r of inScope) {
  if (!Array.isArray(r.images) || !r.images.length) continue;
  const first = r.images[0];
  const fu = first?.thumbnail_url ?? first?.original_url;
  if (!fu) { idxFix++; console.log("images[0] url-less:", r.name, JSON.stringify(r.images.map(i=>Object.keys(i))).slice(0,200)); }
}
console.log("records needing images[i>0]:", idxFix);

// E) release year for flight-ready winners (with en() fix)
const ALPHA_YEAR = { "2.6":2017,"3.0":2018,"3.1":2018,"3.2":2018,"3.3":2019,"3.4":2019,"3.5":2020,"3.6":2021,"3.7":2021,"3.8":2022,"3.9":2022,"3.10":2022,"3.11":2022,"3.12":2022,"3.13":2022,"3.14":2022,"3.15":2022,"3.16":2022,"3.17":2023,"3.18":2023,"3.19":2023,"3.20":2024,"3.21":2024,"3.22":2024,"3.23":2024,"3.24":2024,"3.25":2025,"3.26":2025,"3.27":2025,"3.28":2025,"3.29":2025,"4.0":2025,"4.1":2025,"4.2":2025,"4.3":2025,"4.4":2025,"4.5":2025,"4.6":2026,"4.7":2026,"4.8":2026,"4.9":2026,"4.10":2026 };
const yearFromDate = (s) => { const m = /^(\d{4})/.exec(String(s ?? "")); return m ? Number(m[1]) : null; };
console.log("\n=== release-year gaps (flight-ready winners) ===");
for (const { rec } of byKey.values()) {
  if (en(rec.production_status) !== "flight-ready") continue;
  const cd = rec.curated_data ?? {};
  const sale = yearFromDate(en(cd.sale_date)), concept = yearFromDate(en(cd.concept_date));
  const ver = en(cd.added_in_version);
  const vm = ver ? /Alpha\s+(\d+\.\d+)/i.exec(String(ver)) : null;
  const vy = vm ? (ALPHA_YEAR[vm[1]] ?? null) : null;
  if (!sale && !concept && !vy) {
    console.log(JSON.stringify({ name: rec.name, sale: cd.sale_date ?? null, concept: cd.concept_date ?? null, ver: ver ?? null, vm: vm?.[1] ?? null }));
  } else if (ver && vm && !ALPHA_YEAR[vm[1]]) {
    console.log("UNMAPPED:", rec.name, ver, "-> also sale:", cd.sale_date, "concept:", cd.concept_date);
  }
}

// F) shipmatrix_name of image-less winners; do sibling records share shipmatrix?
console.log("\n=== image-less winners: shipmatrix & sibling check ===");
for (const { rec, key } of byKey.values()) {
  const has = Array.isArray(rec.images) && rec.images.length;
  const anyVariant = inScope.some(v => norm2(v.shipmatrix_name ?? v.name) === key && Array.isArray(v.images) && v.images.length);
  if (has || anyVariant) continue;
  const sm = rec.shipmatrix_name;
  // siblings by shipmatrix_name only
  const sib = sm ? inScope.filter(v => norm2(v.shipmatrix_name) === norm2(sm) && Array.isArray(v.images) && v.images.length) : [];
  console.log(JSON.stringify({ name: rec.name, shipmatrix: sm, siblingImg: sib.map(s => s.name).slice(0,3) }));
}