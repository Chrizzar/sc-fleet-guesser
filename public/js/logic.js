// logic.js — pure game logic for the ship guesser (no DOM).
// ES module; also imported by tests/logic.test.js via node.

export const COLUMNS = ["ship", "manufacturer", "roles", "length", "cost", "cargo", "crew", "year"];

// Tunable "close" bands (docs/RULES.md §4). rel = fraction of target value; abs = absolute units.
export const BANDS = {
  length: { rel: 0.15 }, // ±15%
  cost: { rel: 0.2 },    // ±20%
  cargo: { rel: 0.25 },  // ±25%
  crew: { abs: 1 },      // ±1
  year: { abs: 1 },      // ±1 year
};

/** Build the playable pool from the dataset + content filter. */
export function buildPool(entries, filter) {
  const { ships = false, vehicles = false, includeUnreleased = false, special = false } = filter ?? {};
  if (!ships && !vehicles) throw new Error("At least one of ships/vehicles must be selected");
  // Whitelist: only known types enter the pool (peer-review fix: unknown types must not leak).
  return entries.filter((e) => {
    if (e.type === "ship" && !ships) return false;
    if (e.type === "vehicle" && !vehicles) return false;
    if (e.type !== "ship" && e.type !== "vehicle") return false;
    if (e.unreleased && !includeUnreleased) return false;
    // Special editions (Wikelo/Teach's/event builds) are opt-in harder mode (user 2026-12-26).
    if (e.special && !special) return false;
    return true;
  });
}

/** Pick a random target from the pool, excluding the player's own pick. */
export function pickTarget(pool, ownPick, rng = Math.random) {
  const candidates = pool.filter((e) => e.id !== ownPick?.id);
  if (candidates.length === 0) throw new Error("Pool too small to assign a target");
  return candidates[Math.floor(rng() * candidates.length)];
}

function numericFeedback(guessVal, targetVal, band) {
  // returns { state: 'green'|'orange'|'red'|'neutral', dir: 'up'|'down'|null }
  // neutral = not comparable (missing data): rendered "—" with no colour/arrow (RULES §4).
  if (guessVal === null || guessVal === undefined || targetVal === null || targetVal === undefined)
    return { state: "neutral", dir: null };
  if (guessVal === targetVal) return { state: "green", dir: null };
  const dir = targetVal > guessVal ? "up" : "down";
  const diff = Math.abs(targetVal - guessVal);
  const close = band.abs !== undefined ? diff <= band.abs : diff <= Math.abs(targetVal) * band.rel;
  return { state: close ? "orange" : "red", dir };
}

// Event/paint variant words are not family signals (QA M2): "C1 Spirit Wikelo Special" and
// "A2 Hercules Starlifter Wikelo War Special" are unrelated despite sharing "wikelo"/"special".
const VARIANT_WORDS = new Set([
  "wikelo", "pyam", "exec", "special", "war", "sneak", "work", "savior", "speedy",
  "alliance", "edition", "executive", "best", "show", "pirate", "yellowjacket",
  "kue", "force", "velocity", "star", "kitten",
]);

const nameTokens = (s) =>
  String(s ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !VARIANT_WORDS.has(t));

/** Ship identity feedback: green = exact; orange = same SERIES (same manufacturer plus a
 *  shared model token, e.g. "Freelancer" vs "Freelancer DUR", "Mustang Alpha" vs
 *  "Mustang Beta"); red = otherwise. Manufacturer words inside names ("MISC Freelancer")
 *  are not series signals — user feedback 2026-12-27: Pelican / Reliant Mako must stay
 *  red against a Freelancer target even though they share the manufacturer. */
export function shipFeedback(guess, target) {
  if (guess.id === target.id) return { state: "green", dir: null };
  const sameMfr = guess.manufacturer === target.manufacturer && guess.manufacturer !== "Unknown";
  // Names carry the manufacturer CODE as a prefix ("MISC Freelancer") while the
  // manufacturer field holds the formal name — exclude code and name words both.
  const seriesTokens = (e) => {
    const code = String(e.manufacturerCode ?? "").toLowerCase();
    const mfr = String(e.manufacturer ?? "").toLowerCase();
    return nameTokens(e.name).filter((t) => t !== code && !mfr.includes(t));
  };
  const sharedToken = seriesTokens(guess).some((t) => seriesTokens(target).includes(t));
  if (sameMfr && sharedToken) return { state: "orange", dir: null };
  return { state: "red", dir: null };
}

