// logic.test.js — unit tests for guess feedback rules (docs/RULES.md §4)
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPool, pickTarget, compareGuess, displayValue, roleColor, buildShareGrid, buildShareText, shipFeedback, computeHints, displayName, COLUMNS } from "../public/js/logic.js";
import { STRINGS } from "../public/js/i18n.js";

// Defaults first, then overrides (spread preserves explicit nulls and extra keys like special/uexPrice)
const mk = (o) => ({
  id: o.name,
  name: o.name,
  type: "ship",
  manufacturer: "Test Mfg",
  manufacturerCode: "TEST",
  roles: ["Fighter"],
  lengthM: 20,
  costUSD: 100,
  cargoSCU: 8,
  crewMin: 1,
  crewMax: 1,
  unreleased: false,
  releaseYear: 2020,
  image: null,
  logo: null,
  ...o,
});

test("buildPool: requires at least one type", () => {
  assert.throws(() => buildPool([], { ships: false, vehicles: false }));
});

test("buildPool: filters by type and unreleased", () => {
  const entries = [
    mk({ name: "A", type: "ship" }),
    mk({ name: "B", type: "ship", unreleased: true }),
    mk({ name: "C", type: "vehicle" }),
  ];
  assert.deepEqual(buildPool(entries, { ships: true }).map((e) => e.name), ["A"]);
  assert.deepEqual(buildPool(entries, { vehicles: true }).map((e) => e.name), ["C"]);
  assert.equal(buildPool(entries, { ships: true, includeUnreleased: true }).length, 2);
  assert.equal(buildPool(entries, { ships: true, vehicles: true, includeUnreleased: true }).length, 3);
});

test("pickTarget excludes own pick", () => {
  const pool = [mk({ name: "A" }), mk({ name: "B" })];
  for (let i = 0; i < 50; i++) {
    assert.notEqual(pickTarget(pool, pool[0]).id, "A");
  }
});

test("compareGuess: exact match wins, all green", () => {
  const s = mk({ name: "X" });
  const fb = compareGuess(s, s);
  assert.ok(fb.won);
  for (const col of ["ship", "manufacturer", "roles", "length", "cost", "cargo", "crew", "year"]) {
    assert.equal(fb[col].state, "green", col);
  }
});

test("compareGuess: manufacturer mismatch is red without arrow", () => {
  const a = mk({ name: "A", manufacturer: "M1" });
  const b = mk({ name: "B", manufacturer: "M2" });
  const fb = compareGuess(a, b);
  assert.equal(fb.manufacturer.state, "red");
  assert.equal(fb.manufacturer.dir, null);
});

test("compareGuess: role intersection is green", () => {
  const a = mk({ name: "A", roles: ["Fighter", "Racing"] });
  const b = mk({ name: "B", roles: ["Racing"] });
  assert.equal(compareGuess(a, b).roles.state, "green");
  const c = mk({ name: "C", roles: ["Mining"] });
  assert.equal(compareGuess(a, c).roles.state, "red");
});

test("compareGuess: numeric arrows point toward target", () => {
  const guess = mk({ name: "A", lengthM: 20, costUSD: 100, cargoSCU: 8, crewMax: 1 });
  const higher = mk({ name: "B", lengthM: 40, costUSD: 300, cargoSCU: 20, crewMax: 5, releaseYear: 2024 });
  const fb = compareGuess(guess, higher);
  assert.equal(fb.length.dir, "up");
  assert.equal(fb.cost.dir, "up");
  assert.equal(fb.cargo.dir, "up");
  assert.equal(fb.crew.dir, "up");
  const lower = mk({ name: "C", lengthM: 10, costUSD: 50, cargoSCU: 2, crewMax: 1, releaseYear: 2018 });
  const fb2 = compareGuess(guess, lower);
  assert.equal(fb2.length.dir, "down");
});

test("compareGuess: orange bands", () => {
  const target = mk({ name: "T", lengthM: 100, costUSD: 200, cargoSCU: 100, crewMax: 4, releaseYear: 2020 });
  // length ±15%: 110 close, 130 not
  assert.equal(compareGuess(mk({ name: "A", lengthM: 110 }), target).length.state, "orange");
  assert.equal(compareGuess(mk({ name: "B", lengthM: 130 }), target).length.state, "red");
  // cost ±20%: 230 close
  assert.equal(compareGuess(mk({ name: "C", costUSD: 230 }), target).cost.state, "orange");
  // crew ±1
  assert.equal(compareGuess(mk({ name: "D", crewMax: 5 }), target).crew.state, "orange");
  // year ±1
  assert.equal(compareGuess(mk({ name: "E", releaseYear: 2021 }), target).year.state, "orange");
  assert.equal(compareGuess(mk({ name: "F", releaseYear: 2023 }), target).year.state, "red");
});

