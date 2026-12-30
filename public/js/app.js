// app.js — single-player flow: mode → filter → guess → stats/share results.
// SP has NO ship pick: the system hides a random target (user requirement 2026-12-26).
// (Multiplayer, PROJ-002, will add per-player picks — each player's pick becomes another player's target.)
import { buildPool, pickTarget, compareGuess, displayValue, buildShareGrid, buildShareText, computeHints, displayName, COLUMNS } from "./logic.js";
import { qrcode } from "./vendor/qrcode.mjs"; // MIT, vendored: QR for room invites (PROJ-002c)
import { STRINGS, setLang, getLang, t } from "./i18n.js";
import { playCelebration, confettiActive } from "./confetti.js";

const $ = (id) => document.getElementById(id);

const state = {
  dataset: [],
  pool: [],
  filter: { ships: true, vehicles: true, includeUnreleased: false, mfrSearch: false, hints: false, special: false },
  target: null,
  guesses: [], // [{entry, fb}] chronological
  hints: [], // [{key, arg}] computed per game
  hintIdx: 0,
};

// ---------- persistent stats (per browser, localStorage) ----------
const STATS_KEY = "scsg-stats";
function defaultStats() {
  return { played: 0, totalGuesses: 0, unique: [] };
}
function loadStats() {
  try {
    const s = JSON.parse(localStorage.getItem(STATS_KEY));
    // Validate shape (peer-review fix: corrupt data must not crash the results screen).
    if (!s || typeof s.played !== "number" || typeof s.totalGuesses !== "number" || !Array.isArray(s.unique))
      return defaultStats();
    return s;
  } catch {
    return defaultStats();
  }
}
function saveStats(s) {
  try { localStorage.setItem(STATS_KEY, JSON.stringify(s)); } catch { /* private mode etc. */ }
}

// ---------- single-player session persistence (PROJ-071, user request 2026-12-30) ----------
// An interrupted SP game (accidental tab close / browser restart / back-navigation)
// is preserved and restored exactly like the MP room session: localStorage token with
// the same ~30-minute TTL, cleared when the game ends (results / give-up / new game).
// NOT a cookie — browser-local storage only; the disclosure banner stays unchanged
// (user instruction 2026-12-30). Saved at game start, after every guess and every
// hint; the target itself is stored by ID and re-resolved against the fresh dataset.
const SP_SESSION_KEY = "fg-sp-session";
function spSaveSession() {
  if (!state.target) return;
  try {
    localStorage.setItem(SP_SESSION_KEY, JSON.stringify({
      v: 1,
      ts: Date.now(),
      filter: state.filter,
      targetId: state.target.id,
      guesses: state.guesses.map((g) => ({ id: g.entry.id, fb: g.fb })),
      hints: state.hints,
      hintIdx: state.hintIdx,
      hintDoneShown: !!state.hintDoneShown,
    }));
  } catch { /* private mode */ }
}
function spClearSession() { try { localStorage.removeItem(SP_SESSION_KEY); } catch { /* ignore */ } }
function spLoadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SP_SESSION_KEY) ?? "null");
    if (!s || s.v !== 1 || !Array.isArray(s.guesses)) return null;
    if (typeof s.ts !== "number" || Date.now() - s.ts > SESSION_TTL_MS) {
      localStorage.removeItem(SP_SESSION_KEY); // expired
      return null;
    }
    return s;
  } catch { return null; }
}
// Rebuild the interrupted game from the saved snapshot. Returns true when the game
// screen (or the results screen, when the last saved guess was the winning one) is up.
function spRestoreSession() {
  const s = spLoadSession();
  if (!s || !state.dataset.length || !s.targetId) return false;
  const byId = (id) => state.dataset.find((e) => e.id === id);
  const target = byId(s.targetId);
  if (!target) { spClearSession(); return false; }
  const guesses = [];
  for (const g of s.guesses) {
    const entry = byId(g?.id);
    if (!entry || !g.fb) { spClearSession(); return false; } // dataset drifted: don't guess
    guesses.push({ entry, fb: g.fb });
  }
  const f = s.filter ?? {};
  state.filter = {
    ships: !!f.ships, vehicles: !!f.vehicles, includeUnreleased: !!f.includeUnreleased,
    mfrSearch: !!f.mfrSearch, hints: !!f.hints, special: !!f.special,
  };
  state.pool = buildPool(state.dataset, state.filter);
  if (!state.pool.some((e) => e.id === target.id)) { spClearSession(); return false; } // target no longer in pool
  state.target = target;
  state.guesses = guesses;
  state.hints = Array.isArray(s.hints) ? s.hints : [];
  state.hintIdx = Math.min(s.hintIdx ?? 0, state.hints.length);
  state.hintDoneShown = !!s.hintDoneShown;
  // Last revealed hint stays in the side text (same look as clicking through them)
  const last = state.hintIdx > 0 ? state.hints[state.hintIdx - 1] : null;
  $("hintText").textContent = last ? t(last.key)(last.arg) : "";
  hideHintsPopup();
  $("btnHint").classList.toggle("hidden", !state.filter.hints);
  $("btnHint").classList.remove("lit");
  $("gamePoolCount").textContent = String(state.pool.length);
  $("gameGuessCount").textContent = String(state.guesses.length);
  $("guessSearch").value = "";
  $("guessSearch").disabled = false;
  $("btnGuess").disabled = false;
  $("guessMsg").classList.add("hidden");
  pendingGuess = null;
  closeSuggestions();
  renderHead();
  renderBoard(); // restored rows appear instantly — no replay animation (same rule as MP resume)
  // Solved right before the interruption: go straight to the results (records stats once)
  const lastGuess = state.guesses[state.guesses.length - 1];
  if (lastGuess?.fb?.won) { spClearSession(); showResults(); return true; }
  show("screen-game");
  $("guessSearch").focus();
  return true;
}

// ---------- i18n ----------
function applyLang() {
  document.documentElement.lang = getLang();
  document.title = `${t("title")} — Star Citizen`;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
  });
  renderHead();
  updatePoolCount();
  updateMpHostPool(); // MP host pool preview is JS-set (no data-i18n) — refresh on language switch (UX pass 2026-12-28)
  // MP briefing gate strings are JS-set too (ready counter, settings list, waiting hint —
  // user request 2026-12-29): re-render the lobby so a language switch never leaves the
  // briefing card half-translated (same convention as updateMpHostPool, UX pass 2026-12-29).
  if (typeof mp !== "undefined" && mp.room && !$("screen-mp-lobby").classList.contains("hidden")) renderLobby();
  // The round-over window's waiting message is JS-set as well: re-render it in the new
  // language while the window is open (mpRenderWait stores its arguments in the dataset).
  const waitEl = $("mpWaitHost");
  if (waitEl && !waitEl.classList.contains("hidden") && waitEl.dataset.msgKey) {
    mpRenderWait(waitEl.dataset.round, waitEl.dataset.total, waitEl.dataset.msgKey);
  }
  // The game-over window's player-facing waiting line is JS-set too (user request
  // 2026-12-30): re-render it in the new language while the window is open.
  const finalWait = $("mpFinalWait");
  if (finalWait && !finalWait.classList.contains("hidden")) finalWait.textContent = t("mpFinalWaitMsg");
  updatePlaceholder();
}

// Placeholder adapts to the selected pool composition (user feedback 2026-12-26)
function updatePlaceholder() {
  const f = currentFilter();
  const key = f.ships && f.vehicles ? "searchBoth" : f.ships ? "searchShip" : "searchVehicle";
  $("guessSearch").placeholder = t(key);
}

// ---------- custom language dropdown (replaces the native select) ----------
function syncLangWidget() {
  $("langBtnLabel").textContent = getLang() === "da" ? "Dansk" : "English";
  for (const b of document.querySelectorAll("#langMenu button")) {
    b.classList.toggle("active", b.dataset.lang === getLang());
  }
}
$("langBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const hidden = $("langMenu").classList.toggle("hidden");
  $("langBtn").setAttribute("aria-expanded", String(!hidden));
});
for (const b of document.querySelectorAll("#langMenu button")) {
  b.addEventListener("click", () => {
    setLang(b.dataset.lang);
    applyLang();
    syncLangWidget();
    $("langMenu").classList.add("hidden");
    $("langBtn").setAttribute("aria-expanded", "false");
  });
}
document.addEventListener("click", (e) => {
  if (!e.target.closest(".lang-widget")) {
    $("langMenu").classList.add("hidden");
    $("langBtn").setAttribute("aria-expanded", "false");
  }
});
syncLangWidget();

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
    mfrSearch: $("chkMfrSearch")?.checked ?? false,
    hints: $("chkHints")?.checked ?? false,
    special: $("chkSpecial")?.checked ?? false,
  };
}

function updatePoolCount() {
  if (!state.dataset.length) return;
  try {
    const pool = buildPool(state.dataset, currentFilter());
    // i18n (UX pass 2026-12-28): was hardcoded "Pool: N entries" — the Danish UI now
    // gets "Pulje: N objekter" like every other string (key shared with the MP host preview)
    $("poolCount").textContent = t("poolPreview")(pool.length);
    $("filterError").classList.toggle("hidden", currentFilter().ships || currentFilter().vehicles);
    updatePlaceholder();
  } catch {
    $("filterError").classList.remove("hidden");
    $("poolCount").textContent = "";
  }
}

for (const id of ["chkShips", "chkVehicles", "chkUnreleased", "chkMfrSearch", "chkHints", "chkSpecial"]) {
  $(id)?.addEventListener("change", updatePoolCount);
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
// exclude: optional {id} to avoid redrawing the same target (anti-repeat on Play Again, small pools).
function startGame(f, exclude = null) {
  state.filter = f;
  state.pool = buildPool(state.dataset, f);
  try {
    state.target = pickTarget(state.pool, exclude);
  } catch {
    state.target = pickTarget(state.pool, null); // pool of 1: no alternative
  }
  state.guesses = [];
  pendingGuess = null; // peer-review fix: stale suggestion must not leak into a new game
  closeSuggestions();
  // Hints (optional, easier mode): up to 3 weak clues per game
  state.hints = state.filter.hints ? computeHints(state.target) : [];
  state.hintIdx = 0;
  state.hintDoneShown = false;
  $("hintText").textContent = "";
  hideHintsPopup();
  // How-to-play opens on every new game unless the player suppressed it (user feedback 2026-12-27)
  if (!helpDismissed()) openHelp();
  $("btnHint").classList.toggle("hidden", !state.filter.hints);
  $("btnHint").classList.remove("lit");
  $("gamePoolCount").textContent = String(state.pool.length);
  $("gameGuessCount").textContent = "0";
  $("guessSearch").value = "";
  $("guessSearch").disabled = false;
  $("btnGuess").disabled = false;
  $("guessMsg").classList.add("hidden");
  renderHead();
  renderBoard();
  show("screen-game");
  $("guessSearch").focus();
  spSaveSession(); // PROJ-071: the fresh game is immediately restorable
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
    // Thick stardle-style arrows drawn as SVG backgrounds (user feedback 2026-12-26)
    const a = document.createElement("span");
    a.className = `arrow ${arrow === "up" ? "arrow-up" : "arrow-down"}`;
    td.appendChild(a);
  }
  const v = document.createElement("span");
  v.className = "val";
  // The special fallback strings render one size smaller than normal values/years
  // (user feedback 2026-12-27)
  if (String(valHtml).includes("Pledge Not Available") || String(valHtml).trim() === "Unreleased") {
    v.classList.add("val-small");
  }
  // Support two-line cells (e.g. "Pledge Not Available / 0")
  v.innerHTML = String(valHtml).replace(/\n/g, "<br/>");
  td.appendChild(v);
  return td;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function guessRow(g, animate = false) {
  const { entry, fb } = g;
  const tr = document.createElement("tr");
  let colIdx = 0;
  const stagger = (td) => {
    if (!animate) return td;
    td.classList.add("tile");
    // 2.5 s total reveal: 8 tiles x 0.312 s (user feedback 2026-12-26)
    td.style.animationDelay = `${colIdx++ * 312}ms`;
    return td;
  };

  // Ship cell (image bg + name + coloured border hue). Sanitise path for inline CSS.
  const safeImg = entry.image && /^[\w\-./]+$/.test(entry.image) ? `/${entry.image}` : null;
  const bg = safeImg ? `background-image:url('${safeImg}')` : "background:var(--panel2)";
  const shipTd = document.createElement("td");
  shipTd.className = `ship-cell ${fb.ship.state}`;
  shipTd.style.cssText = bg;
  // Ship name links to the starcitizen.tools vehicle page when known (user feedback 2026-12-27)
  // Cell shows the ship name only — manufacturer prefix stripped (user feedback 2026-12-27)
  const shownName = displayName(entry);
  const nameHtml = `<span class="val">${escapeHtml(shownName)}</span>`;
  const wikiUrl = typeof entry.wikiUrl === "string" && entry.wikiUrl.startsWith("https://starcitizen.tools/")
    ? entry.wikiUrl
    : null;
  // Invisible overlay anchor so the entire cell is clickable (user feedback 2026-12-27)
  shipTd.innerHTML =
    `<span class="shade"></span>` +
    nameHtml +
    (wikiUrl
      ? `<a class="ship-link" href="${escapeHtml(wikiUrl)}" target="_blank" rel="noopener" aria-label="${escapeHtml(shownName)} on starcitizen.tools"></a>`
      : "");
  tr.appendChild(stagger(shipTd));

  // Manufacturer (mfr-cell class required for logo sizing/light filter — QA H1)
  const mfrTd = document.createElement("td");
  mfrTd.className = `mfr-cell ${fb.manufacturer.state}`;
  mfrTd.innerHTML = entry.logo
    ? `<img src="/${entry.logo}" alt="${escapeHtml(entry.manufacturer)}" />`
    : `<span class="badge">${escapeHtml(entry.manufacturerCode ?? entry.manufacturer.slice(0, 4).toUpperCase())}</span>`;
  tr.appendChild(stagger(mfrTd));

  // Roles — plain white text on the feedback colour, all role tokens shown
  // (user feedback 2026-12-26: include every role, e.g. UTV "Transporter / Passenger")
  const roleTd = document.createElement("td");
  roleTd.className = fb.roles.state;
  const roles = entry.roles ?? [];
  roleTd.innerHTML = roles.length
    ? `<span class="role-plain">${escapeHtml(roles.join(" / "))}</span>`
    : "—";
  tr.appendChild(stagger(roleTd));

  // Numerics
  for (const [col, key] of [["length", "length"], ["cost", "cost"], ["cargo", "cargo"], ["crew", "crew"]]) {
    const fbCol = fb[key];
    tr.appendChild(stagger(cell(fbCol.state, escapeHtml(displayValue(entry, col)), fbCol.dir)));
  }

  // Year
  const yFb = fb.year;
  tr.appendChild(stagger(cell(yFb.state, escapeHtml(String(yFb.value ?? "—")), yFb.dir)));

  return tr;
}

// Newest guess on top (user feedback 2026-12-26). Full rebuild only on reset.
function renderBoard() {
  const body = $("boardBody");
  body.innerHTML = "";
  for (const g of [...state.guesses].reverse()) body.appendChild(guessRow(g, false));
}

// Append a single new row at the top with the left→right tile animation.
function appendGuessRow(g) {
  const body = $("boardBody");
  body.prepend(guessRow(g, true));
}

// ---------- guessing ----------
let pendingGuess = null;

function suggest(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  // Manufacturer names ("Aegis", "RSI", ...) also match when the optional setting is on
  // (user feedback 2026-12-26, items 8+9).
  const matchMfr = state.filter.mfrSearch;
  // All matches are offered (user feedback 2026-12-27: only 8 showed before); the box
  // keeps its fixed size and scrolls, so a long list never enlarges the dropdown.
  return state.pool.filter(
    (e) =>
      // Manufacturer search also understands the manufacturer CODE ("RSI" finds
      // Roberts Space Industries ships — user request 2026-12-27)
      (e.name.toLowerCase().includes(q) ||
        (matchMfr && (e.manufacturer.toLowerCase().includes(q) || String(e.manufacturerCode ?? "").toLowerCase().includes(q)))) &&
      !state.guesses.some((g) => g.entry.id === e.id)
  );
}

function renderSuggestions() {
  const box = $("guessSuggestions");
  const items = suggest($("guessSearch").value);
  box.innerHTML = "";
  setActiveSuggestion(-1);
  if (!items.length) {
    closeSuggestions();
    return;
  }
  items.forEach((e, i) => {
    const div = document.createElement("div");
    div.id = `sg-opt-${i}`;
    div.setAttribute("role", "option");
    div.setAttribute("aria-selected", "false");
    div.textContent = state.filter.mfrSearch ? `${e.name} — ${e.manufacturer}` : e.name;
    div.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      pendingGuess = e;
      $("guessSearch").value = e.name;
      closeSuggestions();
    });
    // Mouse hover highlights the entry, same as keyboard navigation (user feedback 2026-12-26)
    div.addEventListener("mouseenter", () => setActiveSuggestion(i));
    box.appendChild(div);
  });
  box.classList.remove("hidden");
  $("guessSearch").setAttribute("aria-expanded", "true");
}

// Keyboard navigation over suggestions (peer-review fix: was mouse-only).
let activeSuggestion = -1;

// Single place that moves the keyboard/hover highlight (also keeps ARIA in sync).
function setActiveSuggestion(i) {
  activeSuggestion = i;
  const box = $("guessSuggestions");
  [...box.children].forEach((el, j) => {
    const on = j === i;
    el.classList.toggle("active", on);
    el.setAttribute("aria-selected", on ? "true" : "false");
  });
  if (i >= 0) $("guessSearch").setAttribute("aria-activedescendant", `sg-opt-${i}`);
  else $("guessSearch").removeAttribute("aria-activedescendant");
}

// Hide the dropdown and clear its state (Escape, blur, or after a guess/selection).
function closeSuggestions() {
  $("guessSuggestions").classList.add("hidden");
  $("guessSuggestions").innerHTML = "";
  setActiveSuggestion(-1);
  $("guessSearch").setAttribute("aria-expanded", "false");
}

function moveSuggestion(delta) {
  const items = [...$("guessSuggestions").children];
  if (!items.length) return;
  const next = (activeSuggestion + delta + items.length) % items.length;
  setActiveSuggestion(next);
  // Auto-scroll the list when the keyboard selection leaves the visible area
  // (user feedback 2026-12-27)
  items[activeSuggestion].scrollIntoView({ block: "nearest" });
}