/** Ship name without the manufacturer prefix ("MISC Freelancer DUR" -> "Freelancer DUR"):
 *  the ship column shows the ship name only (user feedback 2026-12-27). */
export function displayName(entry) {
  const name = String(entry?.name ?? "");
  const low = name.toLowerCase();
  for (const pre of [String(entry?.manufacturer ?? "").trim(), String(entry?.manufacturerCode ?? "").trim()]) {
    if (pre && low.startsWith(`${pre.toLowerCase()} `)) return name.slice(pre.length + 1);
  }
  return name;
}

/** Compare a guess against the target; returns per-column feedback per RULES.md §4. */
export function compareGuess(guess, target) {
  const result = {};

  // Ship (identity) — now with orange "close family" tier
  result.ship = shipFeedback(guess, target);

  // Manufacturer
  result.manufacturer = {
    state: guess.manufacturer === target.manufacturer ? "green" : "red",
    dir: null,
  };

  // Roles (any intersection)
  const gRoles = guess.roles ?? [];
  const tRoles = target.roles ?? [];
  const intersect = gRoles.some((r) => tRoles.includes(r));
  result.roles = { state: intersect ? "green" : "red", dir: null };

  // Numerics
  result.length = numericFeedback(guess.lengthM ?? null, target.lengthM ?? null, BANDS.length);
  // Value: pledge price first, else in-game aUEC price (special editions) for comparison.
  const gCost = guess.costUSD ?? guess.uexPrice ?? null;
  const tCost = target.costUSD ?? target.uexPrice ?? null;
  result.cost = numericFeedback(gCost, tCost, BANDS.cost);
  // A "Pledge Not Available" guess cell is green only when the target also lacks a
  // price, red otherwise (user feedback 2026-12-27) — replaces the neutral state here.
  if (gCost == null) result.cost = { state: tCost == null ? "green" : "red", dir: null };
  // Cargo: 0 is a real value (no cargo), not missing data — the cell must be coloured
  // (user feedback 2026-12-26: black/empty cargo cell looked broken). Only true nulls stay neutral.
  result.cargo = numericFeedback(guess.cargoSCU ?? null, target.cargoSCU ?? null, BANDS.cargo);
  const gCrew = guess.crewMax ?? guess.crewMin ?? null;
  const tCrew = target.crewMax ?? target.crewMin ?? null;
  result.crew = numericFeedback(gCrew, tCrew, BANDS.crew);

  // Release year (special "Unreleased" handling)
  const gYear = guess.unreleased ? "Unreleased" : guess.releaseYear;
  const tYear = target.unreleased ? "Unreleased" : target.releaseYear;
  if (gYear === null || tYear === null || gYear === undefined || tYear === undefined) {
    result.year = { state: "neutral", dir: null, value: gYear ?? null };
  } else if (gYear === tYear) {
    result.year = { state: "green", dir: null, value: gYear };
  } else if (gYear === "Unreleased" || tYear === "Unreleased") {
    // Unreleased counts as "later than any release year": guessing a real year
    // against an Unreleased target points UP, guessing Unreleased against a real
    // year points DOWN — red until the correct Unreleased (green) is found
    // (user request 2026-12-28).
    result.year = { state: "red", dir: gYear === "Unreleased" ? "down" : "up", value: gYear };
  } else {
    const fb = numericFeedback(gYear, tYear, BANDS.year);
    result.year = { ...fb, value: gYear };
  }

  result.won = guess.id === target.id;
  return result;
}

