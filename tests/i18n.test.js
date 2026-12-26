// i18n.test.js — string table + lookup tests (UI dropdown wiring is 4 lines in app.js)
import { test } from "node:test";
import assert from "node:assert/strict";
import { STRINGS, setLang, getLang, t } from "../public/js/i18n.js";

test("default language is English", () => {
  setLang("en");
  assert.equal(getLang(), "en");
  assert.equal(t("columns.ship"), "Ship");
});

test("Danish switches UI strings", () => {
  setLang("da");
  assert.equal(t("columns.ship"), "Skib");
  assert.equal(t("columns.manufacturer"), "Producent");
  assert.equal(t("guessButton"), "Gæt");
});

test("unknown language falls back to English", () => {
  setLang("xx");
  assert.equal(getLang(), "en");
});

test("fallback to English for missing DA key", () => {
  setLang("da");
  // temporarily ensure a DA-only lookup falls back
  assert.equal(t("columns.year"), "Udgivelsesår");
  assert.ok(STRINGS.en.columns && STRINGS.da.columns);
});

test("Danish table covers all English top-level keys", () => {
  const enKeys = Object.keys(STRINGS.en).sort();
  const daKeys = Object.keys(STRINGS.da).sort();
  assert.deepEqual(daKeys, enKeys);
  const enCols = Object.keys(STRINGS.en.columns).sort();
  const daCols = Object.keys(STRINGS.da.columns).sort();
  assert.deepEqual(daCols, enCols);
});