function acceptActiveSuggestion() {
  const items = [...$("guessSuggestions").children];
  if (activeSuggestion >= 0 && items[activeSuggestion]) items[activeSuggestion].dispatchEvent(new MouseEvent("mousedown"));
}

$("guessSearch").addEventListener("input", () => { pendingGuess = null; renderSuggestions(); });
$("guessSearch").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    if (activeSuggestion >= 0) { acceptActiveSuggestion(); submitGuess(); }
    else submitGuess();
  } else if (e.key === "ArrowDown") { e.preventDefault(); moveSuggestion(1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); moveSuggestion(-1); }
  // Escape closes the dropdown (UX review 2026-12-27: it used to stay stuck open)
  else if (e.key === "Escape") { e.preventDefault(); closeSuggestions(); }
});
// Clicking/tabbing away closes the list; refocusing with text re-opens it.
// The 150 ms grace lets a suggestion's mousedown (which preventDefaults) win first.
$("guessSearch").addEventListener("blur", () => {
  setTimeout(() => { if (document.activeElement !== $("guessSearch")) closeSuggestions(); }, 150);
});
$("guessSearch").addEventListener("focus", () => {
  if ($("guessSearch").value.trim() && $("guessSuggestions").classList.contains("hidden")) renderSuggestions();
});
$("btnGuess").addEventListener("click", submitGuess);

// ---------- hints (bulb button) ----------
// Clicking the bulb reveals the next hint and shows the popup BELOW the icon; revealed
// hints stay visible (no strike-through); once exhausted the popup adds "No more hints."
// (user feedback 2026-12-27).
$("btnHint").addEventListener("click", () => {
  if (state.hintIdx < state.hints.length) {
    const h = state.hints[state.hintIdx++];
    $("hintText").textContent = t(h.key)(h.arg);
  } else {
    $("hintText").textContent = t("hintDone");
    state.hintDoneShown = true; // side text now shows it; popup follows on next render
  }
  renderHintsPopup();
  hintPopEl?.classList.remove("hidden");
  // Bulb stays lit only while the popup is open (user feedback 2026-12-27)
  $("btnHint").classList.add("lit");
  spSaveSession(); // PROJ-071: revealed-hint progress survives an interruption
});

let hintPopEl = null;
function renderHintsPopup() {
  if (!hintPopEl) {
    hintPopEl = document.createElement("div");
    hintPopEl.id = "hintPop";
    hintPopEl.className = "hint-pop hidden";
    document.body.appendChild(hintPopEl);
  }
  const revealed = state.hints.slice(0, state.hintIdx);
  // "No more hints." stays at the BOTTOM and only appears once the side text beside
  // the icon has shown it too (user feedback 2026-12-27, reverts the WR-008 top placement)
  const done = state.hintDoneShown === true;
  hintPopEl.innerHTML =
    `<button class="hint-close" aria-label="${escapeHtml(t("closeLabel"))}">✕</button>` +
    `<strong>${escapeHtml(t("hintsAllTitle"))}</strong>` +
    revealed.map((h) => `<div>${escapeHtml(t(h.key)(h.arg))}</div>`).join("") +
    (done ? `<div class="hint-done">${escapeHtml(t("hintDone"))}</div>` : "");
  const r = $("btnHint").getBoundingClientRect();
  hintPopEl.style.top = `${r.bottom + 8}px`; // below the icon (user feedback 2026-12-27)
  // Left edge aligned with the bulb icon (user feedback 2026-12-27)
  hintPopEl.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 340))}px`;
}
function hideHintsPopup() {
  hintPopEl?.classList.add("hidden");
  // Bulb turns off when the popup is closed (user feedback 2026-12-27)
  $("btnHint")?.classList.remove("lit");
}
// ✕ inside the popup closes it (outside-click close keeps working via the document handler)
document.addEventListener("click", (e) => {
  if (e.target.closest?.(".hint-close")) hideHintsPopup();
});

function submitGuess() {
  const raw = $("guessSearch").value.trim();
  const name = raw.toLowerCase();
  // Empty input: ask for a name instead of a pool error (user feedback 2026-12-26)
  if (!name) {
    $("guessMsg").textContent = t("enterName");
    $("guessMsg").classList.remove("hidden");
    return;
  }
  const entry =
    pendingGuess ?? state.pool.find((e) => e.name.toLowerCase() === name);
  if (!entry) {
    // Distinguish "does not exist" from "exists but filtered out of the pool"
    const exists = state.dataset.some((e) => e.name.toLowerCase() === name);
    $("guessMsg").textContent = exists ? t("notInPool") : t("notExist");
    $("guessMsg").classList.remove("hidden");
    return;
  }
  if (state.guesses.some((g) => g.entry.id === entry.id)) {
    $("guessMsg").textContent = t("alreadyGuessed");
    $("guessMsg").classList.remove("hidden");
    return;
  }
  $("guessMsg").classList.add("hidden");
  // Clear stale suggestion state (QA M3): a hidden list with children + active index could
  // otherwise inject a phantom guess on a later Enter from an empty input.
  closeSuggestions();

  const fb = compareGuess(entry, state.target);
  state.guesses.push({ entry, fb });
  $("gameGuessCount").textContent = String(state.guesses.length);
  $("guessSearch").value = "";
  pendingGuess = null;
  appendGuessRow({ entry, fb });
  spSaveSession(); // PROJ-071: every guess makes the interrupted game restorable

  if (fb.won) {
    // Lock input so no extra guesses inflate stats/grid (peer-review fix).
    $("guessSearch").disabled = true;
    $("btnGuess").disabled = true;
    // Confetti fires when the LAST tile of the winning row lands (release year —
    // user request 2026-12-29), not when the results page opens.
    const lastTileMs = (COLUMNS.length - 1) * 312;
    setTimeout(() => { try { playCelebration(); } catch { /* celebration must never break the game */ } }, lastTileMs);
    // Let the full tile reveal finish (8 x 312 ms stagger + 300 ms fade), then wait 1 s
    // before switching to the winning page (user feedback 2026-12-26).
    const revealDone = (COLUMNS.length - 1) * 312 + 300;
    setTimeout(showResults, revealDone + 1000);
  }
}

// ---------- results (stardle-style stats + share card) ----------
let lastShareText = "";

function showResults(opts = {}) {
  const n = state.guesses.length;
  const gaveUp = !!opts.gaveUp; // PROJ-073: given-up game — target revealed, no penalty
  spClearSession(); // the game is over: nothing left to restore (PROJ-071)

  // Update persistent stats (+ run history for the statistics modal)
  const stats = loadStats();
  stats.played += 1;
  stats.totalGuesses += n;
  for (const g of state.guesses) if (!stats.unique.includes(g.entry.id)) stats.unique.push(g.entry.id);
  stats.runs = Array.isArray(stats.runs) ? stats.runs : [];
  stats.runs.unshift({
    date: new Date().toISOString(),
    ship: state.target.name,
    guesses: n,
    hints: state.hintIdx,
    unique: new Set(state.guesses.map((g) => g.entry.id)).size, // distinct ships this round
  });
  stats.runs = stats.runs.slice(0, 100);
  saveStats(stats);

  // Header: manufacturer on top, model below, both centred (user feedback 2026-12-26)
  $("resultsMfr").textContent = state.target.manufacturer;
  $("resultsModel").textContent = state.target.name;
  $("resultsSubtitle").textContent = gaveUp ? t("spGaveUpNote") : t("solvedIn")(n);

  // Stat boxes (Unique Guesses box replaced by the Statistics button; the round's own
  // guess count is shown in the Guesses box — user feedback 2026-12-27)
  $("statPlayed").textContent = String(stats.played);
  $("statAvg").textContent = String(Math.round(stats.totalGuesses / stats.played));
  $("statGuesses").textContent = String(n);

  // Share card: headline, coloured grid (visual), link. A given-up game gets its own
  // headline — "solved in N guesses" would be a lie (PROJ-073).
  const headline = gaveUp ? t("shareGaveUp")(state.target.name) : t("shareHeadline")(state.target.name, n);
  $("shareHeadline").textContent = headline;
  const grid = $("shareGrid");
  grid.innerHTML = "";
  const emojiToClass = { "🟩": "sg", "🟧": "so", "🟥": "sr", "⬜": "sn" };
  const shareGrid = buildShareGrid(state.guesses);
  for (const row of shareGrid) {
    const rowEl = document.createElement("div");
    rowEl.className = "share-row";
    for (const emoji of row) {
      const cellEl = document.createElement("span");
      cellEl.className = emojiToClass[emoji] ?? "sr";
      rowEl.appendChild(cellEl);
    }
    grid.appendChild(rowEl);
  }
  $("shareLink").textContent = location.href;

  // Clipboard text (emoji grid version, localized headline)
  lastShareText = buildShareText({ headline, grid: shareGrid, url: location.href });

  show("screen-results");
  // (Confetti moved to the last-tile moment in submitGuess — user request 2026-12-29.)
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

// ---------- statistics modal (Average Score is clickable) ----------
function renderStatsModal() {
  const s = loadStats();
  const runs = s.runs ?? [];
  const best = runs.length ? Math.min(...runs.map((r) => r.guesses)) : 0;
  $("statsSummary").textContent = t("statsSummary")(s.played, Math.round(s.totalGuesses / Math.max(1, s.played)), best);
  const head = $("statsHead");
  head.innerHTML = "";
  for (const key of ["statsColDate", "statsColShip", "statsColGuesses", "statsColHints", "statsUnique"]) {
    const th = document.createElement("th");
    th.textContent = t(key);
    head.appendChild(th);
  }
  // Easter egg: total "Confetti again" clicks (user feedback 2026-12-27)
  $("statsConfetti").textContent = t("statsConfetti")(s.confettiClicks || 0);
  const body = $("statsBody");
  body.innerHTML = "";
  const locale = getLang() === "da" ? "da-DK" : "en-GB";
  for (const r of runs) {
    const tr = document.createElement("tr");
    const date = new Date(r.date);
    const cells = [
      isNaN(date) ? "—" : date.toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" }),
      r.ship,
      String(r.guesses),
      String(r.hints ?? 0),
      String(r.unique ?? r.guesses ?? 0),
    ];
    for (const c of cells) {
      const td = document.createElement("td");
      td.textContent = c;
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
}

// ---------- how-to-play modal (user feedback 2026-12-27) ----------
const HELP_KEY = "fg-help-dismissed";
function helpDismissed() {
  try { return localStorage.getItem(HELP_KEY) === "1"; } catch { return false; }
}
function setHelpDismissed(v) {
  try { v ? localStorage.setItem(HELP_KEY, "1") : localStorage.removeItem(HELP_KEY); } catch { /* ignore */ }
}
function openHelp() {
  $("chkHelpNoAgain").checked = helpDismissed();
  $("helpModal").classList.remove("hidden");
}
function closeHelp() {
  $("helpModal").classList.add("hidden");
}
$("btnHelp").addEventListener("click", openHelp);
$("btnHelpClose").addEventListener("click", closeHelp);
$("chkHelpNoAgain").addEventListener("change", (e) => setHelpDismissed(e.target.checked));

// ---------- cookie / storage disclosure (user request 2026-12-27) ----------
const COOKIE_KEY = "fg-cookie-dismissed";
function showCookieNotice() {
  $("cookieNotice").classList.remove("hidden");
}
function dismissCookieNotice() {
  $("cookieNotice").classList.add("hidden");
  try { localStorage.setItem(COOKIE_KEY, "1"); } catch { /* ignore */ }
}
$("btnCookieOk").addEventListener("click", dismissCookieNotice);
$("btnCookieClose").addEventListener("click", dismissCookieNotice);
// Corner button toggles the notice on demand (user request 2026-12-27)
$("btnCookie").addEventListener("click", () => {
  if ($("cookieNotice").classList.contains("hidden")) showCookieNotice();
  else dismissCookieNotice();
});

// ---------- current-game settings modal (gear button, user feedback 2026-12-27) ----------
function renderSettingsModal() {
  const f = state.filter;
  const rows = [
    ["ships", f.ships],
    ["groundVehicles", f.vehicles],
    ["includeUnreleased", f.includeUnreleased],
    ["mfrSearch", f.mfrSearch],
    ["hintsLabel", f.hints],
    ["specialLabel", f.special],
  ];
  const body = $("settingsBody");
  body.innerHTML = "";
  for (const [key, on] of rows) {
    const tr = document.createElement("tr");
    const tdName = document.createElement("td");
    tdName.textContent = t(key);
    const tdVal = document.createElement("td");
    tdVal.textContent = on ? t("settingsOn") : t("settingsOff");
    tdVal.style.color = on ? "var(--green)" : "var(--muted)";
    tr.append(tdName, tdVal);
    body.appendChild(tr);
  }
}
function openSettings() {
  mpSettingsShowEdit(false);
  renderSettingsModal();
  $("settingsModal").classList.remove("hidden");
}
function closeSettings() {
  mpSettingsShowEdit(false);
  $("settingsModal").classList.add("hidden");
}
$("btnSettings").addEventListener("click", openSettings);
$("btnSettingsClose").addEventListener("click", closeSettings);

// ---------- confetti replay buttons on the results screen (user feedback 2026-12-27) ----------
// Up to 3 concurrent celebrations; old ones are never removed early — each runs out its
// own lifetime, and clicks are ignored while 3 are active (wait for them to fade).
// Total clicks are counted for the statistics easter egg (user feedback 2026-12-27).
for (const id of ["btnConfettiLeft", "btnConfettiRight"]) {
  $(id).addEventListener("click", () => {
    const stats = loadStats();
    stats.confettiClicks = (stats.confettiClicks || 0) + 1;
    saveStats(stats);
    if (confettiActive() < 3) playCelebration();
  });
}

function openStatsModal() {
  renderStatsModal();
  $("statsModal").classList.remove("hidden");
}
$("statStatsBtn").addEventListener("click", openStatsModal);
// Stats button in the guesser state (left of the gear), same behaviour as the
// results-screen Statistics button (user feedback 2026-12-27)
$("btnStatsOpen").addEventListener("click", openStatsModal);
$("btnStatsClose").addEventListener("click", () => $("statsModal").classList.add("hidden"));

// ---------- reset all statistics with confirm dialog (user request 2026-12-27) ----------
// Focus management (UX pass 2026-12-27): Cancel is the safe default, so it receives focus
// when the dialog opens; Tab is trapped between the two buttons; focus returns to the
// trigger when the dialog closes (any path).
function openConfirmReset() {
  $("confirmResetModal").classList.remove("hidden");
  $("btnResetCancel").focus();
}
function closeConfirmReset() {
  $("confirmResetModal").classList.add("hidden");
  $("btnStatsReset").focus();
}
$("btnStatsReset").addEventListener("click", openConfirmReset);
$("btnResetCancel").addEventListener("click", closeConfirmReset);
$("btnResetConfirm").addEventListener("click", () => {
  try { localStorage.removeItem(STATS_KEY); } catch { /* ignore */ }
  closeConfirmReset();
  renderStatsModal();
  // Keep a visible results screen consistent after the wipe
  if (!$("screen-results").classList.contains("hidden")) {
    const s = loadStats();
    $("statPlayed").textContent = String(s.played);
    $("statAvg").textContent = String(s.played ? Math.round(s.totalGuesses / s.played) : 0);
  }
});
$("statsModal").addEventListener("click", (e) => {
  if (e.target === $("statsModal")) $("statsModal").classList.add("hidden");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    // Escape cancels the reset confirmation first, then closes the other modals
    if (!$("confirmResetModal").classList.contains("hidden")) {
      closeConfirmReset();
      return;
    }
    if (!$("mpStopModal").classList.contains("hidden")) {
      closeMpStop();
      return;
    }
    // Multiplayer dialogs (UX pass 2026-12-27): players modal closes like the app's other
    // dismissible dialogs. The round-over window and the final window are NOT
    // dismissible (user request 2026-12-28): they only go away via "Next round"
    // (host) / Leave / Restart — Escape and backdrop clicks do nothing there.
    if (!$("mpPlayersModal").classList.contains("hidden")) {
      closeMpPlayers();
      return;
    }
    // Inactivity list (sprint 2026-12-30 item 10) closes like the other dialogs
    if (!$("mpIdleModal").classList.contains("hidden")) {
      closeMpIdle();
      return;
    }
    // MP dialogs added 2026-12-27: session stats closes like other modals; the invite
    // popup cancels (Escape = "not now", lands on the mode screen behind it)
    if (!$("mpStatsModal").classList.contains("hidden")) {
      closeMpStats();
      return;
    }
    // Give-Up popup (user request 2026-12-28): Escape cancels = keep playing,
    // nothing granted (same rule as its backdrop click).
    if (!$("mpGiveUpModal").classList.contains("hidden")) {
      closeMpGiveUp();
      return;
    }
    // SP give-up popup (PROJ-073): same cancel rule
    if (!$("spGiveUpModal").classList.contains("hidden")) {
      closeSpGiveUp();
      return;
    }
    if (!$("mpNickModal").classList.contains("hidden")) {
      closeMpNickModal();
      return;
    }
    $("statsModal").classList.add("hidden");
    closeHelp();
    // The game-settings window deliberately ignores Escape (user request 2026-12-30):
    // it only closes via its ✕, Cancel or the confirm button.
  }
});
// Tab trap: keep focus cycling between Cancel and the confirm button while the
// dialog is open (UX pass 2026-12-27)
$("confirmResetModal").addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const btns = [$("btnResetCancel"), $("btnResetConfirm")];
  const idx = btns.indexOf(document.activeElement);
  e.preventDefault();
  const next = e.shiftKey ? (idx <= 0 ? btns.length - 1 : idx - 1) : (idx + 1) % btns.length;
  btns[next].focus();
});

// ---------- post dropdown (Facebook / Instagram / X) ----------
$("btnPost").addEventListener("click", (e) => {
  e.stopPropagation();
  $("postMenu").classList.toggle("hidden");
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".post-wrap")) $("postMenu").classList.add("hidden");
  if (!e.target.closest("#hintPop") && !e.target.closest("#btnHint")) hideHintsPopup();
  // How-to-play closes on backdrop/outside click (and via its ✕); no dedicated bottom button.
  // Only clicks inside the panel count as "inside"; game-start buttons are exempt because
  // their click bubbles here after startGame() opened the modal.
  // The game-settings window is NOT in this list (user request 2026-12-30): it only
  // closes via its ✕, Cancel or the confirm button — an outside click must not lose
  // half-entered host settings.
  if (
    !e.target.closest(".modal-panel") &&
    !e.target.closest("#btnHelp") &&
    !e.target.closest("#btnMpHelp") &&
    !e.target.closest("#btnFilterNext") &&
    !e.target.closest("#btnPlayAgain")
  ) {
    closeHelp();
  }
  // Cookie notice closes on outside click as well (user request 2026-12-27)
  if (
    !$("cookieNotice").classList.contains("hidden") &&
    !e.target.closest("#cookieNotice") &&
    !e.target.closest("#btnCookie")
  ) dismissCookieNotice();
  // Reset confirmation cancels on outside click as well — but never on the same click
  // that opened it: the trigger button sits outside the dialog panel, and without this
  // exemption the opening click bubbles here and closes the dialog instantly
  // (UX bug found live 2026-12-27; same pattern as the cookie-notice exemption above)
  if (
    !$("confirmResetModal").classList.contains("hidden") &&
    !e.target.closest("#confirmResetModal .modal-panel") &&
    !e.target.closest("#btnStatsReset")
  ) closeConfirmReset();
  // Stop-game confirmation cancels on outside click as well (same trigger exemption).
  // BOTH triggers must be exempt: the in-game head button AND the final-window
  // "Stop Game" button — without #btnMpStopFinal the opening click bubbles here and
  // closes the dialog instantly (user report 2026-12-29: "Stop does nothing at the
  // end-game window" — the confirm opened and closed within the same click).
  if (
    !$("mpStopModal").classList.contains("hidden") &&
    !e.target.closest("#mpStopModal .modal-panel") &&
    !e.target.closest("#btnMpStop") &&
    !e.target.closest("#btnMpStopFinal")
  ) closeMpStop();
});
for (const btn of document.querySelectorAll("#postMenu button")) {
  btn.addEventListener("click", async () => {
    const net = btn.dataset.net;
    $("postMenu").classList.add("hidden");
    if (net === "x") {
      window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(lastShareText)}`, "_blank", "noopener");
    } else if (net === "facebook") {
      window.open(
        `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(location.href)}&quote=${encodeURIComponent(lastShareText)}`,
        "_blank", "noopener"
      );
    } else if (net === "instagram") {
      // Instagram has no web share URL: copy the result and open the app/site to paste.
      try { await navigator.clipboard.writeText(lastShareText); } catch { /* ignore */ }
      window.open("https://www.instagram.com/", "_blank", "noopener");
    }
  });
}