/** Display value helpers (UI-facing, but pure). */
export function displayValue(entry, col) {
  switch (col) {
    case "length": return entry.lengthM != null ? `${entry.lengthM}m` : "—";
    // Pledge price, else in-game aUEC price in parentheses (user rule 2026-12-26),
    // else two-line "Pledge Not Available / 0".
    case "cost":
      if (entry.costUSD != null) return `$${entry.costUSD}`;
      if (entry.uexPrice != null) return `(${entry.uexPrice.toLocaleString("en-US")} aUEC)`;
      return "Pledge Not Available\n0";
    case "cargo": return entry.cargoSCU != null ? `${entry.cargoSCU} SCU` : "—";
    case "crew": {
      const c = entry.crewMax ?? entry.crewMin;
      return c != null ? String(c) : "—";
    }
    case "year": return entry.unreleased ? "Unreleased" : (entry.releaseYear != null ? String(entry.releaseYear) : "—");
    default: return null;
  }
}

/** Share-card grid: one emoji per guess row × column (stardle-style). */
const EMOJI = { green: "🟩", orange: "🟧", red: "🟥", neutral: "⬜" };
export function buildShareGrid(guesses) {
  return guesses.map((g) => COLUMNS.map((c) => EMOJI[g.fb[c]?.state] ?? "🟥"));
}

/** Clipboard/X share text: localized headline line, emoji grid, link. */
export function buildShareText({ headline, grid, url }) {
  const rows = grid.map((r) => r.join("")).join("\n");
  return [headline, rows, url ?? ""].filter(Boolean).join("\n");
}

// ---------- optional hints (user feature 2026-12-26) ----------
// Deliberately weak — vagueness pass 2026-12-29 (user: "too easy to guess from the
// hints"): manufacturer as an alphabet THIRD (not the exact initial), length as TWO
// coarse bands, role as a soft category, era as a rough period. Capped per game,
// shuffled — "a little help", never a giveaway.
function roleCategory(roles) {
  const s = (roles ?? []).join(" ").toLowerCase();
  if (/combat|fighter|bomber|gunship|interceptor|gun ship|anti-|anti-air|anti-vehicle/.test(s)) return "combat";
  if (/freight|cargo|transport|hauling|refueling|fuel/.test(s)) return "cargo";
  if (/mining|salvage/.test(s)) return "industry";
  if (/exploration|science|pathfinder|expedition/.test(s)) return "exploration";
  if (/racing|competition/.test(s)) return "racing";
  if (/medical/.test(s)) return "medical";
  return null;
}

/** Returns up to `max` localized-ready hint descriptors {key, arg} for the target.
 *  `max` defaults to 3 (the single-player cap); multiplayer computes 4 so the
 *  give-up popup can grant one extra hint beyond the normal cap. */
export function computeHints(target, rng = Math.random, max = 3) {
  const hints = [{ key: "hintType", arg: target.type }];
  const first = String(target.manufacturer ?? "").trim().charAt(0).toUpperCase();
  if (first) {
    // Alphabet THIRD instead of the exact initial: with ~15 manufacturers a single
    // letter narrows the pool far too aggressively (user request 2026-12-29).
    const c = first.charCodeAt(0);
    const bucket = c <= "F".charCodeAt(0) ? "A–F" : c <= "M".charCodeAt(0) ? "G–M" : "N–Z";
    hints.push({ key: "hintMfrAlpha", arg: bucket });
  }
  if (target.lengthM != null) {
    // Two coarse bands (was three: 30/80 m) — vagueness pass 2026-12-29.
    hints.push({ key: "hintLength", arg: target.lengthM < 60 ? "compact" : "large" });
  }
  const cat = roleCategory(target.roles);
  if (cat) hints.push({ key: "hintRole", arg: cat });
  if (target.unreleased) {
    hints.push({ key: "hintEra", arg: "unreleased" });
  } else if (target.releaseYear != null) {
    hints.push({
      key: "hintEra",
      arg: target.releaseYear < 2020 ? "early" : target.releaseYear < 2027 ? "recent" : "future",
    });
  }
  for (let i = hints.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [hints[i], hints[j]] = [hints[j], hints[i]];
  }
  return hints.slice(0, max);
}

/** Deterministic colour for a role chip (hash → hue). */
export function roleColor(role) {
  let h = 0;
  for (const ch of String(role)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h}, 55%, 38%)`;
}