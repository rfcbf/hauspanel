// Christmas: which devices belong to it, where they go (outside, inside, other), and the dates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { xmasDevices, xmasSection, xmasArea, xmasPrefs, xmasEnabled, xmasIntroDue, firstAdvent, xmasSeason, seasonStart, seasonEnd, nextAdvent, xmasChipShown, isXmasEntity, watts, xmasOnNowFilter } = await import(LIB + "christmas.js");

const hass = fakeHass({
  states: {
    "switch.lichterkette_zaun": "on",
    "light.christmas_tree": "off",
    "switch.smart_plug_8a82": "on",
    "switch.inflatable_snowman": "on",
    "light.kitchen": "on",
    "sensor.christmas_power": "12",
    "light.xmas_hidden": "on",
    "switch.xmas_config": "on",
    "light.stern_flur": "unavailable",
  },
  entities: {
    "switch.smart_plug_8a82": { labels: ["weihnachten"] },
    "light.xmas_hidden": { hidden: true },
    "switch.xmas_config": { entity_category: "config" },
  },
});

test("found by name or label, only lights and switches, not hidden or config ones", () => {
  const ids = xmasDevices(hass, xmasPrefs({}));
  assert.deepEqual(new Set(ids), new Set(["switch.lichterkette_zaun", "light.christmas_tree", "switch.smart_plug_8a82", "switch.inflatable_snowman"]));
  assert.equal(isXmasEntity(hass, "sensor.christmas_power"), false);
  assert.equal(isXmasEntity(hass, "light.kitchen"), false);
});

test("added by hand counts, removed by hand does not", () => {
  const ids = xmasDevices(hass, xmasPrefs({ xmas: { add: ["light.kitchen", "light.stern_flur", "light.gone"], hide: ["light.christmas_tree"] } }));
  assert.ok(ids.includes("light.kitchen"));
  assert.ok(ids.includes("light.stern_flur"));
  assert.ok(!ids.includes("light.gone"));
  assert.ok(!ids.includes("light.christmas_tree"));
});

test("section: outdoor room, indoor room, winter garden, name, nothing, by hand", () => {
  const model = {
    areaById: new Map([["garten", { id: "garten", name: "Garten" }], ["wohn", { id: "wohn", name: "Wohnzimmer" }], ["wg", { id: "wg", name: "Wintergarten" }],
      ["deck", { id: "deck", name: "Deck", floor: { name: "Outside" } }]]),
    areaOf: { "switch.lichterkette_zaun": "garten", "light.christmas_tree": "wohn", "switch.inflatable_snowman": "wg", "switch.smart_plug_8a82": "deck" },
  };
  const h2 = fakeHass({ states: { ...Object.fromEntries(Object.entries(hass.states).map(([k, v]) => [k, v.state])), "light.aussen_sterne": "off" } });
  const p = xmasPrefs({});
  assert.equal(xmasSection(h2, model, p, "switch.lichterkette_zaun"), "out");
  assert.equal(xmasSection(h2, model, p, "light.christmas_tree"), "in");
  assert.equal(xmasSection(h2, model, p, "switch.inflatable_snowman"), "in");
  assert.equal(xmasSection(h2, model, p, "switch.smart_plug_8a82"), "out");
  assert.equal(xmasSection(h2, model, p, "light.aussen_sterne"), "out");
  assert.equal(xmasSection(h2, model, p, "light.stern_flur"), "other");
  assert.equal(xmasSection(h2, model, xmasPrefs({ xmas: { area: { "light.christmas_tree": "other" } } }), "light.christmas_tree"), "other");
});

test("A226: a light whose room only comes from its device is sorted like the others", () => {
  const model = {
    areaById: new Map([["garten", { id: "garten", name: "Garten" }], ["wohn", { id: "wohn", name: "Wohnzimmer" }]]),
    areaOf: {},
  };
  const h2 = {
    states: { "light.baum": { state: "on", attributes: {} }, "switch.zaun": { state: "on", attributes: {} }, "light.stern": { state: "on", attributes: {} },
      "light.eigen": { state: "on", attributes: {} } },
    entities: { "light.baum": { device_id: "d1" }, "switch.zaun": { device_id: "d2" }, "light.stern": { device_id: "d3" },
      "light.eigen": { device_id: "d1", area_id: "garten" } },
    devices: { d1: { area_id: "wohn" }, d2: { area_id: "garten" }, d3: {} },
  };
  const p = xmasPrefs({});
  assert.equal(xmasSection(h2, model, p, "light.baum"), "in");
  assert.equal(xmasSection(h2, model, p, "switch.zaun"), "out");
  assert.equal(xmasSection(h2, model, p, "light.stern"), "other");
  // The entity's own area wins over its device's, the model wins over both.
  assert.equal(xmasArea(h2, model, "light.eigen").name, "Garten");
  assert.equal(xmasArea(h2, { ...model, areaOf: { "light.eigen": "wohn" } }, "light.eigen").name, "Wohnzimmer");
  assert.equal(xmasArea(h2, model, "light.stern"), null);
});