$("btnPlayAgain").addEventListener("click", () => {
  // Anti-repeat: avoid redrawing the just-solved target (matters in small pools).
  startGame(state.filter, state.target ? { id: state.target.id } : null);
});

$("btnChangeSettings").addEventListener("click", () => show("screen-filter"));

// ---------- SP give up (PROJ-073, user request 2026-12-30) ----------
// Mirrors the multiplayer give-up popup (PROJ-059) minus the penalty: confirming
// reveals the target and opens the results screen right away. Cancel / Escape /
// backdrop click = keep playing. Stats and share work exactly as after a solved game
// (the game counts as played — no penalty is applied anywhere).
function openSpGiveUp() {
  $("spGiveUpModal").classList.remove("hidden");
  $("btnSpGiveUpCancel").focus(); // Cancel is the safe default (same UX rule as reset dialog)
}
function closeSpGiveUp() {
  $("spGiveUpModal").classList.add("hidden");
  $("btnSpGiveUp").focus();
}
$("btnSpGiveUp").addEventListener("click", openSpGiveUp);
$("btnSpGiveUpCancel").addEventListener("click", closeSpGiveUp);
$("btnSpGiveUpConfirm").addEventListener("click", () => {
  closeSpGiveUp();
  spClearSession(); // PROJ-071: a given-up game is never restored
  $("guessSearch").disabled = true;
  $("btnGuess").disabled = true;
  showResults({ gaveUp: true });
});
$("spGiveUpModal").addEventListener("click", (e) => {
  if (e.target === $("spGiveUpModal")) closeSpGiveUp();
});

$("btnSinglePlayer").addEventListener("click", () => {
  updatePoolCount();
  show("screen-filter");
});

// ================= MULTIPLAYER (PROJ-002b/c/e, WR-045) =================
// WebSocket client for the room server (src/mp.ts). Feedback rows reuse the
// single-player board renderer (guessRow/cell) — the server sends the full entry.
const mp = {
  ws: null,
  code: null,
  playerId: null,
  room: null,
  pool: [],
  active: false,
  round: 0,
  lastEndSession: false, // true while the round modal shows the session-end scoreboard
  pendingInvite: null, // room code from an invite deep link, awaiting the nickname popup
  myRounds: [], // session stats: [{round, shipName, guesses, won}] for THIS session only
  lastScoreboard: [], // latest scoreboard snapshot (roundEnd / sessionEnd / room)
  guessed: new Set(), // ships already guessed THIS round (client mirror of the server rule)
  hintsShown: [], // hints revealed this round via the server ({key, arg})
  hintDone: false, // server said "no more hints"
  solved: false, // this client solved the current round (input locked)
  wonAt: 0, // timestamp of the local winning guess (round-end window waits for the animation)
  endToken: 0, // invalidates a pending round-end window when a new round starts
  // Per-player round-over window (user request 2026-12-28): the window opens for a
  // player right after THEIR solve ("personal mode": solvers-so-far + waiting
  // message) and upgrades to the full reveal when roundEnd arrives.
  solvers: null, // latest solversState {round, finished, total, rows[{playerId, shipId, guesses, timeMs}]}
  roundEndFor: 0, // round number of the received roundEnd payload (0 = none)
  roundEndData: null, // latest roundEnd payload
  windowToken: 0, // invalidates a pending round-window open on round start / session end
  gaveUp: false, // this client gave up the current round (penalty; round proceeds)
  extraHintUsed: false, // the give-up popup's "+1 hint" was used THIS round (button grays out)
  // Reconnect state (user request 2026-12-29): the server holds a dropped player's
  // slot for a grace period; the client reconnects with its saved session token
  // (localStorage, ~30 min TTL since PROJ-071).
  pendingResume: null, // resume snapshot waiting for the room broadcast to land
  reconnecting: false, // an auto-rejoin attempt is in flight
  reconnectTries: 0,
  intentionalLeave: false, // set on explicit leave/kick/session-end so close doesn't rejoin
  guessDeadline: 0, // ms timestamp of the next per-guess timeout (host timer option)
  idleState: null, // host-only inactivity feed {kickAfterMs, players:[{playerId, idleMs, exempt}]} (sprint item 10)
};

// Reconnect session token (user request 2026-12-29): {code, playerId, token} plus a
// save timestamp. PROJ-071 (2026-12-30): moved from sessionStorage to localStorage
// with a ~30-minute TTL — an accidental tab close / browser restart inside the window
// keeps the room membership (the server holds the slot for the matching grace period,
// src/mp.ts RECONNECT_GRACE_MS). Still NOT a cookie: browser-local storage only, no
// server-set state, nothing extra to consent-store (user instruction 2026-12-30: the
// cookie banner stays as it is). Expired tokens are purged on read.
const SESSION_TTL_MS = 30 * 60_000;
const MP_SESSION_KEY = "fg-mp-session";
function mpSaveSession(s) {
  try { localStorage.setItem(MP_SESSION_KEY, JSON.stringify({ ...s, ts: Date.now() })); } catch { /* private mode */ }
}
function mpLoadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(MP_SESSION_KEY) ?? "null");
    if (!s || typeof s.code !== "string" || typeof s.token !== "string") return null;
    if (typeof s.ts !== "number" || Date.now() - s.ts > SESSION_TTL_MS) {
      localStorage.removeItem(MP_SESSION_KEY); // expired: the server slot is gone too
      return null;
    }
    return s;
  } catch { return null; }
}
function mpClearSession() { try { localStorage.removeItem(MP_SESSION_KEY); } catch { /* ignore */ } }

function mpSend(obj) {
  if (mp.ws && mp.ws.readyState === WebSocket.OPEN) mp.ws.send(JSON.stringify(obj));
}

function mpJoinError(text) {
  const el = $("mpJoinError");
  el.textContent = text;
  el.classList.remove("hidden");
}

// Top toast (user request 2026-12-28): transient notice like "<name> left the game",
// auto-hidden after a few seconds; a newer toast replaces a pending one.
let mpToastTimer = 0;
function mpShowToast(text) {
  const el = $("mpToast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(mpToastTimer);
  mpToastTimer = setTimeout(() => el.classList.add("hidden"), 4000);
}

// Per-guess countdown (user request 2026-12-29): the SERVER is authoritative — it
// applies the +1 penalty and re-anchors on timeout; this ticker only draws the
// remaining seconds for THIS player between server events.
let mpTimerTick = 0;
function mpStartGuessTimer() {
  clearInterval(mpTimerTick);
  mpTimerTick = setInterval(mpTickGuessTimer, 500);
  mpTickGuessTimer();
}
function mpStopGuessTimer() {
  clearInterval(mpTimerTick);
  mpTimerTick = 0;
  $("mpGuessTimer")?.classList.add("hidden");
}
function mpTickGuessTimer() {
  const el = $("mpGuessTimer");
  const sec = mp.room?.guessTimerSec ?? 0;
  const inRound = mp.room?.phase === "guessing" && !mp.solved && !mp.gaveUp && mp.active;
  if (!sec || !inRound || !mp.guessDeadline) {
    el.classList.add("hidden");
    return;
  }
  const remain = Math.max(0, Math.ceil((mp.guessDeadline - Date.now()) / 1000));
  el.textContent = `⏱ ${Math.floor(remain / 60)}:${String(remain % 60).padStart(2, "0")}`;
  el.classList.toggle("warn", remain <= 10);
  el.classList.remove("hidden");
}

function mpReset() {
  mp.active = false;
  mp.room = null;
  mp.lastEndSession = false;
  // Session stats live only for the duration of one room session (user request
  // 2026-12-27): leaving/resetting clears them, nothing is ever persisted
  mp.myRounds = [];
  mp.lastScoreboard = [];
  mp.guessed = new Set();
  mp.hintsShown = [];
  mp.hintDone = false;
  // A new round cancels the countdown overlay and the waiting-room music
  $("mpCountdown").classList.add("hidden");
  clearInterval(mpCountdownTick);
  mpStopWaitingMusic();
  mp.solved = false;
  mp.wonAt = 0;
  mp.endToken++;
  mp.windowToken++;
  mp.solvers = null;
  mp.roundEndFor = 0;
  mp.roundEndData = null;
  mp.gaveUp = false;
  mp.extraHintUsed = false;
  mp.pendingResume = null;
  mp.reconnecting = false;
  mp.reconnectTries = 0;
  mp.intentionalLeave = false;
  mp.guessDeadline = 0;
  mp.idleState = null;
  $("mpIdleModal")?.classList.add("hidden");
  mpStopGuessTimer();
  mpHideIdleWarning();
  $("mpHintText").textContent = "";
  $("btnMpHint")?.classList.remove("lit");
  hideMpHintPop();
  $("mpStatsModal").classList.add("hidden");
  try { mp.ws?.close(); } catch { /* ignore */ }
  mp.ws = null;
  $("mpRoundModal").classList.add("hidden");
  $("mpFinalModal").classList.add("hidden");
  $("mpGiveUpModal").classList.add("hidden");
  $("mpLeaveModal")?.classList.add("hidden");
  $("mpToast")?.classList.add("hidden");
  clearTimeout(mpToastTimer);
  $("mpGaveUpLegend")?.classList.add("hidden");
  $("mpPlayersModal").classList.add("hidden");
  $("btnMpGameLeave").classList.add("hidden");
  $("btnMpGiveUp").classList.add("hidden");
  $("mpRoundCount").classList.add("hidden");
  // Previous-room state must not leak into the next room (live QA 2026-12-27: the old
  // board rows, round label and finished-counter stayed visible while joining a new room)
  $("mpBoardBody").innerHTML = "";
  $("mpRoundLabel").textContent = "–";
  $("mpProgressLabel").textContent = "0/0";
}

function mpLeaveRoom() {
  mp.intentionalLeave = true; // the server close that follows must NOT auto-rejoin
  mpClearSession();
  mpStopGuessTimer();
  mpSend({ t: "leave" });
  mpReset();
  show("screen-mode");
}

// ---------- reconnect (user request 2026-12-29) ----------
function mpOpenSocket() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  mp.ws = new WebSocket(`${proto}://${location.host}/`);
  mp.ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data); } catch { return; }
    mpHandle(m);
  };
  mp.ws.onclose = () => mpHandleClose();
  return mp.ws;
}
function mpConnect(onOpen) {
  mpReset();
  const ws = mpOpenSocket();
  ws.onopen = () => onOpen?.();
}
function mpHandleClose() {
  // Mid-session drop: try to rejoin automatically — the server holds the slot for
  // the grace period, so refresh / browser-back / signal loss lands back in the game.
  if (mp.active && !mp.intentionalLeave) {
    mpTryReconnect();
    return;
  }
  // Connection dropped before joining (e.g. via the invite popup): report inside the
  // popup so the user can retry instead of staring at a dead button
  if (!$("mpNickModal").classList.contains("hidden")) {
    $("mpNickModalError").textContent = t("mpConnLost");
    $("mpNickModalError").classList.remove("hidden");
  }
}
function mpTryReconnect() {
  const saved = mpLoadSession();
  if (!saved || mp.reconnectTries >= 3) {
    mpReconnectFailed();
    return;
  }
  mp.reconnectTries += 1;
  mp.reconnecting = true;
  mpShowToast(t("mpReconnecting"));
  setTimeout(() => {
    if (!mp.reconnecting) return;
    const ws = mpOpenSocket();
    ws.onopen = () => mpSend({ t: "rejoin", code: saved.code, playerId: saved.playerId, token: saved.token });
  }, 600 * mp.reconnectTries);
}
function mpReconnectFailed() {
  // Boot-time restore (PROJ-072): the overlay owns the failure path — hide it and
  // fall back to an SP restore / the menu instead of the join screen.
  if (restoreActive) {
    finishRestoreFailed();
    return;
  }
  mp.reconnecting = false;
  mpClearSession();
  mpReset();
  mpJoinError(t("mpConnLost"));
  show("screen-mp-join");
}
// ---------- boot session restore (PROJ-071 + PROJ-072, user request 2026-12-30) ----------
// Page load with a saved session (tab close / browser restart / refresh / browser-back):
// the landing page is BLOCKED by the "Restoring session…" overlay while the restore is
// in flight (no premature menu clicks); it clears on success (game resumed) or failure
// (menu reachable). Multiplayer room session first — on failure an interrupted
// single-player game is restored instead (user addendum 2026-12-30).
let restoreActive = false; // the boot overlay is up
let restoreTimer = 0; // safety net: never leave the overlay up forever
function showRestoreOverlay() {
  restoreActive = true;
  $("restoreOverlay").classList.remove("hidden");
}
function hideRestoreOverlay() {
  restoreActive = false;
  clearTimeout(restoreTimer);
  restoreTimer = 0;
  $("restoreOverlay").classList.add("hidden");
}
// Restore failed (server unreachable / slot gone / token stale): drop the MP session,
// fall back to an interrupted SP game if one exists, otherwise the menu is reachable.
function finishRestoreFailed() {
  hideRestoreOverlay();
  mpClearSession();
  mp.reconnecting = false;
  mp.reconnectTries = 0;
  let restored = false;
  try { restored = spRestoreSession(); } catch { restored = false; }
  if (!restored) {
    mpReset();
    show("screen-mode");
  }
}
function mpMaybeAutoRejoin() {
  const saved = mpLoadSession();
  const spSaved = spLoadSession();
  if (!saved && !spSaved) return;
  showRestoreOverlay();
  if (!saved) {
    // SP-only restore is synchronous — no waiting room for it
    try { spRestoreSession(); } catch { /* purge happens inside on corrupt data */ }
    hideRestoreOverlay();
    return;
  }
  mp.reconnecting = true;
  mp.reconnectTries = 1;
  // Safety net: if neither joined/resume nor an error lands within 10 s (dead server,
  // hung socket), treat it as a failure instead of blocking the landing page forever.
  restoreTimer = setTimeout(() => mpReconnectFailed(), 10000);
  const ws = mpOpenSocket();
  ws.onopen = () => {
    mp.active = true;
    mpSend({ t: "rejoin", code: saved.code, playerId: saved.playerId, token: saved.token });
  };
}
// Rebuild the guess board + head counters from the resume snapshot. Shared by the
// guessing AND roundEnd branches: after a refresh the finished guesses must be
// visible behind the round-over window as well (user report 2026-12-30).
function mpRebuildResumeBoard(z) {
  const r = mp.room;
  renderMpHead(); // column headers (user report 2026-12-29: they were gone after a refresh)
  $("mpRoundLabel").textContent = `${z.round}/${r?.rounds ?? z.round}`;
  const body = $("mpBoardBody");
  body.innerHTML = "";
  for (const h of z.history ?? []) {
    // Full dataset entry, NOT the minimal MP pool: the pool only carries
    // id/name/manufacturer, so rows rebuilt from it would lose roles, length,
    // cost, cargo, crew, image and logo (cost even reads "Pledge Not Available").
    // state.dataset is the same source the server built its pool from, so the
    // restored rows render exactly like the live feedback rows (UX fix 2026-12-29).
    const entry = state.dataset.find((e) => e.id === h.shipId) ?? mp.pool.find((e) => e.id === h.shipId);
    // Restored rows appear INSTANTLY — no replay animation (user request
    // 2026-12-29, PROJ-062: "simply be present").
    if (entry) body.prepend(guessRow({ entry, fb: h.cols }, false));
  }
  $("mpGuessCount").textContent = String(z.guesses ?? 0);
  // Finished counter comes from the server's resume snapshot (the client-side
  // estimate showed 0/0 after a refresh — user report 2026-12-29)
  $("mpProgressLabel").textContent = `${z.finished ?? 0}/${z.total ?? mpActiveCount()}`;
}

