// Settings: pure helpers behind the settings sheet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { onTop } = await import(LIB + "settings.js");

test("hidden kinds: rows on top stay put when another one is switched on (A58)", () => {
  const keys = ["automation", "button", "light", "sensor", "switch"];
  // Taken when the settings open: only "sensor" hid something then.
  const top = new Set(["sensor"]);
  assert.deepEqual(onTop(keys, keys, top), ["sensor", "automation", "button", "light", "switch"]);
  // Switching on "light" later changes the setting, not the frozen set: same order, same place.
  assert.deepEqual(onTop(keys, keys, top), ["sensor", "automation", "button", "light", "switch"]);
  // Next time the settings open, the new set sorts it to the top.
  assert.deepEqual(onTop(keys, keys, new Set(["sensor", "light"])), ["light", "sensor", "automation", "button", "switch"]);
  // Rows and keys are separate lists (the rows are elements in the panel).
  assert.deepEqual(onTop(["A", "B", "C"], ["a", "b", "c"], new Set(["c"])), ["C", "A", "B"]);
});

test("own pages: a new page takes the first icon no page has yet (A60)", async () => {
  const { PAGE_ICONS, nextPageIcon } = await import(LIB + "settings.js");
  assert.ok(PAGE_ICONS.length >= 16 && PAGE_ICONS.length <= 24);
  assert.equal(new Set(PAGE_ICONS).size, PAGE_ICONS.length);
  assert.ok(PAGE_ICONS.every((ic) => ic.startsWith("mdi:")));
  assert.equal(nextPageIcon([]), PAGE_ICONS[0]);
  // The first page got another icon: its old one is free again for the next.
  assert.equal(nextPageIcon([{ icon: PAGE_ICONS[3] }]), PAGE_ICONS[0]);
  assert.equal(nextPageIcon([{ icon: PAGE_ICONS[0] }, { icon: PAGE_ICONS[1] }]), PAGE_ICONS[2]);
  // All taken: round and round as before.
  const all = PAGE_ICONS.map((icon) => ({ icon }));
  assert.equal(nextPageIcon(all), PAGE_ICONS[0]);
  assert.equal(nextPageIcon([...all, { icon: "mdi:x" }]), PAGE_ICONS[1]);
});

// #48: the people at the top right can be switched off per screen; on by default, also for older settings.
test("header: people on by default, a screen setting (not part of the house)", async () => {
  const { DEFAULT_SETTINGS, HOUSE_KEYS } = await import(LIB + "store.js");
  assert.equal(DEFAULT_SETTINGS.header.persons, true);
  assert.equal(HOUSE_KEYS.includes("header"), false);
});

test("sidebar per page: hidden on the picked tabs only; tabs in the sidebar off by default (#86, #93)", async () => {
  const { sideShownOn, SIDE_DEFAULTS } = await import(LIB + "sidepanel.js");
  assert.equal(sideShownOn({}, "home"), true);
  assert.equal(sideShownOn({ hideOn: ["security"] }, "security"), false);
  assert.equal(sideShownOn({ hideOn: ["security"] }, "home"), true);
  assert.equal(sideShownOn({ hideOn: ["page:abc"] }, "page:abc"), false);
  assert.equal(sideShownOn({ hideOn: ["home"] }, undefined), false);
  assert.deepEqual([SIDE_DEFAULTS.tabs, SIDE_DEFAULTS.hideOn], [false, []]);
});