test("first Advent and Christmas time", () => {
  assert.equal(firstAdvent(2026).toDateString(), new Date(2026, 10, 29).toDateString());
  assert.equal(firstAdvent(2027).toDateString(), new Date(2027, 10, 28).toDateString());
  assert.equal(firstAdvent(2022).toDateString(), new Date(2022, 10, 27).toDateString()); // Christmas on a Sunday
  assert.equal(xmasSeason(new Date(2026, 10, 28, 20)), false);
  assert.equal(xmasSeason(new Date(2026, 10, 29, 8)), true);
  assert.equal(xmasSeason(new Date(2027, 0, 7, 23)), true);
  assert.equal(xmasSeason(new Date(2027, 0, 8)), false);
  assert.deepEqual(nextAdvent(new Date(2026, 11, 7)), { n: 3, date: new Date(2026, 11, 13) });
  assert.equal(nextAdvent(new Date(2026, 11, 21)), null);
});

test("Christmas time set by hand: own start date, own end, both across the new year", () => {
  const p = { from: "11-20", to: "01-15" };
  assert.equal(seasonStart(2026, p).toDateString(), new Date(2026, 10, 20).toDateString());
  assert.equal(seasonEnd(2026, p).toDateString(), new Date(2027, 0, 15).toDateString());
  assert.equal(xmasSeason(new Date(2026, 10, 19), p), false);
  assert.equal(xmasSeason(new Date(2026, 10, 20), p), true);
  assert.equal(xmasSeason(new Date(2027, 0, 15, 22), p), true);
  assert.equal(xmasSeason(new Date(2027, 0, 16), p), false);
  // Only the end changed: still from the first Advent.
  assert.equal(xmasSeason(new Date(2026, 10, 28), { to: "01-31" }), false);
  assert.equal(xmasSeason(new Date(2027, 0, 30), { to: "01-31" }), true);
  // Both within December.
  assert.equal(xmasSeason(new Date(2026, 11, 26), { from: "12-01", to: "12-26" }), true);
  assert.equal(xmasSeason(new Date(2026, 11, 27), { from: "12-01", to: "12-26" }), false);
  // Nonsense falls back to the defaults.
  assert.equal(xmasSeason(new Date(2026, 10, 29), { from: "xx", to: "13-40" }), true);
});

test("the chip: only when switched on, then in Christmas time, otherwise only while something is on", () => {
  const h3 = fakeHass({ states: { "light.christmas_tree": "off" } });
  assert.equal(xmasChipShown(h3, ["light.christmas_tree"], new Date(2026, 10, 17)), false);
  assert.equal(xmasChipShown(h3, ["light.christmas_tree"], new Date(2026, 11, 1)), true);
  assert.equal(xmasChipShown(hass, ["switch.lichterkette_zaun"], new Date(2026, 10, 17)), true);
  // In Christmas time even without devices, so the popup can say how to add them.
  assert.equal(xmasChipShown(hass, [], new Date(2026, 11, 1)), true);
  assert.equal(xmasChipShown(h3, ["light.christmas_tree"], new Date(2026, 10, 17), { from: "11-15" }), true);
});

test("Christmas time by a switch: on means Christmas time, whatever the date; gone or unavailable falls back to the dates", () => {
  const h4 = fakeHass({ states: { "input_boolean.xmas_time": "on", "switch.deko_mode": "off", "binary_sensor.xmas_dead": "unavailable", "light.christmas_tree": "off" } });
  assert.equal(xmasSeason(new Date(2026, 6, 15), { entity: "input_boolean.xmas_time" }, h4), true);
  assert.equal(xmasSeason(new Date(2026, 11, 24), { entity: "switch.deko_mode", from: "11-01" }, h4), false);
  // Missing or unavailable: the dates decide again.
  assert.equal(xmasSeason(new Date(2026, 11, 24), { entity: "switch.gone" }, h4), true);
  assert.equal(xmasSeason(new Date(2026, 6, 15), { entity: "binary_sensor.xmas_dead" }, h4), false);
  assert.equal(xmasSeason(new Date(2026, 11, 24), { entity: "binary_sensor.xmas_dead" }, h4), true);
  // Without hass the dates count too.
  assert.equal(xmasSeason(new Date(2026, 11, 24), { entity: "input_boolean.xmas_time" }), true);
  // An automation counts while it is enabled; schedules and calendars by their plain on/off too.
  const h5 = fakeHass({ states: { "automation.christmas_lights": "on", "automation.xmas_off": "off", "schedule.advent": "on" } });
  assert.equal(xmasSeason(new Date(2026, 6, 15), { entity: "automation.christmas_lights" }, h5), true);
  assert.equal(xmasSeason(new Date(2026, 11, 24), { entity: "automation.xmas_off" }, h5), false);
  assert.equal(xmasSeason(new Date(2026, 6, 15), { entity: "schedule.advent" }, h5), true);
  // The chip follows the switch.
  assert.equal(xmasChipShown(h4, ["light.christmas_tree"], new Date(2026, 6, 15), { entity: "input_boolean.xmas_time" }), true);
  assert.equal(xmasChipShown(h4, ["light.christmas_tree"], new Date(2026, 11, 24), { entity: "switch.deko_mode" }), false);
});

