// app.js — single-player flow: mode → filter → guess → stats/share results.
// SP has NO ship pick: the system hides a random target (user requirement 2026-12-26).
// (Multiplayer, PROJ-002, will add per-player picks — each player's pick becomes another player's target.)
import { buildPool, pickTarget, compareGuess, displayValue, roleColor, buildShareGrid, buildShareText, COLUMNS } from "./logic.js";
import { STRINGS, setLang, getLang, t } from "./i18n.js";

const $ = (id) => document.getElementById(id);

const state = {
  dataset: [],
  pool: [],
  filter: { ships: true, vehicles: true, includeUnreleased: false },
  target: null,
  guesses: [], // [{entry, fb}]
};

// ---------- persistent stats (per browser, localStorage) ----------
const STATS_KEY = "scsg-stats";
function loadStats() {
  try {
    return JSON.parse(localStorage.getItem(STATS_KEY)) ?? { played: 0, totalGuesses: 0, unique: [] };
  } catch {
    return { played: 0, totalGuesses: 0, unique: [] };
  }
}
function saveStats(s) {
  try { localStorage.setItem(STATS_KEY, JSON.stringify(s)); } catch { /* private mode etc. */ }
}

// ---------- i18n ----------
function applyLang() {
  document.documentElement.lang = getLang();
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  renderHead();
  updatePoolCount();
}

$("langSelect").addEventListener("change", (e) => {
  setLang(e.target.value);
  applyLang();
});

// ---------- screens ----------
function show(screenId) {
  for (const s of document.querySelectorAll(".screen")) s.classList.add("hidden");
  $(screenId).classList.remove("hidden");
}

// ---------- content filter ----------
function currentFilter() {
  return {
    ships: $("chkShips").checked,
    vehicles: $("chkVehicles").checked,
    includeUnreleased: $("chkUnreleased").checked,
  };
}

function updatePoolCount() {
  if (!state.dataset.length) return;
  try {
    const pool = buildPool(state.dataset, currentFilter());
    $("poolCount").textContent = `Pool: ${pool.length} entries`;
    $("filterError").classList.toggle("hidden", currentFilter().ships || currentFilter().vehicles);
  } catch {
    $("filterError").classList.remove("hidden");
    $("poolCount").textContent = "";
  }
}

for (const id of ["chkShips", "chkVehicles", "chkUnreleased"]) {
  $(id).addEventListener("change", updatePoolCount);
}

$("btnFilterNext").addEventListener("click", () => {
  const f = currentFilter();
  if (!f.ships && !f.vehicles) {
    $("filterError").classList.remove("hidden");
    return;
  }
  startGame(f);
});

$("btnFilterBack").addEventListener("click", () => show("screen-mode"));

// ---------- game start (system picks the hidden target) ----------
function startGame(f) {
  state.filter = f;
  state.pool = buildPool(state.dataset, f);
  state.target = pickTarget(state.pool, null);
  state.guesses = [];
  $("gamePoolCount").textContent = String(state.pool.length);
  $("gameGuessCount").textContent = "0";
  $("guessSearch").value = "";
  $("guessMsg").classList.add("hidden");
  renderHead();
  renderBoard();
  show("screen-game");
  $("guessSearch").focus();
}

// ---------- board ----------
function renderHead() {
  const tr = $("boardHead");
  tr.innerHTML = "";
  for (const col of COLUMNS) {
    const th = document.createElement("th");
    th.textContent = t(`columns.${col}`);
    tr.appendChild(th);
  }
}

function cell(cls, valHtml, arrow) {
  const td = document.createElement("td");
  if (cls) td.classList.add(cls);
  if (arrow) {
    const a = document.createElement("span");
    a.className = "arrow";
    a.textContent = arrow === "up" ? "↑" : "↓";
    td.appendChild(a);
  }
  const v = document.createElement("span");
  v.className = "val";
  v.innerHTML = valHtml;
  td.appendChild(v);
  return td;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function guessRow(g) {
  const { entry, fb } = g;
  const tr = document.createElement("tr");

  // Ship cell (image bg + name)
  const bg = entry.image ? `background-image:url('/${entry.image}')` : "background:var(--panel2)";
  const shipTd = document.createElement("td");
  shipTd.className = `ship-cell ${fb.ship.state}`;
  shipTd.style.cssText = bg;
  shipTd.innerHTML = `<span class="shade"></span><span class="val">${escapeHtml(entry.name)}</span>`;
  tr.appendChild(shipTd);

  // Manufacturer
  const mfrTd = document.createElement("td");
  mfrTd.className = fb.manufacturer.state;
  mfrTd.innerHTML = entry.logo
    ? `<img src="/${entry.logo}" alt="${escapeHtml(entry.manufacturer)}" />`
    : `<span class="badge">${escapeHtml(entry.manufacturerCode ?? entry.manufacturer.slice(0, 4).toUpperCase())}</span>`;
  tr.appendChild(mfrTd);

  // Roles
  const roleTd = document.createElement("td");
  roleTd.className = fb.roles.state;
  const roles = (entry.roles ?? []).slice(0, 2);
  roleTd.innerHTML = roles.length
    ? roles.map((r) => `<span class="chip" style="background:${roleColor(r)}">${escapeHtml(r)}</span>`).join(" ")
    : "—";
  tr.appendChild(roleTd);

  // Numerics
  for (const [col, key] of [["length", "length"], ["cost", "cost"], ["cargo", "cargo"], ["crew", "crew"]]) {
    const fbCol = fb[key];
    tr.appendChild(cell(fbCol.state, escapeHtml(displayValue(entry, col)), fbCol.dir));
  }

  // Year
  const yFb = fb.year;
  tr.appendChild(cell(yFb.state, escapeHtml(String(yFb.value ?? "—")), yFb.dir));

  return tr;
}

function renderBoard() {
  const body = $("boardBody");
  body.innerHTML = "";
  for (const g of state.guesses) body.appendChild(guessRow(g));
}

// ---------- guessing ----------
let pendingGuess = null;

function suggest(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return state.pool
    .filter((e) => e.name.toLowerCase().includes(q) && !state.guesses.some((g) => g.entry.id === e.id))
    .slice(0, 8);
}

function renderSuggestions() {
  const box = $("guessSuggestions");
  const items = suggest($("guessSearch").value);
  box.innerHTML = "";
  if (!items.length) {
    box.classList.add("hidden");
    return;
  }
  for (const e of items) {
    const div = document.createElement("div");
    div.textContent = e.name;
    div.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      pendingGuess = e;
      $("guessSearch").value = e.name;
      box.classList.add("hidden");
    });
    box.appendChild(div);
  }
  box.classList.remove("hidden");
}

