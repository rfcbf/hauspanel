// Fork da casa: o português do Brasil (lang/pt-BR.js) fica por cima do de Portugal e segue as mesmas regras.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const i18n = await import(LIB + "i18n.js");
const { en } = i18n.BUILTIN;
const pt = (await import(`${LIB}lang/pt.js`)).default;
const br = (await import(`${LIB}lang/pt-BR.js`)).default;
const ph = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(",");

test("pt-BR has only texts English has, with the same {placeholders}, none empty", () => {
  assert.deepEqual(Object.keys(br).filter((k) => !(k in en)), [], "texts English doesn't have");
  assert.deepEqual(Object.keys(br).filter((k) => ph(en[k]) !== ph(br[k])), [], "{placeholders} differ from English");
  assert.deepEqual(Object.keys(br).filter((k) => typeof br[k] !== "string" || !br[k].trim()), [], "empty texts");
});

test("pt-BR follows Home Assistant's Português (Brasil), with pt.js for texts it doesn't have yet", async () => {
  await i18n.setLanguage("pt-BR");
  assert.equal(i18n.currentLang(), "pt-BR");
  const k = Object.keys(br)[0];
  assert.equal(i18n.t(k), br[k]);
  const fromPt = Object.keys(pt).find((key) => !(key in br));
  if (fromPt) assert.equal(i18n.t(fromPt), pt[fromPt]);
  await i18n.setLanguage("pt-PT");
  assert.equal(i18n.currentLang(), "pt");
  await i18n.setLanguage("en");
});