test("the look: light or dark per screen, and the colours of cards that are on (A139, A140)", async () => {
  const { isLight, litVars, DARK_CARDS, LIGHT_BACKGROUNDS } = await import(LIB + "look.js");
  const { BACKGROUNDS, CARD_COLORS } = await import(LIB + "settings.js");
  assert.equal(isLight(undefined, false), false, "dark by default");
  assert.equal(isLight("light", true), true);
  assert.equal(isLight("auto", false), true);
  assert.equal(isLight("auto", true), false);
  assert.equal(isLight("auto", undefined), false);
  // Today's look stays exactly as it was.
  assert.deepEqual([litVars({ cardColor: "cream", cardColors: CARD_COLORS })["--hp-lit"], litVars({ cardColor: "cream", cardColors: CARD_COLORS })["--hp-lit-text"]], [CARD_COLORS.cream, "#1e2833"]);
  // A dark card colour gets light text, the light mode a tint of the highlight colour.
  assert.equal(litVars({ cardColor: "petrol" })["--hp-lit"], DARK_CARDS.petrol);
  assert.equal(litVars({ cardColor: "petrol" })["--hp-lit-text"], "#f7efe9");
  assert.match(litVars({ cardColor: "petrol", light: true })["--hp-lit"], /color-mix/);
  assert.equal(litVars({ glow: true })["--hp-lit"], "var(--hp-glass)");
  assert.deepEqual(Object.keys(LIGHT_BACKGROUNDS).sort(), Object.keys(BACKGROUNDS).sort(), "every background has a light one");
  assert.equal(Object.keys(DARK_CARDS).length, 8);
  for (const k of Object.keys(DARK_CARDS)) assert.ok(!CARD_COLORS[k], `${k} is not also a light card colour`);
});