test("compareGuess: Unreleased year handling", () => {
  const unreleased = mk({ name: "U", unreleased: true, releaseYear: null });
  const released = mk({ name: "R", releaseYear: 2020 });
  // Guessing Unreleased against a released target: red, arrow DOWN (target is
  // "earlier" than Unreleased) — user request 2026-12-28.
  const fb1 = compareGuess(unreleased, released);
  assert.equal(fb1.year.state, "red");
  assert.equal(fb1.year.dir, "down");
  assert.equal(fb1.year.value, "Unreleased");
  // Guessing a real year against an Unreleased target: red, arrow UP until the
  // correct Unreleased (green) is found.
  const fb1b = compareGuess(released, unreleased);
  assert.equal(fb1b.year.state, "red");
  assert.equal(fb1b.year.dir, "up");
  assert.equal(fb1b.year.value, 2020);
  const fb2 = compareGuess(mk({ id: "U", name: "U", unreleased: true, releaseYear: null }), unreleased);
  assert.equal(fb2.year.state, "green");
  assert.ok(fb2.won);
});

test("compareGuess: pledge-unavailable cell is red (wrong) / green (correct), per user rule 2026-12-27", () => {
  const a = mk({ name: "A", costUSD: null });
  const b = mk({ name: "B", costUSD: 100 });
  const fb = compareGuess(a, b);
  assert.equal(fb.cost.state, "red"); // "Pledge Not Available" vs a priced target = incorrect
  assert.equal(fb.cost.dir, null);
  const both = compareGuess(mk({ name: "C", costUSD: null }), mk({ name: "D", costUSD: null }));
  assert.equal(both.cost.state, "green"); // both lacking a price = correct
});

test("displayValue formatting", () => {
  const s = mk({ name: "S", lengthM: 30, costUSD: 90, cargoSCU: 64, crewMax: 2, releaseYear: 2022 });
  assert.equal(displayValue(s, "length"), "30m");
  assert.equal(displayValue(s, "cost"), "$90");
  assert.equal(displayValue(s, "cargo"), "64 SCU");
  assert.equal(displayValue(s, "crew"), "2");
  assert.equal(displayValue(s, "year"), "2022");
  assert.equal(displayValue(mk({ name: "U", unreleased: true, releaseYear: null }), "year"), "Unreleased");
  assert.equal(displayValue(mk({ name: "N", lengthM: null }), "length"), "—");
});

test("buildShareGrid: one emoji per guess per column", () => {
  const s = mk({ name: "X" });
  const fb = compareGuess(s, s);
  const grid = buildShareGrid([{ entry: s, fb }]);
  assert.equal(grid.length, 1);
  assert.equal(grid[0].length, COLUMNS.length);
  assert.ok(grid[0].every((c) => c === "🟩"));
});

test("buildShareText: localized headline, grid rows, url", () => {
  const grid = [["🟩", "🟥"], ["🟧", "⬜"]];
  const text = buildShareText({ headline: "Jeg fandt Carrack på 2 gæt!", grid, url: "http://x.test" });
  const lines = text.split("\n");
  assert.equal(lines[0], "Jeg fandt Carrack på 2 gæt!");
  assert.equal(lines[1], "🟩🟥");
  assert.equal(lines[2], "🟧⬜");
  assert.equal(lines[3], "http://x.test");
});

test("buildPool: unknown types are excluded from every pool", () => {
  const entries = [mk({ name: "A", type: "ship" }), mk({ name: "P", type: "powersuit" })];
  assert.deepEqual(buildPool(entries, { ships: true, vehicles: true }).map((e) => e.name), ["A"]);
});

test("shipFeedback: orange for same-family ships (Mustang-like)", () => {
  const a = mk({ name: "Mustang Alpha", manufacturer: "Consolidated Outland" });
  const b = mk({ name: "Mustang Beta", manufacturer: "Consolidated Outland" });
  assert.equal(shipFeedback(a, b).state, "orange");
  const c = mk({ name: "Carrack", manufacturer: "Anvil Aerospace" });
  assert.equal(shipFeedback(a, c).state, "red");
  assert.equal(shipFeedback(a, a).state, "green");
});

test("shipFeedback: event-variant words do not create false oranges (QA M2)", () => {
  const a = mk({ name: "C1 Spirit Wikelo Special", manufacturer: "Crusader Industries" });
  const b = mk({ name: "A2 Hercules Starlifter Wikelo War Special", manufacturer: "Crusader Industries" });
  assert.equal(shipFeedback(a, b).state, "red");
  // real family relations still orange
  const c = mk({ name: "Carrack", manufacturer: "Anvil Aerospace" });
  const d = mk({ name: "Carrack Expedition", manufacturer: "Anvil Aerospace" });
  assert.equal(shipFeedback(c, d).state, "orange");
});

test("shipFeedback: manufacturer prefix is not a series signal (user 2026-12-27)", () => {
  // real data shape: formal manufacturer name + code prefix inside the name
  const freelancer = mk({ name: "MISC Freelancer", manufacturer: "Musashi Industrial and Starflight Concern", manufacturerCode: "MISC" });
  const dur = mk({ name: "MISC Freelancer DUR", manufacturer: "Musashi Industrial and Starflight Concern", manufacturerCode: "MISC" });
  const pelican = mk({ name: "MISC Pelican", manufacturer: "Musashi Industrial and Starflight Concern", manufacturerCode: "MISC" });
  const mako = mk({ name: "MISC Reliant Mako", manufacturer: "Musashi Industrial and Starflight Concern", manufacturerCode: "MISC" });
  assert.equal(shipFeedback(freelancer, dur).state, "orange"); // same series, different model
  assert.equal(shipFeedback(pelican, freelancer).state, "red"); // different series, same mfr
  assert.equal(shipFeedback(mako, freelancer).state, "red");
  assert.equal(shipFeedback(freelancer, freelancer).state, "green");
});