// Rebuild the game UI from the server's resume snapshot after a rejoin.
function mpApplyResume(z) {
  const r = mp.room;
  mp.reconnecting = false;
  mp.reconnectTries = 0;
  mp.round = z.round || r?.round || 1;
  mp.solved = !!z.solved;
  mp.gaveUp = !!z.gaveUp;
  mp.wonAt = 0;
  mp.solvers = null;
  mp.roundEndFor = 0;
  mp.roundEndData = null;
  mp.guessed = new Set((z.history ?? []).map((h) => h.shipId));
  mp.hintsShown = [];
  mp.hintDone = false;
  // The free opening hint is part of the round state — restore it (sprint item 6)
  if (z.openingHint) {
    mp.hintsShown.push(z.openingHint);
    $("mpHintText").textContent = t(z.openingHint.key)(z.openingHint.arg);
  }
  if (z.phase === "guessing") {
    show("screen-mp-game");
    $("mpPickArea").classList.add("hidden");
    $("mpGuessBar").classList.remove("hidden");
    mpPlaceTools($("mpGuessBar"));
    mpRebuildResumeBoard(z);
    $("btnMpGiveUp").classList.toggle("hidden", z.solved || z.gaveUp);
    $("mpGuessSearch").disabled = z.solved || z.gaveUp;
    $("btnMpGuess").disabled = z.solved || z.gaveUp;
    $("mpPhaseMsg").textContent = z.solved ? t("mpWaitingRound") : z.gaveUp ? t("mpGaveUpMsg") : t("mpGuessHint");
    // Hint state: bulb lit when hints were already used this round
    $("btnMpHint").classList.toggle("lit", (z.hintIdx ?? 0) > 0);
    if ((r?.guessTimerSec ?? 0) > 0 && !z.solved && !z.gaveUp) {
      mp.guessDeadline = Date.now() + r.guessTimerSec * 1000; // approximate; the server is authoritative
      mpStartGuessTimer();
    }
    // Reload while SOLVED but the round is still running (user report 2026-12-30):
    // the personal round-over window must stay up. The server re-sends the solvers
    // snapshot in the resume; mpScheduleRoundWindow opens it immediately (wonAt = 0).
    if (z.solved && z.solvers) {
      mp.solvers = z.solvers;
      mpScheduleRoundWindow();
    }
    mpShowToast(t("mpReconnected"));
  } else if (z.phase === "picking") {
    mpShowPicking();
    if (z.pick) {
      // Already picked this round: stay in the waiting state with the toolbar reachable
      $("mpPickArea").querySelector(".mp-combo").classList.add("hidden");
      $("btnMpPick").classList.add("hidden");
    }
  } else if (z.phase === "roundEnd") {
    show("screen-mp-game");
    $("mpPickArea").classList.add("hidden");
    $("mpGuessBar").classList.remove("hidden");
    mpPlaceTools($("mpGuessBar"));
    // The board behind the window must survive the refresh too (user report
    // 2026-12-30): same rows + counters as before, input locked (round is over).
    mpRebuildResumeBoard(z);
    $("btnMpGiveUp").classList.add("hidden");
    $("mpGuessSearch").disabled = true;
    $("btnMpGuess").disabled = true;
    $("btnMpHint").classList.toggle("lit", (z.hintIdx ?? 0) > 0);
    $("mpPhaseMsg").textContent = t("mpWaitingRound");
    // Reload WHILE the round-over / game-over window is up (user report 2026-12-30):
    // the server cached the roundEnd payload — re-open the window verbatim (no
    // animation wait: it already played) so it stays until the host/player acts.
    if (z.lastRoundEnd) {
      mp.lastScoreboard = z.lastRoundEnd.scoreboard ?? [];
      mp.roundEndFor = z.lastRoundEnd.round;
      mp.roundEndData = z.lastRoundEnd;
      if (z.lastRoundEnd.final) mpShowFinal(z.lastRoundEnd);
      else mpShowEnd(z.lastRoundEnd, false);
    }
  } else {
    renderLobby();
    show("screen-mp-lobby");
  }
}

function mpIsHost() {
  return !!mp.room && mp.room.hostId === mp.playerId;
}

// ---------- waiting room + music (user request 2026-12-29) ----------
let mpMusicMuted = false;
let mpCountdownTick = 0;
let mpCountdownTok = 0; // supersedes a pending "Begin!" hide when a new countdown starts
function mpUpdateMusicBtn() {
  // Sprint 2026-12-30 item 4: the waiting-room music now also plays during the
  // Round-Over window, which carries its OWN mute toggle — keep both labels in sync.
  const label = mpMusicMuted ? t("mpMusicOff") : t("mpMusicOn");
  $("btnMpMusic").textContent = label;
  $("btnMpRoundMusic").textContent = label;
}
function mpToggleMusic() {
  mpMusicMuted = !mpMusicMuted;
  try {
    // Un-muting is a user gesture: also resume a suspended AudioContext — after a
    // page refresh the browser blocks audio until the first interaction, and
    // setMuted alone never resumes it (user report 2026-12-30: music dead after
    // refresh, and the Music toggle alone couldn't bring it back).
    if (!mpMusicMuted) window.FGMusic?.start();
    window.FGMusic?.setMuted(mpMusicMuted);
  } catch { /* music must never break the game */ }
  mpUpdateMusicBtn();
}
// Music belongs to the Round-Over window and the waiting room ONLY (user request
// 2026-12-30): no music while a round runs.
function mpMusicWindowOpen() {
  return !$("mpRoundModal").classList.contains("hidden") ||
    !$("screen-mp-waiting").classList.contains("hidden");
}
// Autoplay-policy retry (user report 2026-12-30): mpStartWaitingMusic runs without
// a user gesture after a refresh, so the AudioContext stays suspended and start()
// is silent. Arm a one-shot listener so the FIRST click/keypress resumes it — but
// ONLY while a music window is actually open: a stale retry must never resurrect
// the music on a click made after the window closed (user report: music blared
// into the next round after a refresh + Next round).
// PERSISTENT hook (not one-shot): while a music window is open, ANY pointer/keys
// interaction resumes a suspended AudioContext. A one-shot listener left the music
// dead until the user found the toggle when that single event was missed or gated
// out (user report 2026-12-30: "have to turn music off and on after a refresh").
// Disarmed when the music stops / the window closes (mpStopWaitingMusic).
let mpMusicRetry = false;
function mpMusicGestureResume() {
  try {
    if (!mpMusicWindowOpen()) return;
    if (window.FGMusic?.isMuted?.()) return;
    if (window.FGMusic?.isSuspended?.()) window.FGMusic.start();
  } catch { /* music must never break the game */ }
}
function mpArmMusicGestureRetry() {
  if (mpMusicRetry) return;
  mpMusicRetry = true;
  document.addEventListener("pointerdown", mpMusicGestureResume, true);
  document.addEventListener("keydown", mpMusicGestureResume, true);
}
function mpDisarmMusicGestureRetry() {
  if (!mpMusicRetry) return;
  mpMusicRetry = false;
  document.removeEventListener("pointerdown", mpMusicGestureResume, true);
  document.removeEventListener("keydown", mpMusicGestureResume, true);
}
function mpStartWaitingMusic() {
  try {
    if (window.FGMusic) {
      window.FGMusic.init();
      window.FGMusic.start();
      window.FGMusic.setMuted(mpMusicMuted);
      if (!mpMusicMuted && window.FGMusic.isSuspended?.()) mpArmMusicGestureRetry();
      else mpDisarmMusicGestureRetry();
    }
  } catch { /* music must never break the game */ }
  mpUpdateMusicBtn();
}
function mpStopWaitingMusic() {
  try { window.FGMusic?.stop(); } catch { /* ignore */ }
  mpDisarmMusicGestureRetry();
}
function mpShowWaitingRoom() {
  $("mpWaitingCode").textContent = mp.room?.code ?? "------";
  mpRenderPlayers($("mpWaitingPlayers"));
  renderMpBriefing("mpWaitingBriefingList"); // late joiners see the rules + settings too (user request 2026-12-29)
  show("screen-mp-waiting");
  mpStartWaitingMusic();
}
// Briefing list: ALL game settings at a glance, in the same label/value format as the
// Game-settings modal (user request 2026-12-29, PROJ-062: "stated as shown in the
// image" — label left, On/Off or value right, no bullets). Renders into the lobby
// card by default and into the waiting room for mid-game joiners.
function renderMpBriefing(listId = "mpBriefingList") {
  const r = mp.room;
  const list = $(listId);
  if (!list) return;
  list.innerHTML = "";
  if (!r) return;
  const o = r.options ?? {};
  // Row helper: label left, value right (same format as the settings modal)
  const row = (label, value, valClass = "bl-val", liClass = "") => {
    const li = document.createElement("li");
    if (liClass) li.className = liClass;
    const a = document.createElement("span");
    a.textContent = label;
    const b = document.createElement("span");
    b.className = valClass;
    b.textContent = value;
    li.append(a, b);
    list.appendChild(li);
    return li;
  };
  // Session shape FIRST (user request 2026-12-30): Game style (bold, green value),
  // then Rounds, then Max seconds per guess — then a small gap before the filters.
  row(t("briefingStyleRow"), t("briefingStyle")(r.style), "bl-val", "mp-brief-style");
  row(t("mpRounds"), String(r.rounds));
  row(t("briefingTimerRow"), (r.guessTimerSec ?? 0) > 0 ? String(r.guessTimerSec) : t("settingsOff"),
    (r.guessTimerSec ?? 0) > 0 ? "bl-val" : "bl-val off");
  const gap = document.createElement("li");
  gap.className = "mp-brief-gap";
  gap.setAttribute("aria-hidden", "true");
  list.appendChild(gap);
  // Filter settings exactly like the settings modal; Off reads RED (user request 2026-12-30)
  const toggles = [
    ["ships", o.ships],
    ["groundVehicles", o.vehicles],
    ["includeUnreleased", o.includeUnreleased],
    ["mfrSearch", o.mfrSearch],
    ["hintsLabel", o.hints],
    ["specialLabel", o.special],
  ];
  for (const [key, on] of toggles) {
    row(t(key), on == null ? "—" : on ? t("settingsOn") : t("settingsOff"), on ? "bl-val on" : "bl-val off");
  }
}
function mpActiveCount() {
  return (mp.room?.players ?? []).filter((p) => p.connected && !p.left).length;
}

// Your own nickname in the header centre (user request 2026-12-29, PROJ-062)
function mpUpdateMyName() {
  const me = (mp.room?.players ?? []).find((p) => p.id === mp.playerId);
  const el = $("mpMyName");
  el.textContent = me?.nickname ?? "";
  el.classList.toggle("hidden", !me);
}

// Session options (mfrSearch/hints/...) arrive with room/roundStart broadcasts and
// drive the client UI exactly like the single-player filter: manufacturer matching in
// the suggestion dropdown, and the 💡 bulb button (user issue 3, 2026-12-28).
function mpApplyOptions(options) {
  if (!options) return;
  const bulb = $("btnMpHint");
  bulb.classList.toggle("hidden", !options.hints || mp.solved);
}

// The stats/gear/? round-button group lives inside the guess bar for SP parity; during
// the style-2 picking phase (no guess bar) it is relocated into the pick row so the
// three buttons stay visible in every MP phase.
function mpPlaceTools(parent) {
  parent.appendChild($("mpTools"));
}

// Host-only head controls (Players / Stop Game / Leave for guests). Called on room
// updates and when a player is promoted to host after the old host left
// (user request 2026-12-28), so controls always match mpIsHost().
function mpSyncHostControls() {
  const host = mpIsHost();
  $("btnMpPlayers").classList.toggle("hidden", !host);
  $("btnMpStop").classList.toggle("hidden", !host);
  // Inactivity list (sprint 2026-12-30 item 10): host-only, in all three places
  $("btnMpIdle").classList.toggle("hidden", !host);
  $("btnMpRoundIdle").classList.toggle("hidden", !host);
  $("btnMpFinalIdle").classList.toggle("hidden", !host);
  // The HOST can leave mid-game too (user request 2026-12-29): leaving promotes the
  // next player, who is notified and can continue, restart or stop.
  $("btnMpGameLeave").classList.remove("hidden");
  // If the round-over modal is open, keep its footer in sync with role AND mode:
  // "Next round" only for the host in FULL mode (round already over); the personal
  // mode and session-end views never show it (user request 2026-12-28).
  if (!$("mpRoundModal").classList.contains("hidden")) {
    const full = !mp.lastEndSession && mp.roundEndFor === mp.round;
    $("btnMpNext").classList.toggle("hidden", mp.lastEndSession || !host || !full);
    if (host && full) $("mpWaitHost").classList.add("hidden");
  }
}

