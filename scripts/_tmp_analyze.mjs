import { readFile } from "node:fs/promises";
const records = JSON.parse(await readFile("scripts/_tmp_raw_vehicles.json", "utf8"));
const inScope = records.filter((r) => !r.is_power_suit);
const norm2 = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");

// Reproduce dedupe winner selection
const byKey = new Map();
for (const rec of inScope) {
  const key = norm2(rec.shipmatrix_name ?? rec.name);
  const score = (rec.production_status === "flight-ready" ? 2 : 0) + (/display|bis|concept|placeholder/.test(rec.slug ?? "") ? -2 : 0);
  const prev = byKey.get(key);
  if (!prev || score > prev.score) byKey.set(key, { rec, score, key });
}

// Show one full record's top-level keys
const sample = inScope[0];
console.log("TOP-LEVEL KEYS:", Object.keys(sample).join(", "));
console.log("CURATED KEYS:", Object.keys(sample.curated_data ?? {}).join(", "));
console.log("");

// 1. COST analysis
const costMissing = [];
for (const { rec, key } of byKey.values()) {
  if (typeof rec.msrp !== "number") {
    const cd = rec.curated_data ?? {};
    costMissing.push({
      name: rec.name, slug: rec.slug, status: rec.production_status,
      msrp: rec.msrp,
      original_pledge_price: cd.original_pledge_price ?? null,
      hasUex: Array.isArray(cd.uex_prices) ? cd.uex_prices.length : typeof cd.uex_prices,
      uexSample: cd.uex_prices?.[0] ?? null,
      hasSkus: Array.isArray(rec.skus) ? rec.skus.length : (rec.skus ? "obj" : "none"),
      cdKeys: Object.keys(cd).filter(k => /price|cost|msrp|pledge/i.test(k)),
    });
  }
}
console.log(`=== COST MISSING (${costMissing.length}) ===`);
for (const c of costMissing) console.log(JSON.stringify(c));

// 2. IMAGE analysis: which dedupe winners lack images; do variants have them?
console.log(`\n=== IMAGE analysis ===`);
let imgWin = 0, imgVar = 0, imgNone = 0;
const noImgList = [];
for (const { rec, key } of byKey.values()) {
  const winnerHas = Array.isArray(rec.images) && rec.images.length > 0;
  if (winnerHas) { imgWin++; continue; }
  // search variants with same key
  const variants = inScope.filter(r => norm2(r.shipmatrix_name ?? r.name) === key);
  const withImg = variants.find(v => Array.isArray(v.images) && v.images.length > 0);
  if (withImg) { imgVar++; noImgList.push({ name: rec.name, fix: withImg.name, imgs: withImg.images.map(i => i.thumbnail_url ?? i.original_url) }); }
  else { imgNone++; noImgList.push({ name: rec.name, fix: null }); }
}
console.log(`winners with images: ${imgWin}, salvageable from variants: ${imgVar}, none anywhere: ${imgNone}`);
for (const n of noImgList) console.log(JSON.stringify(n));

// 3. RELEASE YEAR analysis for flight-ready entries without year
console.log(`\n=== RELEASE YEAR analysis ===`);
const ALPHA_YEAR = { "2.6":2017,"3.0":2018,"3.1":2018,"3.2":2018,"3.3":2019,"3.4":2019,"3.5":2020,"3.6":2021,"3.7":2021,"3.8":2022,"3.9":2022,"3.10":2022,"3.11":2022,"3.12":2022,"3.13":2022,"3.14":2022,"3.15":2022,"3.16":2022,"3.17":2023,"3.18":2023,"3.19":2023,"3.20":2024,"3.21":2024,"3.22":2024,"3.23":2024,"3.24":2024,"3.25":2025,"3.26":2025,"3.27":2025,"3.28":2025,"3.29":2025,"4.0":2025,"4.1":2025,"4.2":2025,"4.3":2025,"4.4":2025,"4.5":2025,"4.6":2026,"4.7":2026,"4.8":2026,"4.9":2026,"4.10":2026 };
for (const { rec } of byKey.values()) {
  if (rec.production_status !== "flight-ready") continue;
  const cd = rec.curated_data ?? {};
  const y = cd.sale_date || cd.concept_date || cd.added_in_version;
  if (!y) {
    // check variants too
    const variants = inScope.filter(v => v.production_status === "flight-ready" && norm2(v.shipmatrix_name ?? v.name) === norm2(rec.shipmatrix_name ?? rec.name));
    const fix = variants.map(v => ({ n: v.name, sale: v.curated_data?.sale_date, concept: v.curated_data?.concept_date, ver: v.curated_data?.added_in_version })).filter(x => x.sale || x.concept || x.ver);
    console.log(JSON.stringify({ name: rec.name, cdKeys: Object.keys(cd), variantYears: fix }));
  } else if (cd.added_in_version && !ALPHA_YEAR[/Alpha\s+(\d+\.\d+)/i.exec(String(cd.added_in_version))?.[1]]) {
    console.log("UNMAPPED VERSION:", rec.name, cd.added_in_version);
  }
}

// 4. Manufacturers
const mfrs = [...new Set(inScope.map(r => r.manufacturer?.name).filter(Boolean))].sort();
console.log("\n=== MANUFACTURERS ===");
console.log(mfrs.join(" | "));