$("guessSearch").addEventListener("input", () => { pendingGuess = null; renderSuggestions(); });
$("guessSearch").addEventListener("keydown", (e) => { if (e.key === "Enter") submitGuess(); });
$("btnGuess").addEventListener("click", submitGuess);

function submitGuess() {
  const name = $("guessSearch").value.trim().toLowerCase();
  const entry =
    pendingGuess ?? state.pool.find((e) => e.name.toLowerCase() === name);
  if (!entry) {
    $("guessMsg").textContent = t("notInPool");
    $("guessMsg").classList.remove("hidden");
    return;
  }
  if (state.guesses.some((g) => g.entry.id === entry.id)) {
    $("guessMsg").textContent = t("alreadyGuessed");
    $("guessMsg").classList.remove("hidden");
    return;
  }
  $("guessMsg").classList.add("hidden");
  $("guessSuggestions").classList.add("hidden");

  const fb = compareGuess(entry, state.target);
  state.guesses.push({ entry, fb });
  $("gameGuessCount").textContent = String(state.guesses.length);
  $("guessSearch").value = "";
  pendingGuess = null;
  renderBoard();

  if (fb.won) {
    setTimeout(showResults, 900);
  }
}

// ---------- results (stardle-style stats + share card) ----------
let lastShareText = "";

function showResults() {
  const n = state.guesses.length;

  // Update persistent stats
  const stats = loadStats();
  stats.played += 1;
  stats.totalGuesses += n;
  for (const g of state.guesses) if (!stats.unique.includes(g.entry.id)) stats.unique.push(g.entry.id);
  saveStats(stats);

  // Header
  $("resultsShipName").textContent = state.target.name;
  $("resultsSubtitle").textContent = t("solvedIn")(n);

  // Stat boxes
  $("statPlayed").textContent = String(stats.played);
  $("statAvg").textContent = String(Math.round(stats.totalGuesses / stats.played));
  $("statGuesses").textContent = String(n);
  $("statUnique").textContent = String(stats.unique.length);

  // Share card: headline, coloured grid (visual), link
  $("shareHeadline").textContent = t("shareHeadline")(state.target.name, n);
  const grid = $("shareGrid");
  grid.innerHTML = "";
  const clsMap = { green: "sg", orange: "so", red: "sr" };
  for (const row of buildShareGrid(state.guesses)) {
    const rowEl = document.createElement("div");
    rowEl.className = "share-row";
    for (const emoji of row) {
      const cellEl = document.createElement("span");
      cellEl.className = clsMap[emoji === "🟩" ? "green" : emoji === "🟧" ? "orange" : "red"];
      rowEl.appendChild(cellEl);
    }
    grid.appendChild(rowEl);
  }
  $("shareLink").textContent = location.href;

  // Clipboard text (emoji grid version)
  lastShareText = buildShareText({
    name: state.target.name,
    guessCount: n,
    grid: buildShareGrid(state.guesses),
    url: location.href,
  });

  show("screen-results");
}

$("btnCopy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(lastShareText);
    $("btnCopy").textContent = t("copied");
    setTimeout(() => { $("btnCopy").textContent = t("copy"); }, 1500);
  } catch {
    // Clipboard API unavailable (e.g. http on non-localhost) — select fallback
    const ta = document.createElement("textarea");
    ta.value = lastShareText;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
});

$("btnPost").addEventListener("click", () => {
  window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(lastShareText)}`, "_blank", "noopener");
});

$("btnPlayAgain").addEventListener("click", () => {
  startGame(state.filter);
});

$("btnChangeSettings").addEventListener("click", () => show("screen-filter"));

$("btnSinglePlayer").addEventListener("click", () => {
  updatePoolCount();
  show("screen-filter");
});

// ---------- boot ----------
async function boot() {
  try {
    const res = await fetch("/data/ships.json");
    const data = await res.json();
    state.dataset = data.entries ?? [];
  } catch (err) {
    document.querySelector("main").innerHTML =
      `<p class="error">Failed to load data/ships.json — run <code>npm run fetch-data</code> first. (${err})</p>`;
    return;
  }
  applyLang();
  show("screen-mode");
}

boot();