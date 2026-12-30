// validate-data.mjs — schema + sanity checks for data/vehicles.json
import { readFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const raw = JSON.parse(await readFile(path.join(ROOT, "data", "vehicles.json"), "utf8"));
const entries = raw.entries ?? [];

const errors = [];
const warn = [];
const seen = new Set();

for (const e of entries) {
  const tag = e.name ?? e.id ?? "(unknown)";
  if (!e.id) errors.push(`${tag}: missing id`);
  if (seen.has(e.id)) errors.push(`${tag}: duplicate id ${e.id}`);
  seen.add(e.id);
  if (!["ship", "vehicle"].includes(e.type)) errors.push(`${tag}: bad type ${e.type}`);
  if (!e.manufacturer) errors.push(`${tag}: missing manufacturer`);
  if (!Array.isArray(e.roles)) errors.push(`${tag}: roles not an array`);
  if (e.lengthM !== null && (typeof e.lengthM !== "number" || e.lengthM <= 0 || e.lengthM > 1000))
    errors.push(`${tag}: implausible length ${e.lengthM}`);
  if (e.costUSD !== null && (typeof e.costUSD !== "number" || e.costUSD < 0 || e.costUSD > 100000))
    warn.push(`${tag}: odd cost ${e.costUSD}`);
  if (e.cargoSCU !== null && (typeof e.cargoSCU !== "number" || e.cargoSCU < 0 || e.cargoSCU > 100000))
    errors.push(`${tag}: implausible cargo ${e.cargoSCU}`);
  if (e.crewMin !== null && (e.crewMin < 0 || e.crewMin > 1000)) errors.push(`${tag}: implausible crew ${e.crewMin}`);
  if (!e.unreleased && e.releaseYear !== null && (e.releaseYear < 2012 || e.releaseYear > 2030))
    warn.push(`${tag}: odd release year ${e.releaseYear}`);
  if (e.unreleased && e.releaseYear !== null) errors.push(`${tag}: unreleased entry has a release year`);
}

const report = {
  ok: errors.length === 0,
  count: entries.length,
  errors: errors.slice(0, 50),
  warnings: warn.slice(0, 50),
  byType: {
    ship: entries.filter((e) => e.type === "ship").length,
    vehicle: entries.filter((e) => e.type === "vehicle").length,
  },
  unreleased: entries.filter((e) => e.unreleased).length,
  missingReleaseYearReleased: entries.filter((e) => !e.unreleased && !e.releaseYear).length,
  missingImage: entries.filter((e) => !e.image).length,
  missingCost: entries.filter((e) => e.costUSD === null).length,
};

console.log(JSON.stringify(report, null, 2));
process.exit(errors.length === 0 ? 0 : 1);