test("the general switch: off until someone switches it on", () => {
  assert.equal(xmasEnabled({}), false);
  assert.equal(xmasEnabled({ xmas: { add: ["light.x"] } }), false);
  assert.equal(xmasEnabled({ xmas: { on: false } }), false);
  assert.equal(xmasEnabled({ xmas: { on: true } }), true);
});

test("the welcome window only comes from 1 November to 7 January", () => {
  assert.equal(xmasIntroDue(new Date(2026, 9, 31)), false);
  assert.equal(xmasIntroDue(new Date(2026, 10, 1)), true);
  assert.equal(xmasIntroDue(new Date(2026, 11, 31)), true);
  assert.equal(xmasIntroDue(new Date(2027, 0, 7)), true);
  assert.equal(xmasIntroDue(new Date(2027, 0, 8)), false);
  assert.equal(xmasIntroDue(new Date(2027, 6, 1)), false);
});

test("watts from W and kW", () => {
  assert.equal(watts({ state: "40", attributes: { unit_of_measurement: "W" } }), 40);
  assert.equal(watts({ state: "0.2", attributes: { unit_of_measurement: "kW" } }), 200);
  assert.equal(watts({ state: "unavailable", attributes: {} }), null);
});

test("On now: Christmas devices only stay out when Christmas is on and the setting says so", () => {
  assert.equal(xmasOnNowFilter(hass, {}), null);
  assert.equal(xmasOnNowFilter(hass, { xmas: { on: true } }), null);
  assert.equal(xmasOnNowFilter(hass, { xmas: { on: false, hideOnNow: true } }), null);
  const out = xmasOnNowFilter(hass, { xmas: { on: true, hideOnNow: true, add: ["light.kitchen"], hide: ["switch.inflatable_snowman"] } });
  // Found by name or label, and added by hand: left out.
  assert.equal(out("switch.lichterkette_zaun"), true);
  assert.equal(out("switch.smart_plug_8a82"), true);
  assert.equal(out("light.kitchen"), true);
  // Removed from Christmas by hand, or no Christmas device at all: stays in On now.
  assert.equal(out("switch.inflatable_snowman"), false);
  assert.equal(out("light.xmas_hidden"), false);
  assert.equal(out("sensor.christmas_power"), false);
  // The same devices as the Christmas popup.
  const p = xmasPrefs({ xmas: { on: true, hideOnNow: true, add: ["light.kitchen"], hide: ["switch.inflatable_snowman"] } });
  for (const id of Object.keys(hass.states)) assert.equal(out(id), xmasDevices(hass, p).includes(id), id);
});

test("A220: no window icon from the name, the registry icon first, and the room under the name (#152)", async () => {
  const { xmasIcon, xmasSub } = await import(LIB + "christmas.js");
  const hass = { states: { "light.deko_fenster": { state: "on", attributes: { friendly_name: "Dekoleuchte Fenster" } }, "switch.deko_fenster": { state: "off", attributes: { friendly_name: "Dekoleuchte Fenster" } },
    "light.tree": { state: "on", attributes: { friendly_name: "Christmas tree" } }, "light.star_reg": { state: "on", attributes: { friendly_name: "Window star" } } },
    entities: { "light.star_reg": { icon: "mdi:star-shooting" } } };
  assert.equal(xmasIcon(hass, "light.deko_fenster"), "mdi:string-lights");
  assert.equal(xmasIcon(hass, "switch.deko_fenster"), "mdi:power-socket-de");
  assert.equal(xmasIcon(hass, "light.tree"), "mdi:pine-tree");
  assert.equal(xmasIcon(hass, "light.star_reg"), "mdi:star-shooting", "the icon set in Home Assistant beats the name");
  assert.equal(xmasSub("Living room", "12 W"), "Living room · 12 W");
  assert.equal(xmasSub("Living room", null), "Living room");
  assert.equal(xmasSub("", "12 W"), "12 W");
  assert.equal(xmasSub("", null), "");
});