test("displayName: ship cell shows the ship name without the manufacturer prefix", () => {
  assert.equal(
    displayName(mk({ name: "MISC Freelancer DUR", manufacturer: "Musashi Industrial and Starflight Concern", manufacturerCode: "MISC" })),
    "Freelancer DUR"
  );
  assert.equal(displayName(mk({ name: "100i", manufacturer: "Origin Manufacturing" })), "100i");
});

test("cargo: 0 is a real value, cell gets colour (not neutral)", () => {
  const zero = mk({ name: "Z", cargoSCU: 0 });
  const full = mk({ name: "F", cargoSCU: 50 });
  assert.equal(compareGuess(zero, zero).cargo.state, "green");
  assert.equal(compareGuess(zero, full).cargo.state, "red");
  assert.equal(compareGuess(zero, full).cargo.dir, "up");
  const nullCargo = mk({ name: "N", cargoSCU: null });
  assert.equal(compareGuess(nullCargo, full).cargo.state, "neutral");
});

test("computeHints: at most 3, valid keys, weak hints only", () => {
  const target = mk({ name: "Carrack", manufacturer: "Anvil Aerospace", roles: ["Expedition"], lengthM: 126, releaseYear: 2014 });
  const hints = computeHints(target);
  assert.ok(hints.length <= 3);
  const valid = new Set(["hintType", "hintMfrAlpha", "hintLength", "hintRole", "hintEra"]);
  for (const h of hints) assert.ok(valid.has(h.key), h.key);
  // never contains the exact name or exact numbers
  for (const h of hints) assert.ok(!String(h.arg).includes("Carrack"));
  // vagueness pass (user request 2026-12-29): manufacturer is an alphabet THIRD,
  // length is one of TWO coarse bands — never the exact initial or the exact metres.
  // (max 5 so every candidate hint is present regardless of the shuffle slice.)
  const all = computeHints(target, Math.random, 5);
  const mfr = all.find((h) => h.key === "hintMfrAlpha");
  assert.ok(mfr && ["A–F", "G–M", "N–Z"].includes(mfr.arg), `alphabet bucket: ${mfr?.arg}`);
  const len = all.find((h) => h.key === "hintLength");
  assert.ok(len && ["compact", "large"].includes(len.arg), `length band: ${len?.arg}`);
});

test("displayValue: pledge-not-available two-line cell", () => {
  const s = mk({ name: "S", costUSD: null });
  assert.equal(displayValue(s, "cost"), "Pledge Not Available\n0");
  const t2 = mk({ name: "T", costUSD: 90 });
  assert.equal(displayValue(t2, "cost"), "$90");
});

test("buildPool: special editions excluded unless opted in", () => {
  const entries = [
    mk({ name: "Standard" }),
    mk({ name: "Wikelo Build", special: true }),
  ];
  assert.deepEqual(buildPool(entries, { ships: true }).map((e) => e.name), ["Standard"]);
  assert.equal(buildPool(entries, { ships: true, special: true }).length, 2);
});

test("displayValue: aUEC price in parentheses for non-pledge ships", () => {
  const s = mk({ name: "S", costUSD: null, uexPrice: 33339600 });
  assert.equal(displayValue(s, "cost"), "(33,339,600 aUEC)");
});

test("compareGuess: cost compares via uexPrice when no pledge price", () => {
  const a = mk({ name: "A", costUSD: null, uexPrice: 100 });
  const b = mk({ name: "B", costUSD: null, uexPrice: 200 });
  assert.equal(compareGuess(a, b).cost.state, "red");
  assert.equal(compareGuess(a, b).cost.dir, "up");
});

test("confetti easter-egg tiers change only at high thresholds", () => {
  const f = STRINGS.en.statsConfetti;
  assert.ok(f(3).endsWith("times."));
  assert.ok(f(9).endsWith("times."));
  assert.ok(f(10).includes("warming up"));
  assert.ok(f(24).includes("warming up"));
  assert.ok(f(25).includes("party enthusiast"));
  assert.ok(f(49).includes("party enthusiast"));
  assert.ok(f(50).includes("celebration engineer"));
  assert.ok(f(100).includes("fears you"));
  assert.ok(f(250).includes("legend"));
  const da = STRINGS.da.statsConfetti;
  assert.ok(da(30).includes("festentusiast"));
  assert.ok(da(9).endsWith("gange."));
});

test("roleColor is deterministic", () => {
  assert.equal(roleColor("Mining"), roleColor("Mining"));
  assert.match(roleColor("Mining"), /^hsl\(\d+, 55%, 38%\)$/);
});