// --- A153 (#103): the veil and the popups follow the background ---------------------------------
test("A153: every background brings its own veil and popup colour, plum unchanged (#103)", async () => {
  const { BACKGROUNDS } = await import(LIB + "settings.js");
  const names = Object.keys(BACKGROUNDS);
  assert.equal(names.length, 8, "eight backgrounds");
  for (const name of names) {
    const b = BACKGROUNDS[name];
    for (const k of ["base", "glow", "veil", "veilSoft", "sheet"]) {
      assert.ok(b[k], `${name} has ${k}`);
    }
    assert.match(b.veil, /^rgba\(/, name);
    assert.match(b.veilSoft, /^rgba\(/, name);
    assert.match(b.sheet, /^#[0-9a-f]{6}$/i, name);
  }
  // Plum is the default and must look exactly as it did before: these were the fixed values.
  assert.equal(BACKGROUNDS.plum.veil, "rgba(20,10,18,.5)");
  assert.equal(BACKGROUNDS.plum.veilSoft, "rgba(30,15,25,.35)");
  assert.equal(BACKGROUNDS.plum.sheet, "#1e1a1f");
  // And no two backgrounds share a popup colour, or there would be no point to the change.
  assert.equal(new Set(names.map((n) => BACKGROUNDS[n].sheet)).size, 8);
});

// --- A156 (#105): a background picture of your own ----------------------------------------------
test("A156: only Home Assistant's own image ids become a picture URL (#105)", async () => {
  const { bgImageUrl } = await import(LIB + "look.js");
  const id = "0123456789abcdef0123456789abcdef";
  // Home Assistant serves only 256x256, 512x512 and the original; both squares are useless as a
  // background, so the original is what is asked for.
  assert.equal(bgImageUrl(id), `/api/image/serve/${id}/original`);
  assert.equal(bgImageUrl(id.toUpperCase()), `/api/image/serve/${id.toUpperCase()}/original`);
  // Anything that is not 32 hex characters gives nothing, so a stray setting cannot turn into a
  // request to somewhere else.
  for (const bad of ["", null, undefined, 42, "nope", id.slice(0, 31), `${id}0`, "../../etc/passwd",
    "0123456789abcdef0123456789abcdeg", `${id}/../x`, "http://example.com/x.png"]) {
    assert.equal(bgImageUrl(bad), null, String(bad));
  }
});

test("A156: the picture wins over the gradient, and the shade follows light or dark (#105)", async () => {
  const { backgroundOf } = await import(LIB + "look.js");
  const id = "0123456789abcdef0123456789abcdef";
  const sets = { dark: "DARK-GRADIENT", bright: "LIGHT-GRADIENT" };

  // No picture: the gradient of the chosen look, exactly as before.
  assert.equal(backgroundOf({ background: "slate" }, { ...sets, light: false }), "DARK-GRADIENT");
  assert.equal(backgroundOf({ background: "slate" }, { ...sets, light: true }), "LIGHT-GRADIENT");
  assert.equal(backgroundOf({}, {}), "");

  // With a picture: the picture, covering the screen, under a shade that keeps text readable.
  const dark = backgroundOf({ bgImage: id }, { ...sets, light: false });
  assert.ok(dark.includes(`url("/api/image/serve/${id}/original")`), dark);
  assert.ok(dark.includes("cover"), "it covers the screen");
  assert.ok(dark.includes("rgba(0,0,0,"), "darkened under the dark look");
  const bright = backgroundOf({ bgImage: id }, { ...sets, light: true });
  assert.ok(bright.includes("rgba(255,255,255,"), "lightened under the light look");
  assert.ok(!dark.includes("GRADIENT") && !bright.includes("GRADIENT"), "the gradient is out of the way");

  // A broken id falls back to the gradient rather than to an empty screen.
  assert.equal(backgroundOf({ background: "slate", bgImage: "nonsense" }, { ...sets, light: false }), "DARK-GRADIENT");
});

// --- A168 (#109): long pick lists fold away -----------------------------------------------------
test("A168: the summary says how many are on, and the picked ones come first (#109)", async () => {
  const { pickedText, pickedFirst } = await import(LIB + "settings.js");

  assert.equal(pickedText(4, 6), "4 of 6 on");
  assert.equal(pickedText(0, 3), "0 of 3 on");
  assert.equal(pickedText(6, 6), "6 of 6 on");

  // Picked first, each part keeping its own order, so the list reads the same way every time.
  assert.deepEqual(pickedFirst(["a", "b", "c", "d"], [false, true, false, true]), ["b", "d", "a", "c"]);
  assert.deepEqual(pickedFirst(["a", "b", "c"], [true, true, true]), ["a", "b", "c"], "all on: unchanged");
  assert.deepEqual(pickedFirst(["a", "b", "c"], [false, false, false]), ["a", "b", "c"], "none on: unchanged");
  // Nothing to go on: the list is left exactly as it is, rather than shuffled.
  assert.deepEqual(pickedFirst(["a", "b"], undefined), ["a", "b"]);
  assert.deepEqual(pickedFirst(["a", "b"], []), ["a", "b"]);
  assert.deepEqual(pickedFirst([], [true]), []);
  assert.deepEqual(pickedFirst(null, [true]), []);
  // Every row comes back exactly once, whatever was picked.
  const rows = ["a", "b", "c", "d", "e"];
  const out = pickedFirst(rows, [true, false, true, false, false]);
  assert.equal(out.length, rows.length);
  assert.deepEqual([...out].sort(), [...rows].sort());
});

test("On now shows automatic (6 narrow, 8 wide), 6, 10 or all entries (#129)", async () => {
  const { onNowLimit, ONNOW_MAX } = await import(LIB + "layouts.js");
  const { HOUSE_KEYS } = await import(LIB + "store.js");
  assert.equal(onNowLimit(undefined, true), 6);
  assert.equal(onNowLimit(null, false), 8);
  assert.equal(onNowLimit(6, false), 6);
  assert.equal(onNowLimit(10, true), 10);
  assert.equal(onNowLimit("all", true), Infinity);
  assert.equal(onNowLimit(7, false), 8, "anything else is automatic");
  assert.deepEqual(ONNOW_MAX, ["auto", 6, 10, "all"]);
  assert.ok(HOUSE_KEYS.includes("onNowMax"));
});

test("hiding lists fold with how many of them hide something (#109)", async () => {
  const { hiddenText, onTop } = await import(LIB + "settings.js");
  assert.equal(hiddenText(2, 40), "2 of 40 hidden");
  assert.equal(hiddenText(0, 7), "0 of 7 hidden");
  // What hides something stays on top, in its own order, the rest after it.
  assert.deepEqual(onTop(["a", "b", "c", "d"], ["light", "sensor", "switch", "button"], new Set(["switch", "light"])), ["a", "c", "b", "d"]);
});

test("A219: the doors, gates and locks under Settings → Security fold with a summary, keeping their own order (#154)", async () => {
  const { t } = await import(LIB + "i18n.js");
  assert.equal(t("sec_watched_n_of_m", { n: 5, m: 12 }), "5 of 12 watched");
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL(LIB + "settings.js"), "utf8");
  assert.match(src, /fold\(ed\.items, "secitems", t\("ov_watched_label"\), \{ reorder: false/);
});
