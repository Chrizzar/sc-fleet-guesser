// app.js — single-player flow: mode → filter → pick → guess → results.
import { buildPool, pickTarget, compareGuess, displayValue, roleColor, COLUMNS } from "./logic.js";
import { STRINGS, setLang, getLang, t } from "./i18n.js";

const $ = (id) => document.getElementById(id);

const state = {
  dataset: [],
  pool: [],
  filter: { ships: true, vehicles: true, includeUnreleased: false },
  ownPick: null,
  target: null,
  guesses: [], // [{entry, fb}]
};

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
  state.filter = f;
  state.pool = buildPool(state.dataset, f);
  renderPickList("");
  show("screen-pick");
});

$("btnFilterBack").addEventListener("click", () => show("screen-mode"));

// ---------- ship picker ----------
function pickCard(e) {
  const card = document.createElement("div");
  card.className = "pick-card";
  card.dataset.id = e.id;
  const imgHtml = e.image
    ? `<img src="/${e.image}" alt="" loading="lazy" />`
    : `<div class="no-img">🛰</div>`;
  card.innerHTML = `${imgHtml}<span class="name"></span>`;
  card.querySelector(".name").textContent = e.name;
  card.addEventListener("click", () => {
    document.querySelectorAll(".pick-card.selected").forEach((c) => c.classList.remove("selected"));
    card.classList.add("selected");
    state.ownPick = e;
    $("btnPickBegin").disabled = false;
  });
  return card;
}

function renderPickList(query) {
  const q = query.trim().toLowerCase();
  const list = state.pool
    .filter((e) => !q || e.name.toLowerCase().includes(q))
    .slice(0, 120);
  const el = $("pickList");
  el.innerHTML = "";
  for (const e of list) el.appendChild(pickCard(e));
}

let pickDebounce;
$("pickSearch").addEventListener("input", (e) => {
  clearTimeout(pickDebounce);
  pickDebounce = setTimeout(() => renderPickList(e.target.value), 120);
});

$("btnPickBack").addEventListener("click", () => show("screen-filter"));

$("btnPickBegin").addEventListener("click", () => {
  state.target = pickTarget(state.pool, state.ownPick);
  state.guesses = [];
  $("gameOwnPick").textContent = state.ownPick.name;
  $("gameGuessCount").textContent = "0";
  $("guessSearch").value = "";
  $("guessMsg").classList.add("hidden");
  renderHead();
  renderBoard();
  show("screen-game");
  $("guessSearch").focus();
});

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

// ---------- results ----------
function showResults() {
  const n = state.guesses.length;
  $("resultsTitle").textContent = t("won");
  $("resultsDetail").textContent = t("wonIn")(n);
  const box = $("resultShip");
  box.innerHTML = "";
  if (state.target.image) {
    const img = document.createElement("img");
    img.src = `/${state.target.image}`;
    box.appendChild(img);
  }
  const info = document.createElement("div");
  info.innerHTML = `<strong>${escapeHtml(state.target.name)}</strong><br/><span class="subtitle">${escapeHtml(
    (state.target.roles ?? []).join(", ") || "—"
  )}</span>`;
  box.appendChild(info);
  show("screen-results");
}

$("btnPlayAgain").addEventListener("click", () => {
  state.target = pickTarget(state.pool, state.ownPick);
  state.guesses = [];
  $("gameGuessCount").textContent = "0";
  renderBoard();
  show("screen-game");
  $("guessSearch").focus();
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