function mpHandle(m) {
  switch (m.t) {
    case "joined":
      mp.playerId = m.playerId;
      mp.code = m.code;
      mp.pool = m.pool ?? [];
      mp.active = true;
      // Nicknames are NEVER remembered (user request 2026-12-27, supersedes DEC-027 rule 4):
      // no localStorage write here, the field is always empty on the next join.
      // The reconnect token DOES live on (localStorage, ~30 min TTL — PROJ-071) until
      // the session ends.
      if (m.token) mpSaveSession({ code: m.code, playerId: m.playerId, token: m.token });
      if (m.reconnected) {
        mp.pendingResume = m.resume ?? null;
        mp.reconnecting = false;
        mp.reconnectTries = 0;
        // PROJ-072: the server accepted the resume — the game takes over now
        if (restoreActive) hideRestoreOverlay();
      }
      closeMpNickModal();
      if (!mp.pendingResume) {
        renderLobby();
        show("screen-mp-lobby");
      }
      return;
    case "room":
      mp.room = m.room;
      if (m.room.poolSize != null) $("mpPoolCount").textContent = String(m.room.poolSize);
      // Edit-before-restart (PROJ-064, 2026-12-29): the server broadcasts roundStart
      // BEFORE the fresh room state, and roundStart carries no "rounds" — so the
      // header's "round/total" was set from the PRE-edit room and froze at the old
      // total (host changes Rounds 2→5, everyone still sees "1/2"). Keep the label
      // in sync with every room update.
      if (m.room.rounds != null && mp.round > 0) $("mpRoundLabel").textContent = `${mp.round}/${m.room.rounds}`;
      // Same ordering issue as the round label (PROJ-064): roundStart carries no
      // guessTimerSec, so a round begun right after a timer EDIT anchored its
      // countdown to the OLD value (0 → no timer drawn in the new round 1). The
      // room broadcast directly after roundStart carries the new value — anchor
      // the timer to it then. The server stays authoritative; this only draws
      // the remaining seconds (same approximation as the resume path).
      if (m.room.phase === "guessing" && mp.active && !mp.solved && !mp.gaveUp &&
        (m.room.guessTimerSec ?? 0) > 0 && !mp.guessDeadline) {
        mp.guessDeadline = Date.now() + m.room.guessTimerSec * 1000;
        mpStartGuessTimer();
      }
      mpApplyOptions(m.room.options);
      mpUpdateMyName();
      // Keep the waiting room live (player list + code) while its owner waits (user
      // request 2026-12-29): joins/leaves show up without a refresh.
      if (!$("screen-mp-waiting").classList.contains("hidden")) {
        $("mpWaitingCode").textContent = m.room.code;
        mpRenderPlayers($("mpWaitingPlayers"));
      }
      mpSyncHostControls();
      if (mp.pendingResume) {
        const z = mp.pendingResume;
        mp.pendingResume = null;
        mpApplyResume(z);
        return;
      }
      // Mid-game joiners land in the waiting room (user request 2026-12-29) — the
      // server flags them until the next round's beginRound clears the flag.
      const meP = m.room.players.find((p) => p.id === mp.playerId);
      if (meP?.waiting && m.room.phase !== "lobby") {
        mpShowWaitingRoom();
        return;
      }
      if (!$("screen-mp-lobby").classList.contains("hidden")) renderLobby();
      if (m.room.phase === "picking") mpShowPicking();
      return;
    case "roundStart":
      mp.round = m.round;
      if (m.pool?.length) mp.pool = m.pool;
      if (m.poolSize != null) $("mpPoolCount").textContent = String(m.poolSize);
      mp.guessed = new Set();
      mp.hintsShown = [];
      mp.hintDone = false;
      // Reset the solve state BEFORE applying the options: the old order left
      // mp.solved === true from the previous round, so the hints bulb stayed hidden
      // from round 2 onwards (user report 2026-12-28).
      mp.solved = false;
      mp.wonAt = 0;
      mp.endToken++;
      mp.windowToken++;
      mp.solvers = null;
      mp.roundEndFor = 0;
      mp.roundEndData = null;
      mp.gaveUp = false;
      mp.extraHintUsed = false; // fresh round = the +1 hint is available again
      mpApplyOptions(m.options);
      mpUpdateMyName();
      // A new round always supersedes the round-end modal (host-driven or bot-driven)
      // and the final window (host restart, user request 2026-12-28).
      $("mpRoundModal").classList.add("hidden");
      $("mpFinalModal").classList.add("hidden");
      $("mpRoundCount").classList.add("hidden");
      // The countdown overlay runs its OWN "Begin!" display to the end (user request
      // 2026-12-29: Begin! must stay as long as the numbers — the old immediate hide
      // here cut it off the moment roundStart arrived). Waiting-room music stops now.
      mpStopWaitingMusic();
      mpHideIdleWarning();
      // Per-guess timer: fresh anchor each round (user request 2026-12-29). roundStart
      // carries guessTimerSec/rounds since the gate fix (UX review 2026-12-29), so a
      // settings edit is honoured immediately instead of waiting for the room broadcast.
      const tSec = m.guessTimerSec ?? mp.room?.guessTimerSec ?? 0;
      mp.guessDeadline = tSec > 0 ? Date.now() + tSec * 1000 : 0;
      if (mp.guessDeadline) mpStartGuessTimer(); else mpStopGuessTimer();
      // Give Up is available to EVERY player while a round runs (user request
      // 2026-12-28); it hides again on solve / give-up / round end.
      $("btnMpGiveUp").classList.remove("hidden");
      $("mpBoardBody").innerHTML = "";
      $("mpRoundLabel").textContent = `${mp.round}/${m.rounds ?? mp.room?.rounds ?? mp.round}`;
      // Style 2: "Your ship came from <giver>" (user request 2026-12-29); hidden in
      // style 1 and when no giver is known (e.g. a picker left before the round).
      const pf = $("mpPickFrom");
      pf.classList.add("hidden");
      pf.textContent = "";
      if (m.assignments && mp.room?.style === 2 && m.givers?.[mp.playerId]) {
        const giver = mp.room?.players.find((p) => p.id === m.givers[mp.playerId]);
        // Degenerate case (UX gate 2026-12-29): duplicate picks can make the
        // derangement point a player at their OWN pick — show nothing then.
        if (giver && giver.id !== mp.playerId) {
          pf.textContent = t("mpPickFrom")(giver.nickname);
          pf.classList.remove("hidden");
        }
      }
      $("mpGuessSearch").value = "";
      $("mpGuessSearch").disabled = false;
      $("btnMpGuess").disabled = false;
      $("mpGuessCount").textContent = "0";
      $("mpHintText").textContent = "";
      $("btnMpHint").classList.remove("lit");
      hideMpHintPop();
      $("mpPhaseMsg").textContent = t("mpGuessHint");
      $("mpPickArea").classList.add("hidden");
      $("mpGuessBar").classList.remove("hidden");
      mpPlaceTools($("mpGuessBar")); // stats/gear/? ride in the guess bar (SP parity)
      $("mpProgressLabel").textContent = `0/${mpActiveCount()}`;
      mpGuessSuggest.close();
      renderMpHead();
      $("btnMpPlayers").classList.toggle("hidden", !mpIsHost());
      // Host-only Stop game button (WR-045 req 7). It used to stay hidden forever — no
      // code ever revealed it, so the host could not stop a session (live QA 2026-12-27).
      $("btnMpStop").classList.toggle("hidden", !mpIsHost());
      // Voluntary leave during the round for EVERYONE including the host (user
      // request 2026-12-29): the host's leave promotes the next player.
      $("btnMpGameLeave").classList.remove("hidden");
      show("screen-mp-game");
      $("mpGuessSearch").focus();
      return;
    case "feedback":
      $("mpBoardBody").prepend(guessRow({ entry: m.entry, fb: m.cols }, true));
      mp.guessed.add(m.shipId);
      $("mpGuessCount").textContent = String(m.guesses ?? 0);
      $("mpGuessSearch").value = "";
      if (m.won) {
        // Solved: confetti + pop sound, timed to the LAST tile of the winning row
        // (release year — user request 2026-12-29), lock the input, and remember WHEN
        // we won so the round-end window can wait for the tile animation to finish.
        setTimeout(() => { try { playCelebration(); } catch { /* celebration must never break the game */ } }, (COLUMNS.length - 1) * 312);
        mp.wonAt = Date.now();
        mp.solved = true;
        // Solved = done for this round: dismiss any idle warning — the Round-Over
        // waiting area is exempt from the idle-kick timer (sprint 2026-12-30 item 4).
        mpHideIdleWarning();
        $("mpGuessSearch").disabled = true;
        $("btnMpGuess").disabled = true;
        $("btnMpGiveUp").classList.add("hidden"); // no giving up after solving
        $("mpPhaseMsg").textContent = t("mpWaitingRound");
        // The round-over window opens for THIS player right after their solve (once
        // the tile animation finishes) — user request 2026-12-28. It shows the
        // solvers-so-far list + a waiting message until roundEnd upgrades it.
        mpScheduleRoundWindow();
      } else {
        // Unlimited guesses (user request 2026-12-28): stay in the round, re-focus
        $("mpPhaseMsg").textContent = t("mpGuessHint");
        $("mpGuessSearch").focus();
        // Per-guess timer re-anchors on every counted guess (server does the same)
        const sec = mp.room?.guessTimerSec ?? 0;
        if (sec > 0) mp.guessDeadline = Date.now() + sec * 1000;
      }
      return;
    case "guessTimeout":
      // Server applied the +1 penalty and reset the timer (user request 2026-12-29)
      if (m.playerId === mp.playerId) {
        $("mpGuessCount").textContent = String(m.roundGuesses ?? 0);
        const sec = mp.room?.guessTimerSec ?? 0;
        mp.guessDeadline = Date.now() + sec * 1000;
        mpShowToast(t("mpGuessTimeoutMsg"));
      }
      return;
    case "openingHint": {
      // Free, intentionally vague opening hint (sprint 2026-12-30 item 6): handed
      // out by the server the moment the round begins, costs nothing, and joins
      // the round's hint list (the bulb continues after it, no repeats).
      if (m.revealed) {
        mp.hintsShown.push(m.revealed);
        $("mpHintText").textContent = t(m.revealed.key)(m.revealed.arg);
      }
      return;
    }
    case "hint":
      // Server-computed hint (weak descriptors, max 3 per round — SP parity)
      if (m.done) {
        mp.hintDone = true;
        $("mpHintText").textContent = t("hintDone");
        renderMpHintsPopup();
        $("btnMpHint").classList.add("lit");
      } else if (m.revealed) {
        mp.hintsShown.push(m.revealed);
        $("mpHintText").textContent = t(m.revealed.key)(m.revealed.arg);
        renderMpHintsPopup();
        $("btnMpHint").classList.add("lit");
        // Hint cost (user request 2026-12-29): the server already charged +1 guess /
        // +15 s — mirror the authoritative round count and tell the player once.
        if (m.guesses != null) $("mpGuessCount").textContent = String(m.guesses);
        if (mp.hintsShown.length === 1) mpShowToast(t("hintCostMsg"));
        // A hint counts as progress: it re-anchors the per-guess timer too.
        const sec = mp.room?.guessTimerSec ?? 0;
        if (sec > 0) mp.guessDeadline = Date.now() + sec * 1000;
      }
      return;
    case "progress":
      $("mpProgressLabel").textContent = `${m.finished}/${m.total}`;
      // Live Finished status in the open round-over window (personal mode)
      mpUpdateRoundFinished(m.finished, m.total);
      return;
    case "solversState":
      // Solvers-so-far snapshot for the per-player round-over window (solved
      // players only — players still guessing never receive other players' rows).
      mp.solvers = m;
      if (mpRoundWindowIsPersonal() ) mpShowPersonalRound();
      return;
    case "roundEnd": {
      mpTrackRound(m);
      mp.lastScoreboard = m.scoreboard ?? [];
      mp.roundEndFor = m.round;
      mp.roundEndData = m;
      // User request 2026-12-28: let the winning tile animation finish before the
      // round-over window appears — the round is only "over" for the player once
      // the window is shown. Animation is ~2.5 s; wait out the remainder.
      mpScheduleRoundWindow();
      return;
    }
    case "sessionEnd": {
      // Deactivate first: the host may close the socket right after, and the
      // close handler must not replace the final scoreboard with an error.
      mp.active = false;
      mp.intentionalLeave = true; // the session is over — no auto-rejoin
      mpClearSession();
      mpStopGuessTimer();
      mpHideIdleWarning();
      mpStopWaitingMusic(); // the session-over window ends the Round-Over music (sprint item 4)
      mp.lastScoreboard = m.scoreboard ?? [];
      mp.windowToken++; // cancel any pending per-player window open
      // Host stopped the game (user request 2026-12-29): everyone returns to the
      // mission-select screen instead of the session-over window.
      if (m.reason === "hostStopped") {
        $("mpFinalModal").classList.add("hidden");
        $("mpRoundModal").classList.add("hidden");
        // Reset FIRST, then toast: mpReset() hides/clears the toast element, so the
        // old order (toast → reset) made "Game stopped by the host." vanish instantly
        // (live QA 2026-12-29: host landed on the mode screen with no toast).
        mpReset();
        mpShowToast(t("mpStoppedByHost"));
        show("screen-mode");
        return;
      }
      // A host leaving at game end kicks everyone (user request 2026-12-28): the
      // session-over window replaces whatever is on screen.
      $("mpFinalModal").classList.add("hidden");
      $("mpRoundModal").classList.add("hidden");
      mpShowEnd(m, true);
      return;
    }
    case "restarted":
      // Host restarted the game from the final window (user request 2026-12-28):
      // scores are wiped server-side; the coming roundStart rebuilds the screen.
      mp.myRounds = [];
      mp.lastScoreboard = [];
      mp.windowToken++;
      mp.solvers = null;
      mp.roundEndFor = 0;
      mp.roundEndData = null;
      $("mpFinalModal").classList.add("hidden");
      $("mpRoundModal").classList.add("hidden");
      return;
    case "promoted":
      // A player was promoted to host after the old host left (user request
      // 2026-12-28). The room broadcast with the new hostId follows this message,
      // so adopt it optimistically first — otherwise mpSyncHostControls would
      // still see the old host and hide the host controls.
      if (m.playerId === mp.playerId && mp.room) {
        mp.room.hostId = mp.playerId;
        $("mpPhaseMsg").textContent = t("mpYouAreHost");
        mpSyncHostControls();
        if (!$("screen-mp-lobby").classList.contains("hidden")) renderLobby();
        mpShowToast(t("mpYouAreHost"));
      } else if (m.leftNickname && mp.room) {
        // Everyone else is told who left and who took over (user request
        // 2026-12-29): they can then decide to restart or stop the game.
        const newName = mp.room.players.find((p) => p.id === m.playerId)?.nickname ?? "?";
        mpShowToast(t("mpHostPromoted")(m.leftNickname, newName));
      }
      return;
    case "playerLeft":
      // "<name> left the game" toast for every REMAINING player (user request
      // 2026-12-28) — fires on voluntary leave and on host kicks alike.
      if (m.nickname) mpShowToast(t("mpPlayerLeft")(m.nickname));
      return;
    case "playerJoined":
      // "<name> joined the game" toast when someone joins MID-GAME (user request
      // 2026-12-29); lobby joins are visible in the player list instead.
      if (m.nickname) mpShowToast(t("mpPlayerJoined")(m.nickname));
      return;
    case "settingsChanged":
      // Host edited the settings before restarting (user request 2026-12-29): tell
      // everyone the values changed and where to look for them.
      mpShowToast(t("mpSettingsChanged"));
      return;
    case "idleWarning":
      // 1-minute idle warning overlay (user request 2026-12-29): countdown + activity
      // pings; any mouse/keyboard movement dismisses it and resets the server clock.
      mpShowIdleWarning(m.secondsLeft ?? 60);
      return;
    case "countdown": {
      // SC-themed 3-2-1-Begin before EVERY round (user request 2026-12-29). The
      // server starts the round's own timers only after the countdown ends, so this
      // overlay is purely cosmetic.
      // The Round-Over music ends with the countdown, NOT with roundStart (user
      // report 2026-12-30): after a refresh the roundStart stop arrived ~3 s late
      // and the music played into the new round. Stopping here (and disarming any
      // autoplay retry) keeps music to the round-over window only.
      mpStopWaitingMusic();
      const el = $("mpCountdown");
      const numEl = $("mpCountdownNum");
      clearInterval(mpCountdownTick);
      const tok = ++mpCountdownTok;
      let n = m.seconds ?? 3;
      numEl.classList.remove("begin");
      numEl.textContent = String(n);
      el.classList.remove("hidden");
      mpCountdownTick = setInterval(() => {
        n -= 1;
        if (n <= 0) {
          clearInterval(mpCountdownTick);
          numEl.textContent = t("countdownBegin");
          numEl.classList.add("begin");
          // "Begin!" stays for the same 1 s each number got (user request 2026-12-29);
          // a newer countdown supersedes a pending hide.
          setTimeout(() => {
            if (tok !== mpCountdownTok) return;
            el.classList.add("hidden");
            numEl.classList.remove("begin");
          }, 1000);
        } else {
          numEl.textContent = String(n);
        }
      }, 1000);
      return;
    }
    case "pickCountdown": {
      // All ships locked in (sprint 2026-12-30 item 8): full-screen overlay —
      // "All players have chosen a vehicle / The game will begin in" for 1.5 s,
      // then 3-2-1-Begin! (1 s each). The server holds the round for the full
      // 5.5 s; the overlay hides itself when "Begin!" finishes.
      const el = $("mpCountdown");
      const numEl = $("mpCountdownNum");
      const l1 = $("mpCountdownL1");
      const l2 = $("mpCountdownL2");
      clearInterval(mpCountdownTick);
      const tok = ++mpCountdownTok;
      l1.textContent = t("mpPickAllChosen");
      l2.textContent = t("mpGameBeginsIn");
      l1.classList.remove("hidden");
      l2.classList.remove("hidden");
      numEl.classList.add("hidden");
      numEl.classList.remove("begin");
      el.classList.remove("hidden");
      setTimeout(() => {
        if (tok !== mpCountdownTok) return;
        l1.classList.add("hidden");
        l2.classList.add("hidden");
        numEl.classList.remove("hidden");
        let n = 3;
        numEl.textContent = String(n);
        mpCountdownTick = setInterval(() => {
          n -= 1;
          if (n <= 0) {
            clearInterval(mpCountdownTick);
            numEl.textContent = t("countdownBegin");
            numEl.classList.add("begin");
            // "Begin!" stays 1 s like the numbers, then hides (a new countdown
            // supersedes a pending hide — same token guard as the round countdown).
            setTimeout(() => {
              if (tok !== mpCountdownTok) return;
              el.classList.add("hidden");
              numEl.classList.remove("begin");
            }, 1000);
          } else {
            numEl.textContent = String(n);
          }
        }, 1000);
      }, 1500);
      return;
    }
    case "ping":
      // The host nudged this player from the inactivity list (2026-12-30)
      if (m.fromNickname) mpShowToast(t("mpPinged")(m.fromNickname));
      return;
    case "pool":
      // Fresh pool for the CURRENT round (style 2 sends it when the pick phase
      // begins): after a restart with changed settings the pick dropdown used to
      // offer the PREVIOUS game's pool and guessing/picking an old entry failed
      // with "Ship not in session pool" (user report 2026-12-30 item 4).
      if (m.pool?.length) mp.pool = m.pool;
      return;
    case "idleState":
      // Host-only inactivity feed (sprint 2026-12-30 item 10): every connected
      // player's idle duration, pushed once per second while the room exists.
      mp.idleState = m;
      if (!$("mpIdleModal").classList.contains("hidden")) renderMpIdleList();
      return;
    case "kicked":
      mpHideIdleWarning();
      // Only the VICTIM receives this now (the server stopped broadcasting it —
      // user report 2026-12-29: a lobby kick used to dump the whole room).
      mp.intentionalLeave = true;
      mpClearSession();
      mpReset();
      mpJoinError(m.reason === "idle" ? t("mpIdleKicked") : t("mpKicked"));
      show("screen-mp-join");
      return;
    case "error": {
      if (m.code === "kicked") return; // victim socket is closed by the server
      // A failed rejoin (room gone / token stale / session ended) falls back to the
      // join screen instead of retrying forever
      if (mp.reconnecting) {
        mpReconnectFailed();
        return;
      }
      // In-game errors (duplicate guess etc.) belong in the guess bar, not the join gate
      if (!$("screen-mp-game").classList.contains("hidden") && m.code !== "kicked") {
        $("mpPhaseMsg").textContent = m.message ?? "Error";
        return;
      }
      // Route join errors to whichever gate is open: the invite popup first, else the
      // join screen (a failed deep-link join must not leave the popup silently stuck)
      if (!$("mpNickModal").classList.contains("hidden")) {
        $("mpNickModalError").textContent = m.message ?? "Error";
        $("mpNickModalError").classList.remove("hidden");
      } else {
        mpJoinError(m.message ?? "Error");
      }
      return;
    }
    default:
      return;
  }
}

function renderMpHead() {
  const tr = $("mpBoardHead");
  tr.innerHTML = "";
  for (const col of COLUMNS) {
    const th = document.createElement("th");
    th.textContent = t(`columns.${col}`);
    tr.appendChild(th);
  }
}

// ---------- MP suggestion dropdowns (PROJ-052, user request 2026-12-27) ----------
// The single-player dropdown machinery (suggest/renderSuggestions/keyboard nav) is
// bound to the SP elements, so the MP pick/guess inputs get an equivalent engine over
// the SAME .suggestions styling: pill input, dark panel, blue scrollbar, hover +
// arrow-key highlight, Enter to accept, Escape to close. One instance per input.
function mpMakeSuggester(inputId, boxId, submitBtnId) {
  const input = $(inputId);
  const box = $(boxId);
  const s = { active: -1, pending: null };

  function matches() {
    const q = input.value.trim().toLowerCase();
    if (!q) return [];
    // Manufacturer search (user issue 3, 2026-12-28): when the session enabled it,
    // manufacturer name AND code match, and rows show "Name — Manufacturer", exactly
    // like the single-player dropdown. Already-guessed ships are filtered out of the
    // guess input (SP parity: duplicates don't count and shouldn't be suggested).
    const mfr = !!mp.room?.options?.mfrSearch;
    const isGuess = input.id === "mpGuessSearch";
    return mp.pool.filter(
      (e) =>
        (e.name.toLowerCase().includes(q) ||
          (mfr && (String(e.manufacturer ?? "").toLowerCase().includes(q) || String(e.manufacturerCode ?? "").toLowerCase().includes(q)))) &&
        !(isGuess && mp.guessed.has(e.id))
    );
  }
  function close() {
    box.classList.add("hidden");
    box.innerHTML = "";
    s.active = -1;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  function setActive(i) {
    s.active = i;
    [...box.children].forEach((el, j) => {
      const on = j === i;
      el.classList.toggle("active", on);
      el.setAttribute("aria-selected", on ? "true" : "false");
    });
    if (i >= 0) input.setAttribute("aria-activedescendant", `${boxId}-opt-${i}`);
    else input.removeAttribute("aria-activedescendant");
  }
  function render() {
    const items = matches();
    box.innerHTML = "";
    setActive(-1);
    if (!items.length) { close(); return; }
    items.forEach((e, i) => {
      const div = document.createElement("div");
      div.id = `${boxId}-opt-${i}`;
      div.setAttribute("role", "option");
      div.setAttribute("aria-selected", "false");
      div.textContent = mp.room?.options?.mfrSearch ? `${e.name} — ${e.manufacturer}` : e.name;
      div.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        s.pending = e;
        input.value = e.name;
        close();
      });
      div.addEventListener("mouseenter", () => setActive(i));
      box.appendChild(div);
    });
    box.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
  }
  function move(delta) {
    const items = [...box.children];
    if (!items.length) return;
    setActive((s.active + delta + items.length) % items.length);
    items[s.active].scrollIntoView({ block: "nearest" });
  }

  input.addEventListener("input", () => { s.pending = null; render(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      // SP parity (user request 2026-12-27): Enter accepts the arrow-highlighted entry
      // (if any) AND submits, exactly like the single-player guess bar
      if (s.active >= 0 && box.children[s.active]) box.children[s.active].dispatchEvent(new MouseEvent("mousedown"));
      $(submitBtnId).click();
    } else if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  input.addEventListener("blur", () => {
    setTimeout(() => { if (document.activeElement !== input) close(); }, 150);
  });
  input.addEventListener("focus", () => {
    if (input.value.trim() && box.classList.contains("hidden")) render();
  });

  return {
    close,
    // The entry the current input refers to: an accepted suggestion, else an exact name match
    resolve() {
      const q = input.value.trim().toLowerCase();
      return s.pending ?? mp.pool.find((e) => e.name.toLowerCase() === q) ?? null;
    },
  };
}
const mpPickSuggest = mpMakeSuggester("mpPickSearch", "mpPickSuggestions", "btnMpPick");
const mpGuessSuggest = mpMakeSuggester("mpGuessSearch", "mpGuessSuggestions", "btnMpGuess");

// ---------- MP hints (bulb, user issue 3: hints enabled in host settings must work) ----------
// Hints are computed SERVER-side (the client never sees the target) and handed out one
// at a time, max 3 per round — the same weak descriptors and cap as single-player.
// The popup mirrors the SP hint popup: below the bulb, revealed hints stay visible,
// "No more hints." appears only after the side text has shown it too.
let mpHintPopEl = null;
function renderMpHintsPopup() {
  if (!mpHintPopEl) {
    mpHintPopEl = document.createElement("div");
    mpHintPopEl.id = "mpHintPop";
    mpHintPopEl.className = "hint-pop hidden";
    document.body.appendChild(mpHintPopEl);
  }
  mpHintPopEl.innerHTML =
    `<button class="hint-close" aria-label="${escapeHtml(t("closeLabel"))}">✕</button>` +
    `<strong>${escapeHtml(t("hintsAllTitle"))}</strong>` +
    mp.hintsShown.map((h) => `<div>${escapeHtml(t(h.key)(h.arg))}</div>`).join("") +
    (mp.hintDone ? `<div class="hint-done">${escapeHtml(t("hintDone"))}</div>` : "");
  const r = $("btnMpHint").getBoundingClientRect();
  mpHintPopEl.style.top = `${r.bottom + 8}px`;
  mpHintPopEl.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 340))}px`;
}
function hideMpHintPop() {
  mpHintPopEl?.classList.add("hidden");
}
$("btnMpHint").addEventListener("click", () => {
  mpSend({ t: "hint" });
  renderMpHintsPopup();
  mpHintPopEl?.classList.remove("hidden");
  $("btnMpHint").classList.add("lit");
});
document.addEventListener("click", (e) => {
  if (e.target.closest?.("#mpHintPop .hint-close")) hideMpHintPop();
  if (mpHintPopEl && !e.target.closest?.("#mpHintPop") && !e.target.closest?.("#btnMpHint")) hideMpHintPop();
});

// ---------- MP gear + ? buttons (SP parity: the round-button trio lives in the bar) ----------
// The gear shows the SESSION's settings (read-only — filters are the host's choice at
// create time); the ? opens the same how-to-play modal as single-player.
function renderMpSettingsModal() {
  const o = mp.room?.options ?? {};
  const rows = [
    ["ships", o.ships],
    ["groundVehicles", o.vehicles],
    ["includeUnreleased", o.includeUnreleased],
    ["mfrSearch", o.mfrSearch],
    ["hintsLabel", o.hints],
    ["specialLabel", o.special],
  ];
  const body = $("settingsBody");
  body.innerHTML = "";
  for (const [key, on] of rows) {
    const tr = document.createElement("tr");
    const tdName = document.createElement("td");
    tdName.textContent = t(key);
    const tdVal = document.createElement("td");
    tdVal.textContent = on == null ? "—" : on ? t("settingsOn") : t("settingsOff");
    tdVal.style.color = on ? "var(--green)" : "var(--muted)";
    tr.append(tdName, tdVal);
    body.appendChild(tr);
  }
}
$("btnMpSettings").addEventListener("click", () => {
  mpSettingsShowEdit(false);
  renderMpSettingsModal();
  $("settingsModal").classList.remove("hidden");
});
$("btnMpHelp").addEventListener("click", openHelp);

// ---------- settings edit mode (host, from the Game-over window; user request 2026-12-29) ----------
// The gear modal doubles as the editor when the host opens "Edit game settings" on the
// final window: same controls as the create screen + a one-click "Confirm and Restart
// game" so the host never has to go back out. Everyone else only ever sees the table.
function mpSettingsShowEdit(on) {
  $("settingsTable").classList.toggle("hidden", on);
  $("settingsEditForm").classList.toggle("hidden", !on);
}
function openMpSettingsEdit() {
  const r = mp.room;
  if (!r) return;
  const o = r.options ?? {};
  $("seStyle1").checked = (r.style ?? 1) === 1;
  $("seStyle2").checked = r.style === 2;
  $("seShips").checked = !!o.ships;
  $("seVehicles").checked = !!o.vehicles;
  $("seMfr").checked = !!o.mfrSearch;
  $("seHints").checked = !!o.hints;
  $("seUnreleased").checked = !!o.includeUnreleased;
  $("seSpecial").checked = !!o.special;
  $("seRounds").value = String(r.rounds ?? 3);
  $("seTimer").value = String(r.guessTimerSec ?? 0);
  mpSettingsShowEdit(true);
  $("settingsModal").classList.remove("hidden");
  $("btnSettingsCancel").focus();
}
$("btnMpEditSettings").addEventListener("click", openMpSettingsEdit);
$("btnSettingsCancel").addEventListener("click", () => {
  mpSettingsShowEdit(false);
  $("settingsModal").classList.add("hidden");
});
$("btnSettingsConfirmRestart").addEventListener("click", () => {
  mpSend({
    t: "restart",
    settings: {
      ships: $("seShips").checked,
      vehicles: $("seVehicles").checked,
      includeUnreleased: $("seUnreleased").checked,
      mfrSearch: $("seMfr").checked,
      hints: $("seHints").checked,
      special: $("seSpecial").checked,
      rounds: Math.min(20, Math.max(1, Number($("seRounds").value) || 1)),
      style: $("seStyle2").checked ? 2 : 1,
      guessTimerSec: Math.min(600, Math.max(0, Math.round(Number($("seTimer").value) || 0))),
    },
  });
  mpSettingsShowEdit(false);
  $("settingsModal").classList.add("hidden");
});

function mpShowPicking() {
  // A new round's pick phase supersedes the round-end modal. Without this, a host (or bot)
  // that advances rounds quickly leaves the pick UI — and the guest — trapped behind a
  // modal with no close affordance (live QA deadlock, 2026-12-27).
  $("mpRoundModal").classList.add("hidden");
  $("btnMpPlayers").classList.toggle("hidden", !mpIsHost());
  // Leave visible for everyone incl. the host (user request 2026-12-29)
  $("btnMpGameLeave").classList.remove("hidden");
  $("mpPhaseMsg").textContent = t("mpPickHint");
  $("mpPickArea").classList.remove("hidden");
  $("mpGuessBar").classList.add("hidden");
  // A previous round may have hidden the picker row after a pick (toolbar fix)
  $("mpPickArea").querySelector(".mp-combo").classList.remove("hidden");
  $("btnMpPick").classList.remove("hidden");
  $("mpPickFrom").classList.add("hidden");
  // FRESH round (user request 2026-12-29, PROJ-062): the style-2 pick phase must NOT
  // show the previous round's guesses — clear the board and counters immediately,
  // no page refresh needed (the old rows lingered until the guessing roundStart).
  mp.guessed = new Set();
  mp.hintsShown = [];
  mp.hintDone = false;
  mp.solved = false;
  mp.wonAt = 0;
  $("mpBoardBody").innerHTML = "";
  $("mpGuessCount").textContent = "0";
  $("mpHintText").textContent = "";
  $("btnMpGiveUp").classList.add("hidden");
  mpPlaceTools($("mpPickArea")); // keep stats/gear/? reachable during picking
  if (mp.room?.poolSize != null) $("mpPoolCount").textContent = String(mp.room.poolSize);
  $("mpPickSearch").value = "";
  // Round header must reflect the NEW room/round, not the previous session's leftovers
  $("mpRoundLabel").textContent = `${Math.max(1, mp.room?.round ?? 1)}/${mp.room?.rounds ?? "?"}`;
  $("mpProgressLabel").textContent = `0/${mpActiveCount()}`;
  mpPickSuggest.close();
  renderMpHead();
  show("screen-mp-game");
}

// Shared player list (lobby + in-game modal); kick buttons for the host only.
// hideLeft: the LOBBY (room-start area) drops leavers entirely (user request
// 2026-12-30, re-reported after a stale-server session): a player who left
// pre-game simply disappears from the list — no "(left)" row, even if the
// connected server build still flags them as left.
function mpRenderPlayers(listEl, hideLeft = false) {
  const r = mp.room;
  if (!r) return;
  listEl.innerHTML = "";
  for (const p of r.players) {
    if (hideLeft && p.left) continue;
    const li = document.createElement("li");
    li.className = p.left ? "mp-player left" : "mp-player";
    const name = document.createElement("span");
    // "(left)" suffix like the scoreboards (user request 2026-12-28) — the † legend
    // is gone, so a bare † here would be unexplained
    name.textContent = `${p.nickname}${p.host ? " ★" : ""}${p.left ? t("mpLeftSuffix") : ""}`;
    li.appendChild(name);
    if (mpIsHost() && p.id !== mp.playerId && !p.left) {
      const kick = document.createElement("button");
      kick.className = "ghost-btn";
      kick.textContent = t("mpKick");
      kick.addEventListener("click", () => {
        mpSend({ t: "kick", playerId: p.id });
        mpRenderPlayers($("mpPlayersList"));
      });
      li.appendChild(kick);
    }
    listEl.appendChild(li);
  }
}

function renderLobby() {
  const r = mp.room;
  if (!r) return;
  $("mpRoomCode").textContent = r.code;
  const link = `${location.origin}/?mp=${r.code}`;
  // Clickable anchor (was plain text — users could only copy it)
  const linkEl = $("mpJoinLink");
  linkEl.href = link;
  linkEl.textContent = link;
  try {
    const qr = qrcode(0, "M");
    qr.addData(link);
    qr.make();
    $("mpQr").innerHTML = qr.createSvgTag(4, 2, "QR join link");
  } catch {
    $("mpQr").innerHTML = "";
  }
  mpRenderPlayers($("mpPlayerList"), true); // lobby: leavers vanish, never "(left)" (2026-12-30)
  // The in-game player modal stays live while open (host can kick at any time)
  if (!$("mpPlayersModal").classList.contains("hidden")) mpRenderPlayers($("mpPlayersList"));
  const host = mpIsHost();
  // Briefing readiness gate (user request 2026-12-29): the host may only start once
  // EVERY connected player has pressed "Understood" in the briefing card.
  const inRoom = (r.players ?? []).filter((p) => !p.left && p.connected);
  const readyN = inRoom.filter((p) => p.ready).length;
  const allReady = inRoom.length > 0 && readyN === inRoom.length;
  $("mpReadyCount").textContent = t("mpReadyCount")(readyN, inRoom.length);
  const me = inRoom.find((p) => p.id === mp.playerId);
  $("btnMpReady").classList.toggle("hidden", !!me?.ready);
  $("mpReadyDone").classList.toggle("hidden", !me?.ready);
  renderMpBriefing();
  $("btnMpStart").classList.toggle("hidden", !host);
  $("btnMpStart").disabled = !host || inRoom.length < 2 || !allReady;
  $("mpLobbyHint").textContent = host
    ? (inRoom.length < 2 ? t("mpWaitingPlayers") : !allReady ? t("mpWaitingReady")(readyN, inRoom.length) : "")
    : t("mpWaitingHost");
}

// Solve time as m:ss (scoreboard tie-break transparency, user request 2026-12-28)
function mpFmtTime(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// "g+h" notation (sprint 2026-12-30 item 5): guesses and hints shown together when
// hints were used — 5+2 = 5 guesses and 2 hints. Plain number when hints = 0.
function mpFmtGH(guesses, hints) {
  if (guesses == null) return "—";
  return hints ? `${guesses}+${hints}` : String(guesses);
}
// Footnote below the tables explaining the notation; only shown when SOME row in
// the window actually uses the "+h" form.
function mpRenderScoreNote(el, rows) {
  if (!el) return;
  const any = (rows ?? []).some((p) => (p.hints ?? 0) > 0);
  el.classList.toggle("hidden", !any);
  if (any) el.textContent = t("mpScoreNote");
}

// Scoreboard with a Place column left of PLAYER (user request 2026-12-28).
// `medals` swaps the top three places for 🏆 🥈 🥉 — used by the FINAL window only.
const MP_MEDALS = ["🏆", "🥈", "🥉"];
function mpRenderScoreboard(headEl, bodyEl, board, medals = false) {
  headEl.innerHTML = "";
  bodyEl.innerHTML = "";
  for (const label of ["mpPlace", "mpColsPlayer", "mpColsGuesses", "mpColsTime", "mpColsWins", ""]) {
    const th = document.createElement("th");
    // The trailing "" spacer column must not go through t() (tidiness, UX pass 2026-12-28)
    th.textContent = label ? t(label) : "";
    headEl.appendChild(th);
  }
  (board ?? []).forEach((p, i) => {
    const tr = document.createElement("tr");
    // Your own row highlighted in the accent colour (user request 2026-12-29)
    if (p.playerId === mp.playerId) tr.className = "mp-me-row";
    const place = medals && i < 3 ? MP_MEDALS[i] : String(i + 1);
    // Guesses render as "g+h" when hints were used (sprint 2026-12-30 item 5)
    for (const c of [place, `${p.nickname}${p.left ? t("mpLeftSuffix") : ""}`, mpFmtGH(p.guesses, p.hints), p.timeMs != null ? mpFmtTime(p.timeMs) : "—", p.wins, ""]) {
      const td = document.createElement("td");
      td.textContent = String(c ?? "");
      tr.appendChild(td);
    }
    bodyEl.appendChild(tr);
  });
}

// ---------- per-player round-over window (user request 2026-12-28) ----------
// The window opens for a player right after THEIR solve (once the tile animation
// finishes): "personal mode" shows the solvers-so-far list + a waiting message.
// When roundEnd arrives it upgrades to the full reveal. It is NOT dismissible —
// it only goes away when the host clicks "Next round" (or Leave, which exits).
function mpRoundWindowIsPersonal() {
  return !$("mpRoundModal").classList.contains("hidden") && !mp.lastEndSession && mp.roundEndFor !== mp.round;
}
// Waiting status message (user request 2026-12-29): "Round r/R: " prefix normal, the
// quoted message bright green so the status is easy to spot.
function mpRenderWait(round, total, msgKey) {
  const waitEl = $("mpWaitHost");
  waitEl.textContent = "";
  const pre = document.createElement("span");
  pre.textContent = `${t("mpRoundOf")(round, total)}: `;
  const msg = document.createElement("span");
  msg.className = "mp-wait-msg";
  msg.textContent = t(msgKey);
  waitEl.append(pre, msg);
  waitEl.classList.remove("hidden");
  // Remember the render arguments so applyLang() can re-render the message in the
  // new language while the round-over window is open (UX fix 2026-12-29).
  waitEl.dataset.round = String(round);
  waitEl.dataset.total = String(total);
  waitEl.dataset.msgKey = msgKey;
}
function mpUpdateRoundFinished(finished, total) {
  const fin = $("mpRoundFinished");
  if (fin.classList.contains("hidden")) return;
  fin.textContent = `${t("mpProgress")}: ${finished}/${total}`;
}
// ---------- idle warning overlay (user request 2026-12-29) ----------
// The server warns 1 minute before an idle removal; any activity (mouse/keyboard)
// sends {t:"activity"} which resets the server clock and dismisses the overlay.
let mpIdleCountdown = 0;
let mpIdleLastPing = 0;
function mpFmtClock(s) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function mpHideIdleWarning() {
  clearInterval(mpIdleCountdown);
  mpIdleCountdown = 0;
  $("mpIdleWarning").classList.add("hidden");
}
function mpShowIdleWarning(secondsLeft) {
  const el = $("mpIdleWarning");
  const countEl = $("mpIdleCount");
  let left = secondsLeft;
  el.classList.remove("hidden");
  countEl.textContent = mpFmtClock(left);
  clearInterval(mpIdleCountdown);
  mpIdleCountdown = setInterval(() => {
    left -= 1;
    countEl.textContent = mpFmtClock(Math.max(0, left));
    if (left <= 0) mpHideIdleWarning();
  }, 1000);
  // NOTE (user report 2026-12-30 item 5): this overlay used to send a synthetic
  // {t:"activity"} ping every 1.5 s while it was up — every ping reset the SERVER's
  // idle clock, so the removal never fired and the window just vanished at 0:00.
  // Only REAL user activity (mousemove/mousedown/keydown below) may reset the clock.
}
function mpIdleActivity() {
  if ($("mpIdleWarning").classList.contains("hidden")) return;
  const now = Date.now();
  if (now - mpIdleLastPing > 700) {
    mpIdleLastPing = now;
    mpSend({ t: "activity" });
  }
  mpHideIdleWarning();
}
for (const ev of ["mousemove", "mousedown", "keydown"]) document.addEventListener(ev, mpIdleActivity);

// ---------- inactivity list (sprint 2026-12-30 item 10, reworked per user
// report 2026-12-30) ----------
// Host-only modal listing EVERY player in the game: name, current inactivity
// duration, a Ping button (nudges the player with a toast) and a Kick button
// that unlocks after 5 minutes of inactivity. Reachable from the button left of
// the Stats button and from the Round-Over and Game-Over windows.
function mpFmtIdle(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
function renderMpIdleList() {
  const list = $("mpIdleList");
  if (!list) return;
  list.innerHTML = "";
  // Prefer the host-only live feed; fall back to the room roster so the window
  // NEVER shows "No players connected" while players are in the game (the feed
  // arrives once per second — the fallback covers the first open after a join).
  let rows = (mp.idleState?.players ?? []).map((p) => ({ playerId: p.playerId, idleMs: p.idleMs }));
  if (!rows.length) {
    rows = (mp.room?.players ?? [])
      .filter((p) => !p.left && p.connected)
      .map((p) => ({ playerId: p.id, idleMs: null }));
  }
  if (!rows.length) {
    const li = document.createElement("li");
    li.className = "mp-player";
    li.textContent = t("mpIdleEmpty");
    list.appendChild(li);
    return;
  }
  const kickAfter = mp.idleState?.kickAfterMs ?? 300_000;
  for (const p of rows) {
    const nick = mp.room?.players.find((q) => q.id === p.playerId)?.nickname ?? "?";
    const li = document.createElement("li");
    li.className = "mp-player mp-idle-row";
    const name = document.createElement("span");
    name.className = "mp-idle-name";
    name.textContent = nick;
    const idle = document.createElement("span");
    idle.className = "mp-idle-time";
    idle.textContent = p.idleMs == null ? "—" : mpFmtIdle(p.idleMs);
    li.append(name, idle);
    if (p.playerId !== mp.playerId) {
      // Ping: nudges the player with a toast (host-only server message)
      const ping = document.createElement("button");
      ping.className = "ghost-btn";
      ping.textContent = t("mpPing");
      ping.title = t("mpPing");
      ping.addEventListener("click", () => mpSend({ t: "ping", playerId: p.playerId }));
      li.appendChild(ping);
      // Kick: greyed out until the player has been idle for 5 minutes
      const kick = document.createElement("button");
      kick.className = "ghost-btn";
      kick.textContent = t("mpKick");
      const unlocked = p.idleMs != null && p.idleMs >= kickAfter;
      kick.disabled = !unlocked;
      if (!unlocked) kick.title = t("mpIdleKickHint");
      kick.addEventListener("click", () => mpSend({ t: "kick", playerId: p.playerId }));
      li.appendChild(kick);
    }
    list.appendChild(li);
  }
}
function openMpIdle() {
  renderMpIdleList();
  $("mpIdleModal").classList.remove("hidden");
  $("btnMpIdleClose").focus();
}
function closeMpIdle() {
  $("mpIdleModal").classList.add("hidden");
}
$("btnMpIdle").addEventListener("click", openMpIdle);
$("btnMpRoundIdle").addEventListener("click", openMpIdle);
$("btnMpFinalIdle").addEventListener("click", openMpIdle);
$("btnMpIdleClose").addEventListener("click", closeMpIdle);
$("mpIdleModal").addEventListener("click", (e) => {
  if (e.target === $("mpIdleModal")) closeMpIdle();
});

function mpScheduleRoundWindow() {
  const token = ++mp.windowToken;
  const REVEAL_MS = (COLUMNS.length - 1) * 312 + 300 + 400; // tiles + fade + margin
  // FINAL window waits for ALL players' last green-tile animations (user request
  // 2026-12-29): the server carries solvedAt per solved row; fall back to the local
  // solve time when a server build doesn't send it.
  let wait;
  if (mp.roundEndData?.final) {
    const solves = (mp.roundEndData.rows ?? []).map((r) => r.solvedAt).filter((x) => x != null);
    const anchor = solves.length ? Math.max(...solves) : (mp.wonAt || 0);
    wait = Math.max(0, anchor + REVEAL_MS - Date.now());
  } else {
    wait = mp.wonAt ? Math.max(0, REVEAL_MS - (Date.now() - mp.wonAt)) : 0;
  }
  setTimeout(() => {
    if (token !== mp.windowToken) return; // a new round / restart / session end while we waited
    if (mp.roundEndFor === mp.round && mp.roundEndData) {
      if (mp.roundEndData.final) mpShowFinal(mp.roundEndData);
      else mpShowEnd(mp.roundEndData, false);
    } else if (mp.solvers || mp.solved) {
      mpShowPersonalRound();
    }
  }, wait);
}

function mpShowPersonalRound() {
  const r = mp.room;
  mp.lastEndSession = false;
  const nameOf = (id) => r?.players.find((p) => p.id === id)?.nickname ?? "?";
  $("mpRoundTitle").textContent = t("mpRoundOver");
  // Finished status lives on the title line; un-hide it BEFORE updating (the update
  // helper skips hidden spans — live QA caught it staying invisible, 2026-12-28).
  $("mpRoundFinished").classList.remove("hidden");
  mpUpdateRoundFinished(mp.solvers?.finished ?? 0, mp.solvers?.total ?? 0);
  // Round counter (user request 2026-12-28): NOT shown in personal mode — the waiting
  // message on the left already carries "Round r/R" (same for the full reveal).
  $("mpRoundCount").classList.add("hidden");
  const endHead = $("mpEndHead");
  const endBody = $("mpEndBody");
  endHead.innerHTML = "";
  endBody.innerHTML = "";
  $("mpEndWrap").classList.remove("hidden");
  // Updated stats (scoreboard) wait for the round to end — players still playing
  // must not see them before their own solve (anti-cheat, user request 2026-12-28);
  // in personal mode the viewer HAS solved, but the list stays focused anyway.
  $("mpScoreSection").classList.add("hidden");
  $("mpGaveUpLegend").classList.add("hidden");
  for (const label of ["mpColsPlayer", "mpColsShip", "mpColsGuesses", "mpColsTime", ""]) {
    const th = document.createElement("th");
    th.textContent = label ? t(label) : "";
    endHead.appendChild(th);
  }
  // Solvers so far ONLY — never players still guessing (server sends exactly these)
  for (const row of mp.solvers?.rows ?? []) {
    const entry = mp.pool.find((p) => p.id === row.shipId);
    const tr = document.createElement("tr");
    if (row.playerId === mp.playerId) tr.className = "mp-me-row"; // own row highlighted (2026-12-29)
    // "g+h" notation when hints were used (sprint 2026-12-30 item 5)
    for (const c of [nameOf(row.playerId), entry ? displayName(entry) : row.shipId ?? "—", mpFmtGH(row.guesses, row.hints), row.timeMs != null ? mpFmtTime(row.timeMs) : "—", ""]) {
      const td = document.createElement("td");
      td.textContent = String(c);
      tr.appendChild(td);
    }
    endBody.appendChild(tr);
  }
  mpRenderScoreNote($("mpScoreNote"), mp.solvers?.rows);
  // Waiting message, left corner (user request 2026-12-28/29): host vs player variant
  mpRenderWait(mp.round, mp.room?.rounds ?? "?", "mpWaitAllFinish");
  // Waiting-room music plays during the Round-Over window (sprint 2026-12-30 item 4),
  // with the mute toggle in the footer.
  mpStartWaitingMusic();
  // The host cannot advance until everyone finished (server refuses nextRound mid-round)
  $("btnMpNext").classList.add("hidden");
  $("btnMpEndLeave").classList.remove("hidden");
  const wasHidden = $("mpRoundModal").classList.contains("hidden");
  $("mpRoundModal").classList.remove("hidden");
  // Focus enters the dialog ITSELF (tabindex=-1), not the Leave button (UX review
  // 2026-12-28): this window opens on its own right after the solve — pre-focusing the
  // destructive exit would let an accidental Enter/Space end the session. Tab reaches
  // the footer buttons (trap below). Only on first open: solversState re-renders this
  // window while it is already up and must not yank focus away from wherever the user
  // is (e.g. mid-Tab through the list).
  if (wasHidden) $("mpRoundModal").querySelector(".modal-panel").focus();
}

function mpShowEnd(m, session) {
  const r = mp.room;
  mp.lastEndSession = session;
  const nameOf = (id) => r?.players.find((p) => p.id === id)?.nickname ?? "?";
  $("mpRoundTitle").textContent = t(session ? "mpSessionOver" : "mpRoundOver");
  // Finished status on the same line as the title (user request 2026-12-28)
  const fin = $("mpRoundFinished");
  if (session) fin.classList.add("hidden");
  else {
    fin.textContent = `${t("mpProgress")}: ${m.finished ?? "?"}/${m.total ?? "?"}`;
    fin.classList.remove("hidden");
  }
  // Round status bottom-LEFT (user request 2026-12-28): the HOST sees "Round r/R" on
  // the footer row next to Next round / Leave. Players never see it — their waiting
  // message already carries the round. Hidden at session end.
  const roundCount = $("mpRoundCount");
  if (session || !mpIsHost()) roundCount.classList.add("hidden");
  else {
    roundCount.textContent = t("mpRoundOf")(m.round, mp.room?.rounds ?? "?");
    roundCount.classList.remove("hidden");
  }
  const endHead = $("mpEndHead");
  const endBody = $("mpEndBody");
  endHead.innerHTML = "";
  endBody.innerHTML = "";
  $("mpEndWrap").classList.toggle("hidden", session);
  $("mpScoreSection").classList.remove("hidden");
  // († leaver legend removed 2026-12-28: leavers read "Name (left)" on the scoreboard)
  if (!session) {
    for (const label of ["mpColsPlayer", "mpColsShip", "mpColsGuesses", "mpColsTime", ""]) {
      const th = document.createElement("th");
      th.textContent = label ? t(label) : "";
      endHead.appendChild(th);
    }
    for (const row of m.rows ?? []) {
      const entry = mp.pool.find((p) => p.id === row.shipId);
      const tr = document.createElement("tr");
      if (row.playerId === mp.playerId) tr.className = "mp-me-row"; // own row highlighted (2026-12-29)
      // ‡ on the name (UX pass 2026-12-28): explains the give-up penalty numbers
      // on the scoreboard below (the row carries no guesses/time of its own)
      const name = nameOf(row.playerId) + (row.gaveUp ? " 🏳️" : "");
      // "g+h" notation when hints were used (sprint 2026-12-30 item 5)
      for (const c of [name, entry ? displayName(entry) : row.shipId ?? "—", mpFmtGH(row.guesses, row.hints), row.timeMs != null ? mpFmtTime(row.timeMs) : "—", row.won ? "★" : ""]) {
        const td = document.createElement("td");
        td.textContent = String(c);
        tr.appendChild(td);
      }
      endBody.appendChild(tr);
    }
    mpRenderScoreNote($("mpScoreNote"), [...(m.rows ?? []), ...(m.scoreboard ?? [])]);
  } else {
    $("mpScoreNote")?.classList.add("hidden");
  }
  // ‡ legend only when the round table actually contains gave-up players
  $("mpGaveUpLegend").classList.toggle("hidden", session || !(m.rows ?? []).some((r) => r.gaveUp));
  // Scoreboard arrives pre-sorted by the server: fewest total guesses first, then
  // fastest total time (DEC-032) — rendered in that order, with the Place column.
  mpRenderScoreboard($("mpScoreHead"), $("mpScoreBody"), m.scoreboard, false);
  // Waiting-room music during the Round-Over window (sprint 2026-12-30 item 4);
  // the session-over window silences it again.
  if (session) mpStopWaitingMusic();
  else mpStartWaitingMusic();
  $("btnMpNext").classList.toggle("hidden", session || !mpIsHost());
  // Waiting-for-host message (user request 2026-12-28): players see it in the left
  // corner of the round-over window instead of the host's "Next round" button.
  const waitEl = $("mpWaitHost");
  if (!session && !mpIsHost()) mpRenderWait(m.round, mp.room?.rounds ?? "?", "mpWaitHostNextMsg");
  else waitEl.classList.add("hidden");
  $("mpRoundModal").classList.remove("hidden");
  // Focus enters the dialog: the host's primary action ("Next round") gets focus so
  // keyboard/screen-reader users land on the meaningful choice. Everyone else (players,
  // session-over) gets the dialog itself instead of the destructive Leave button — same
  // reasoning as mpShowPersonalRound (UX review 2026-12-28).
  if (!$("btnMpNext").classList.contains("hidden")) $("btnMpNext").focus();
  else $("mpRoundModal").querySelector(".modal-panel").focus();
}

// ---------- FINAL round-end window (user request 2026-12-28) ----------
// Custom "Game over" window: confetti shower, the game winner (top of the sorted
// scoreboard) plus the last round's winner, the full scoreboard, and a host-only
// "Restart game" button. Shown instead of the regular round-over modal on the
// final round (server sends roundEnd with final=true).
function mpShowFinal(m) {
  // The final window REPLACES the round-over window: close it first, or a personal
  // mode round modal from the same round would linger underneath (live QA 2026-12-28).
  $("mpRoundModal").classList.add("hidden");
  // The Round-Over music belongs to the round window only (sprint item 4).
  mpStopWaitingMusic();
  const r = mp.room;
  const nameOf = (id) => r?.players.find((p) => p.id === id)?.nickname ?? "?";
  const board = m.scoreboard ?? [];
  const champ = board.find((p) => !p.left);
  $("mpFinalWinner").textContent = champ ? t("mpFinalWinner")(champ.nickname) : "";
  const rowWin = (m.rows ?? []).find((row) => row.won);
  $("mpFinalRoundWinner").textContent = rowWin ? t("mpFinalRoundWin")(nameOf(rowWin.playerId)) : "";
  // Final scoreboard: Place column with 🏆 🥈 🥉 for the top three (user request 2026-12-28)
  mpRenderScoreboard($("mpFinalScoreHead"), $("mpFinalScoreBody"), board, true);
  // "g+h" notation footnote (sprint 2026-12-30 item 5)
  mpRenderScoreNote($("mpFinalScoreNote"), [...(m.rows ?? []), ...board]);
  $("btnMpRestart").classList.toggle("hidden", !mpIsHost());
  // Host-only Stop Game beside Restart (user request 2026-12-29): ends the session
  // for everyone; the existing stop confirmation applies.
  $("btnMpStopFinal").classList.toggle("hidden", !mpIsHost());
  // Host-only settings editor before a NEW game (user request 2026-12-29)
  $("btnMpEditSettings").classList.toggle("hidden", !mpIsHost());
  // Player-facing footer note (user request 2026-12-30): players see a bright-green
  // "Waiting for the host to start a new game…" in the footer-left slot (the host's
  // Restart / Edit settings occupy it instead) — same pattern as the round-over
  // window's waiting message.
  const finalWait = $("mpFinalWait");
  finalWait.classList.toggle("hidden", mpIsHost());
  finalWait.textContent = t("mpFinalWaitMsg");
  $("mpFinalModal").classList.remove("hidden");
  // Confetti shower for the finale (sound included via playCelebration)
  try { playCelebration(); } catch { /* celebration must never break the window */ }
  // Host lands on the primary action (Restart); players get the dialog itself rather
  // than the destructive Leave button (same focus rule as the round-over window)
  if (mpIsHost()) $("btnMpRestart").focus();
  else $("mpFinalModal").querySelector(".modal-panel").focus();
}

// ---------- MP session statistics (user request 2026-12-27) ----------
// Deliberately session-scoped: with nicknames never remembered (same request), there is
// no identity to persist stats against, so the stats modal shows THIS session's rounds
// and the live scoreboard — never localStorage. Mirrors the SP stats modal's design
// (same table styling, scroll box and close pattern).
function mpTrackRound(m) {
  const mine = (m.rows ?? []).find((r) => r.playerId === mp.playerId);
  if (!mine) return;
  const entry = mp.pool.find((p) => p.id === mine.shipId);
  mp.myRounds.push({
    round: m.round,
    shipName: entry ? displayName(entry) : mine.shipId ?? "—",
    guesses: mine.guesses ?? null,
    hints: mine.hints ?? 0, // "g+h" notation (sprint 2026-12-30 item 5)
    won: Boolean(mine.won),
  });
}

function renderMpStatsModal() {
  const summary = t("mpStatsSummary")(mp.myRounds.length, mp.room?.rounds ?? "?");
  $("mpStatsSummary").textContent = summary;

  const head = $("mpStatsRoundsHead");
  head.innerHTML = "";
  for (const key of ["mpRound", "mpColsShip", "mpColsGuesses", "mpColResult"]) {
    const th = document.createElement("th");
    th.textContent = t(key);
    head.appendChild(th);
  }
  const body = $("mpStatsRoundsBody");
  body.innerHTML = "";
  if (!mp.myRounds.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 4;
    td.textContent = t("mpStatsNoRounds");
    td.style.color = "var(--muted)";
    tr.appendChild(td);
    body.appendChild(tr);
  }
  for (const r of mp.myRounds) {
    const tr = document.createElement("tr");
    for (const c of [String(r.round), r.shipName, mpFmtGH(r.guesses, r.hints), r.won ? "★" : ""]) {
      const td = document.createElement("td");
      td.textContent = String(c);
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }

  // Live scoreboard: prefer the latest end-of-round snapshot (server-sorted), fall
  // back to room state sorted by the DEC-032 rule (fewest guesses, then fastest time)
  const board = mp.lastScoreboard.length
    ? mp.lastScoreboard
    : (mp.room?.players ?? [])
        // playerId keeps the own-row highlight (mp-me-row, 2026-12-29) working on the
        // fallback board too (no end-of-round snapshot yet); hints feed the "g+h"
        // notation (sprint 2026-12-30 item 5)
        .map((p) => ({ playerId: p.id, nickname: p.nickname, guesses: p.guesses, hints: p.hints, timeMs: p.timeMs, wins: p.wins, left: p.left }))
        .sort((a, b) => {
          if (a.left !== b.left) return a.left ? 1 : -1;
          if (a.guesses !== b.guesses) return a.guesses - b.guesses;
          if ((a.hints ?? 0) !== (b.hints ?? 0)) return (a.hints ?? 0) - (b.hints ?? 0);
          if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
          return a.nickname.localeCompare(b.nickname);
        });
  mpRenderScoreboard($("mpStatsScoreHead"), $("mpStatsScoreBody"), board, false);
}

function openMpStats() {
  renderMpStatsModal();
  $("mpStatsModal").classList.remove("hidden");
  $("btnMpStatsClose").focus();
}
function closeMpStats() {
  $("mpStatsModal").classList.add("hidden");
  $("btnMpStatsOpen").focus();
}
$("btnMpStatsOpen").addEventListener("click", openMpStats);
$("btnMpStatsClose").addEventListener("click", closeMpStats);
$("mpStatsModal").addEventListener("click", (e) => {
  if (e.target === $("mpStatsModal")) closeMpStats();
});

$("btnMultiPlayer").addEventListener("click", () => {
  $("mpJoinError").classList.add("hidden");
  // Nickname is never prefilled (user request 2026-12-27): every join asks fresh
  $("mpNick").value = "";
  updateMpHostPool(); // issue 4 (2026-12-28): host sees the pool size before creating
  show("screen-mp-join");
});

// Live pool preview for the host settings card (user issue 4): same computation the
// single-player filter screen uses (buildPool over the local dataset). Manufacturer
// search / hints don't change the pool, so only the four content filters matter.
function updateMpHostPool() {
  const el = $("mpHostPoolCount");
  if (!el) return;
  if (!state.dataset.length) {
    el.textContent = "";
    return;
  }
  try {
    const pool = buildPool(state.dataset, {
      ships: $("mpShips").checked,
      vehicles: $("mpVehicles").checked,
      includeUnreleased: $("mpUnreleased").checked,
      special: $("mpSpecial").checked,
    });
    el.textContent = t("poolPreview")(pool.length);
  } catch {
    el.textContent = "";
  }
}
for (const id of ["mpShips", "mpVehicles", "mpUnreleased", "mpSpecial"]) {
  $(id)?.addEventListener("change", updateMpHostPool);
}

// ---------- invite deep link (user request 2026-12-27) ----------
// The invite link/QR points straight at the room: opening it shows ONLY the nickname
// popup; after joining, the player lands in the lobby waiting area for the host to
// start. The old flow (mode screen → Multi-Player → code box) is kept for manual joins.
function mpInviteCode() {
  const invited = new URLSearchParams(location.search).get("mp");
  return invited ? invited.trim().toUpperCase() : null;
}

function openMpNickModal(code) {
  mp.pendingInvite = code;
  $("mpNickModalSub").textContent = t("mpNickSub")(code);
  $("mpNickModalError").classList.add("hidden");
  $("mpNickModalInput").value = ""; // never remembered — always a fresh field
  $("mpNickModal").classList.remove("hidden");
  $("mpNickModalInput").focus();
}
function closeMpNickModal() {
  $("mpNickModal").classList.add("hidden");
}
$("mpNickModalInput").addEventListener("input", () => $("mpNickModalError").classList.add("hidden"));
$("mpNickModalInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("btnMpNickJoin").click(); }
});
$("btnMpNickCancel").addEventListener("click", closeMpNickModal);
// Backdrop click cancels the popup like every other dismissible dialog in the app
// (stats/players/confirm do; the round-over and final windows deliberately do NOT —
// user request 2026-12-28); Cancel and Escape remain the explicit ways out
// (UX parity pass 2026-12-27)
$("mpNickModal").addEventListener("click", (e) => {
  if (e.target === $("mpNickModal")) closeMpNickModal();
});
$("btnMpNickJoin").addEventListener("click", () => {
  const nick = $("mpNickModalInput").value.trim();
  if (!nick) {
    $("mpNickModalError").textContent = t("mpNeedNick");
    $("mpNickModalError").classList.remove("hidden");
    $("mpNickModalInput").focus();
    return;
  }
  const code = mp.pendingInvite;
  if (!code) { closeMpNickModal(); return; }
  mpConnect(() => mpSend({ t: "join", code, nickname: nick }));
});
$("btnMpBack").addEventListener("click", () => show("screen-mode"));

// The gate error must not linger after the user fixes the input (live QA 2026-12-27)
for (const id of ["mpNick", "mpCode"]) {
  $(id).addEventListener("input", () => $("mpJoinError").classList.add("hidden"));
}

// Custom number spinners (user request 2026-12-30): the up/down chevrons on the
// Rounds / Max-seconds-per-guess inputs step the value within its min/max bounds.
// Works for the join screen AND the settings-edit form (same .num-spin markup).
for (const b of document.querySelectorAll(".num-spin button")) {
  b.addEventListener("click", () => {
    const inp = $(b.dataset.for);
    if (!inp) return;
    const min = Number(inp.min) || 0;
    const max = Number(inp.max) || 9999;
    const step = Number(inp.step) || 1;
    const cur = Number(inp.value);
    const base = Number.isFinite(cur) ? cur : min;
    inp.value = String(Math.min(max, Math.max(min, base + (b.classList.contains("num-up") ? step : -step))));
  });
}

$("btnMpCreate").addEventListener("click", () => {
  const nick = $("mpNick").value.trim();
  if (!nick) {
    mpJoinError(t("mpNeedNick"));
    $("mpNick").focus();
    return;
  }
  const rounds = Math.min(20, Math.max(1, Number($("mpRounds").value) || 1));
  mpConnect(() =>
    mpSend({
      t: "create",
      nickname: nick,
      settings: {
        ships: $("mpShips").checked,
        vehicles: $("mpVehicles").checked,
        includeUnreleased: $("mpUnreleased").checked,
        mfrSearch: $("mpMfr").checked,
        hints: $("mpHints").checked,
        special: $("mpSpecial").checked,
        rounds,
        style: $("mpStyle2").checked ? 2 : 1,
        guessTimerSec: Math.min(600, Math.max(0, Math.round(Number($("mpGuessTimerSec").value) || 0))),
      },
    })
  );
});

$("btnMpJoin").addEventListener("click", () => {
  const nick = $("mpNick").value.trim();
  if (!nick) {
    mpJoinError(t("mpNeedNick"));
    $("mpNick").focus();
    return;
  }
  const code = $("mpCode").value.trim().toUpperCase();
  if (code.length !== 6) {
    mpJoinError(t("mpCodeNeeded"));
    $("mpCode").focus();
    return;
  }
  mpConnect(() => mpSend({ t: "join", code, nickname: nick }));
});

$("btnMpCopyCode").addEventListener("click", async () => {
  const link = $("mpJoinLink").textContent;
  try {
    await navigator.clipboard.writeText(link);
    $("btnMpCopyCode").textContent = t("mpCopied");
    setTimeout(() => { $("btnMpCopyCode").textContent = t("mpCopy"); }, 1500);
  } catch { /* clipboard unavailable on http */ }
});

$("btnMpStart").addEventListener("click", () => mpSend({ t: "start" }));
// In-game player modal: focus moves to the ✕ on open and returns to the host's Players
// button on close (matches the reset-confirmation dialog's focus pattern)
function openMpPlayers() {
  mpRenderPlayers($("mpPlayersList"));
  $("mpPlayersModal").classList.remove("hidden");
  $("btnMpPlayersClose").focus();
}
function closeMpPlayers() {
  $("mpPlayersModal").classList.add("hidden");
  if (!$("btnMpPlayers").classList.contains("hidden")) $("btnMpPlayers").focus();
}
$("btnMpPlayers").addEventListener("click", openMpPlayers);
$("btnMpPlayersClose").addEventListener("click", closeMpPlayers);
// Backdrop click closes the players modal, like every other dismissible dialog in the app
$("mpPlayersModal").addEventListener("click", (e) => {
  if (e.target === $("mpPlayersModal")) closeMpPlayers();
});
$("btnMpLeave").addEventListener("click", mpLeaveRoom); // lobby leave: no confirmation needed
// Briefing gate wiring (user request 2026-12-29): the "Ready" confirm + the lobby's
// "How to play" button were REMOVED (sprint 2026-12-30 item 1) — the briefing text
// is visible above the button, and the in-game ? button still reopens the full help.
$("btnMpReady").addEventListener("click", () => mpSend({ t: "ready" }));
$("btnMpMusic").addEventListener("click", mpToggleMusic);
// Round-over window mute toggle (sprint 2026-12-30 item 4) — same music state.
$("btnMpRoundMusic").addEventListener("click", mpToggleMusic);
$("btnMpWaitingLeave").addEventListener("click", mpLeaveRoom);
// In-game leave goes through a confirmation dialog (user request 2026-12-29) —
// same alertdialog pattern as the stop-game confirm (Tab trap, Escape/outside cancel).
function openMpLeaveConfirm() {
  // Solo-host warning (user request 2026-12-29): with NO other connected player in the
  // room, leaving ends the game for everyone (the server terminates the session when
  // the last player leaves) — say so instead of promising that other players continue.
  const others = (mp.room?.players ?? []).filter((p) => !p.left && p.connected && p.id !== mp.playerId).length;
  const solo = mpIsHost() && others === 0;
  const bodyEl = $("mpLeaveBody");
  bodyEl.textContent = t(solo ? "mpLeaveSoloBody" : "mpLeaveConfirmBody");
  bodyEl.dataset.i18n = solo ? "mpLeaveSoloBody" : "mpLeaveConfirmBody";
  $("mpLeaveModal").classList.remove("hidden");
  $("btnMpLeaveCancel").focus();
}
function closeMpLeaveConfirm() {
  $("mpLeaveModal").classList.add("hidden");
}
$("btnMpGameLeave").addEventListener("click", openMpLeaveConfirm);
// Brand click → home page (user request 2026-12-30): outside an MP session (or on the
// mode screen itself) it goes straight to the mode screen. An active MP room routes
// through the existing leave confirmation — lobby leave stays instant, matching the
// lobby's own behaviour.
$("btnBrand").addEventListener("click", () => {
  if (mp.active && !mp.intentionalLeave) {
    if (mp.room?.phase === "lobby") mpLeaveRoom();
    else openMpLeaveConfirm();
    return;
  }
  show("screen-mode");
});
$("btnMpLeaveCancel").addEventListener("click", closeMpLeaveConfirm);
$("btnMpLeaveConfirm").addEventListener("click", () => {
  closeMpLeaveConfirm();
  mpLeaveRoom();
});
$("mpLeaveModal").addEventListener("click", (e) => {
  if (e.target === $("mpLeaveModal")) closeMpLeaveConfirm();
});
$("mpLeaveModal").addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeMpLeaveConfirm();
    return;
  }
  if (e.key !== "Tab") return;
  const btns = [$("btnMpLeaveCancel"), $("btnMpLeaveConfirm")];
  const idx = btns.indexOf(document.activeElement);
  e.preventDefault();
  const next = e.shiftKey ? (idx <= 0 ? btns.length - 1 : idx - 1) : (idx + 1) % btns.length;
  btns[next].focus();
});
// Stop-game confirmation (user request 2026-12-27): same dialog pattern as the
// reset-stats confirm — Cancel is the safe default, Tab trapped, Escape/outside-click
// cancel, focus returns to the trigger on close.
function openMpStop() {
  $("mpStopModal").classList.remove("hidden");
  $("btnMpStopCancel").focus();
}
function closeMpStop() {
  $("mpStopModal").classList.add("hidden");
  // Return focus to whichever trigger opened the dialog (in-game head button OR the
  // final-window Stop button) — focusing a hidden trigger is a no-op, so pick the
  // visible one.
  const trigger = !$("btnMpStop").classList.contains("hidden") ? $("btnMpStop")
    : !$("btnMpStopFinal").classList.contains("hidden") ? $("btnMpStopFinal") : null;
  trigger?.focus();
}
$("btnMpStop").addEventListener("click", openMpStop);
$("btnMpStopCancel").addEventListener("click", closeMpStop);
$("btnMpStopConfirm").addEventListener("click", () => {
  closeMpStop();
  mpSend({ t: "stop" });
});
$("mpStopModal").addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const btns = [$("btnMpStopCancel"), $("btnMpStopConfirm")];
  const idx = btns.indexOf(document.activeElement);
  e.preventDefault();
  const next = e.shiftKey ? (idx <= 0 ? btns.length - 1 : idx - 1) : (idx + 1) % btns.length;
  btns[next].focus();
});
$("btnMpNext").addEventListener("click", () => {
  $("mpRoundModal").classList.add("hidden");
  mpStopWaitingMusic(); // the Round-Over music ends with the window (sprint item 4)
  mpSend({ t: "nextRound" });
});
// The round-over window is NOT dismissible (user request 2026-12-28): no Escape, no
// backdrop click — it only disappears when the host clicks "Next round" (or via
// Leave, which exits the session). A new round auto-hides it for every role.
// Tab stays inside the round modal, cycling its visible footer buttons (confirm-dialog pattern)
$("mpRoundModal").addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  // Sprint 2026-12-30: the footer gained the music toggle (item 4) and the host's
  // inactivity button (item 10) — both cycle in the Tab trap when visible.
  const btns = [$("btnMpRoundMusic"), $("btnMpRoundIdle"), $("btnMpNext"), $("btnMpEndLeave")].filter((b) => !b.classList.contains("hidden"));
  if (!btns.length) return;
  const idx = btns.indexOf(document.activeElement);
  e.preventDefault();
  const next = e.shiftKey ? (idx <= 0 ? btns.length - 1 : idx - 1) : (idx + 1) % btns.length;
  btns[next].focus();
});
$("btnMpEndLeave").addEventListener("click", openMpLeaveConfirm);

// ---------- final window wiring (user request 2026-12-28) ----------
$("btnMpRestart").addEventListener("click", () => {
  $("mpFinalModal").classList.add("hidden");
  mpSend({ t: "restart" });
});
$("btnMpFinalLeave").addEventListener("click", openMpLeaveConfirm);
// Host-only Stop on the final window (user request 2026-12-29): reuses the stop
// confirmation dialog and its server message.
$("btnMpStopFinal").addEventListener("click", openMpStop);
// The final window is likewise not dismissible (same rule as the round-over window);
// its exit is the Leave button, the host's is Restart / Stop.
$("mpFinalModal").addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const btns = [$("btnMpRestart"), $("btnMpEditSettings"), $("btnMpFinalIdle"), $("btnMpStopFinal"), $("btnMpFinalLeave")].filter((b) => !b.classList.contains("hidden"));
  if (!btns.length) return;
  const idx = btns.indexOf(document.activeElement);
  e.preventDefault();
  const next = e.shiftKey ? (idx <= 0 ? btns.length - 1 : idx - 1) : (idx + 1) % btns.length;
  btns[next].focus();
});

// ---------- Give-Up popup wiring (user request 2026-12-28) ----------
// Button 1: keep playing with one extra (vague) hint. Button 2: give up THIS round
// (+10 guesses / +5 min penalty; still in the game next round). Escape/backdrop
// cancel = keep playing with nothing granted. Focus lands on button 1 (the
// recommended path); Tab cycles the two buttons.
function openMpGiveUp() {
  $("mpGiveUpModal").classList.remove("hidden");
  // The "+1 hint" path is once per round (server-enforced): gray it out once used so
  // it reads as unavailable instead of silently doing nothing (user request 2026-12-28).
  const used = mp.extraHintUsed || !!mp.room?.players?.find((p) => p.id === mp.playerId)?.extraHintUsed;
  $("btnGiveUpTry").disabled = used;
  (used ? $("btnGiveUpConfirm") : $("btnGiveUpTry")).focus();
}
function closeMpGiveUp() {
  $("mpGiveUpModal").classList.add("hidden");
  $("btnMpGiveUp").focus();
}
$("btnMpGiveUp").addEventListener("click", openMpGiveUp);
$("btnGiveUpTry").addEventListener("click", () => {
  closeMpGiveUp();
  mp.extraHintUsed = true; // grays the button out for the rest of this round
  mpSend({ t: "giveUpChoice" }); // the server answers with the next hint (or done)
});
$("btnGiveUpConfirm").addEventListener("click", () => {
  closeMpGiveUp();
  mp.gaveUp = true;
  $("btnMpGiveUp").classList.add("hidden");
  $("mpGuessSearch").disabled = true;
  $("btnMpGuess").disabled = true;
  $("mpPhaseMsg").textContent = t("mpGaveUpMsg");
  mpSend({ t: "giveUp" });
});
$("mpGiveUpModal").addEventListener("click", (e) => {
  if (e.target === $("mpGiveUpModal")) closeMpGiveUp();
});
$("mpGiveUpModal").addEventListener("keydown", (e) => {
  if (e.key !== "Tab") return;
  const btns = [$("btnGiveUpTry"), $("btnGiveUpConfirm")].filter((b) => !b.disabled);
  const idx = btns.indexOf(document.activeElement);
  e.preventDefault();
  const next = e.shiftKey ? (idx <= 0 ? btns.length - 1 : idx - 1) : (idx + 1) % btns.length;
  btns[next].focus();
});

$("btnMpPick").addEventListener("click", () => {
  const entry = mpPickSuggest.resolve();
  if (!entry) {
    $("mpPhaseMsg").textContent = t("mpNotFound");
    return;
  }
  mpSend({ t: "pick", shipId: entry.id });
  $("mpPhaseMsg").textContent = t("mpPickDone");
  // Keep the stats/gear/? toolbar reachable while waiting for the other picks
  // (user request 2026-12-29): hide ONLY the picker row — the tools live inside
  // #mpPickArea during the picking phase and must not disappear with it.
  $("mpPickArea").querySelector(".mp-combo").classList.add("hidden");
  $("btnMpPick").classList.add("hidden");
  mpPickSuggest.close();
});

$("btnMpGuess").addEventListener("click", () => {
  const entry = mpGuessSuggest.resolve();
  if (!entry) {
    $("mpPhaseMsg").textContent = t("mpNotFound");
    return;
  }
  mpGuessSuggest.close();
  mpSend({ t: "guess", shipId: entry.id });
});

// ---------- boot ----------
async function boot() {
  try {
    const res = await fetch("/data/vehicles.json");
    const data = await res.json();
    state.dataset = data.entries ?? [];
  } catch (err) {
    document.querySelector("main").innerHTML =
      `<p class="error">Failed to load data/vehicles.json — run <code>npm run fetch-data</code> first. (${err})</p>`;
    return;
  }
  document.title = `${t("title")} — Star Citizen`;
  applyLang();
  // First visit: show the storage disclosure once (best practice, user request)
  try { if (!localStorage.getItem(COOKIE_KEY)) showCookieNotice(); } catch { showCookieNotice(); }
  // Nicknames are never remembered anymore (user request 2026-12-27): purge the legacy
  // key from browsers that ran the old DEC-027 behaviour
  try { localStorage.removeItem("fg-nickname"); } catch { /* ignore */ }
  show("screen-mode");
  // Invite deep link (user request 2026-12-27): the link/QR points straight at the room —
  // show ONLY the nickname popup; joining lands the player in the lobby waiting area
  const invite = mpInviteCode();
  if (invite) openMpNickModal(invite);
  else mpMaybeAutoRejoin(); // refresh / browser-back mid-session rejoins silently (user request 2026-12-29)
  // Dev-QA marker (dev-duo.html waits for this after reloading an iframe): the app has
  // booted, the dataset is loaded and the first screen is shown.
  window.__fgBooted = true;
}

boot();
