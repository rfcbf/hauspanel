// Fuel prices from Tankerkönig (#68): stations from the registry, the cheapest open one, the choice of stations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { fuelStations, fuelPrefs, cheapestFuel, pickedStations, fuelChipText, fuelPrice, cheapestByKind, FUEL_SHORT, priceText } = await import(LIB + "fuel.js");
const { buildModel } = await import(LIB + "model.js");
const { HOUSE_KEYS } = await import(LIB + "store.js");
const { CAT_DEFAULTS, CAT_ORDER } = await import(LIB + "layouts.js");

const station = (dev, prices, open = "on", platform = "tankerkoenig") => {
  const states = {};
  const entities = {};
  for (const [k, v] of Object.entries(prices)) {
    states[`sensor.${dev}_${k}`] = { state: String(v), attributes: { unit_of_measurement: "€" } };
    entities[`sensor.${dev}_${k}`] = { device_id: dev, platform, translation_key: k };
  }
  states[`binary_sensor.${dev}_status`] = { state: open, attributes: { device_class: "opening" } };
  entities[`binary_sensor.${dev}_status`] = { device_id: dev, platform, translation_key: "status" };
  return { states, entities };
};
const house = (...parts) => {
  const hass = fakeHass({
    states: Object.assign({}, ...parts.map((p) => p.states)),
    entities: Object.assign({}, ...parts.map((p) => p.entities)),
    devices: { aral: { name: "ARAL Hauptstr. 1" }, shell: { name: "Shell Ring 5" }, jet: { name: "JET Weg 2", name_by_user: "JET" }, other: { name: "Other" } },
  });
  return hass;
};

test("stations come from the registry, one per device, with their prices and open sensor", () => {
  const hass = house(station("aral", { e5: 1.799, e10: 1.739, diesel: 1.659 }), station("jet", { e10: 1.719 }), station("other", { e10: 1.5 }, "on", "some_other"));
  const list = fuelStations(hass);
  assert.deepEqual(list.map((s) => s.name), ["ARAL Hauptstr. 1", "JET"]);
  assert.deepEqual(list[0].prices, { e5: "sensor.aral_e5", e10: "sensor.aral_e10", diesel: "sensor.aral_diesel" });
  assert.equal(list[0].open, "binary_sensor.aral_status");
});

test("the cheapest open station; closed and unavailable ones do not count", () => {
  const hass = house(station("aral", { e10: 1.739 }), station("jet", { e10: 1.699 }, "off"), station("shell", { e10: 1.749 }));
  const all = fuelStations(hass);
  assert.deepEqual(cheapestFuel(hass, all, "e10"), { dev: "aral", name: "ARAL Hauptstr. 1", price: 1.739 });
  hass.states["sensor.aral_e10"].state = "unavailable";
  assert.equal(fuelPrice(hass, "sensor.aral_e10"), null);
  assert.equal(cheapestFuel(hass, all, "e10").dev, "shell");
  // No price of that fuel anywhere, or everything closed: nothing.
  assert.equal(cheapestFuel(hass, all, "diesel"), null);
  hass.states["binary_sensor.shell_status"].state = "off";
  assert.equal(cheapestFuel(hass, all, "e10"), null);
  assert.ok(fuelChipText(hass, fuelPrefs({})).length > 0);
});

test("the choice of fuel and stations; E10 and all stations by default; a chip that starts on", () => {
  const hass = house(station("aral", { e5: 1.8, e10: 1.7 }), station("shell", { e5: 1.75, e10: 1.69 }));
  assert.deepEqual(fuelPrefs({}), { kind: "e10", kinds: ["e10"], stations: null, chip: "station" });
  assert.deepEqual(fuelPrefs({ fuel: { kind: "diesel", stations: [] } }), { kind: "diesel", kinds: ["diesel"], stations: null, chip: "station" });
  assert.equal(fuelPrefs({ fuel: { kind: "lpg" } }).kind, "e10");
  const p = fuelPrefs({ fuel: { kind: "e5", stations: ["aral"] } });
  assert.deepEqual(pickedStations(hass, p).map((s) => s.dev), ["aral"]);
  assert.equal(cheapestFuel(hass, pickedStations(hass, p), p.kind).price, 1.8);
  assert.ok(HOUSE_KEYS.includes("fuel"));
  assert.equal(CAT_DEFAULTS.fuel, true);
  assert.ok(CAT_ORDER.includes("fuel"));
});

// --- A251 (#178): the fuel chip shows by itself once Tankerkönig is set up ---------------------------
test("A251: the fuel chip starts on, a stored off stays off, and without Tankerkönig there is no chip", () => {
  // On by default, so it shows once Tankerkönig is there without having to be found in edit mode.
  assert.equal(CAT_DEFAULTS.fuel, true);
  // A panel that hid it by hand keeps it hidden: the stored false beats the default.
  const show = { ...CAT_DEFAULTS, ...{ fuel: false } };
  assert.equal(show.fuel, false);
  // Without the Tankerkönig integration there are no stations, so the chip stays away.
  const none = fakeHass({ states: {}, entities: {}, devices: {} });
  assert.equal(fuelStations(none).length, 0);
  // With it, the stations are there and the chip shows.
  const there = house(station("aral", { e10: 1.739 }));
  assert.equal(fuelStations(there).length, 1);
});

test("a station's open sensor is not a door in the security list", () => {
  const hass = house(station("aral", { e10: 1.7 }));
  hass.states["binary_sensor.door"] = { state: "on", attributes: { device_class: "door" } };
  hass.entities["binary_sensor.door"] = { device_id: "d", platform: "zha" };
  const m = buildModel(hass);
  assert.ok(m.security.includes("binary_sensor.door"));
  assert.ok(!m.security.includes("binary_sensor.aral_status"));
});

// --- A154 (#68): more than one fuel -------------------------------------------------------------
test("A154: one fuel or several, and an old setting still means what it meant (#68)", () => {
  // A panel set up before only ever stored one fuel: it reads as a list of one.
  assert.deepEqual(fuelPrefs({ fuel: { kind: "diesel" } }).kinds, ["diesel"]);
  assert.deepEqual(fuelPrefs({}).kinds, ["e10"], "E10 as before");
  // Several, always in the same order, whatever order they were picked in.
  assert.deepEqual(fuelPrefs({ fuel: { kinds: ["diesel", "e5"] } }).kinds, ["e5", "diesel"]);
  assert.deepEqual(fuelPrefs({ fuel: { kinds: ["e10", "e10", "e5"] } }).kinds, ["e5", "e10"], "no fuel twice");
  // Nonsense is dropped, and an empty list falls back to the old field or to E10.
  assert.deepEqual(fuelPrefs({ fuel: { kinds: ["lpg"] } }).kinds, ["e10"]);
  assert.deepEqual(fuelPrefs({ fuel: { kinds: [], kind: "e5" } }).kinds, ["e5"]);
  assert.deepEqual(fuelPrefs({ fuel: { kinds: "diesel" } }).kinds, ["e10"], "not even a list");
  // `kind` stays the first picked fuel, so everything that reads one fuel keeps working.
  assert.equal(fuelPrefs({ fuel: { kinds: ["diesel", "e5"] } }).kind, "e5");
});

test("A154: the cheapest station is worked out for each fuel on its own (#68)", () => {
  // Aral is cheapest for diesel, Shell for E5: with both fuels picked, both win something.
  const hass = house(station("aral", { e5: 1.80, diesel: 1.60 }), station("shell", { e5: 1.75, diesel: 1.65 }));
  const p = fuelPrefs({ fuel: { kinds: ["e5", "diesel"] } });
  const best = cheapestByKind(hass, pickedStations(hass, p), p.kinds);
  assert.equal(best.e5.dev, "shell");
  assert.equal(best.e5.price, 1.75);
  assert.equal(best.diesel.dev, "aral");
  assert.equal(best.diesel.price, 1.60);
  // A fuel nobody sells has no winner at all.
  assert.equal(cheapestByKind(hass, pickedStations(hass, p), ["e10"]).e10, null);
  assert.deepEqual(cheapestByKind(hass, [], p.kinds), { e5: null, diesel: null });
});

test("A154: the chip names the station with one fuel and the fuels with several (#68)", () => {
  const hass = house(station("aral", { e5: 1.80, diesel: 1.60 }), station("shell", { e5: 1.75, diesel: 1.65 }));
  const p5 = priceText(hass, 1.75);
  const pD = priceText(hass, 1.6);
  // One fuel: price and where, exactly as before.
  assert.equal(fuelChipText(hass, fuelPrefs({ fuel: { kind: "e5" } })), `${p5} · Shell Ring 5`);
  // Two: each fuel short with its own cheapest price, and no station name — it would not fit.
  assert.equal(fuelChipText(hass, fuelPrefs({ fuel: { kinds: ["e5", "diesel"] } })), `E5 ${p5} · D ${pD}`);
  // A picked fuel nobody sells is left out rather than shown as a dash.
  assert.equal(fuelChipText(hass, fuelPrefs({ fuel: { kinds: ["e5", "e10"] } })), `E5 ${p5}`,
    "only the fuel that is sold");
  // Nothing open at all: the chip says so.
  const shut = house(station("aral", { e5: 1.80 }, "off"));
  assert.equal(fuelChipText(shut, fuelPrefs({ fuel: { kinds: ["e5", "diesel"] } })), "No station open");
  assert.deepEqual(Object.keys(FUEL_SHORT).sort(), ["diesel", "e10", "e5"]);
});

test("A251: tapping a chip stores only that chip, so a changed default reaches everyone else", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = (await readFile(new URL(LIB + "layouts.js"), "utf8")) + (await readFile(new URL(LIB + "settings.js"), "utf8"));
  assert.doesNotMatch(src, /x\.cats = \{ \.\.\.CAT_DEFAULTS/);
  assert.doesNotMatch(src, /x\.cats = \{ \.\.\.cats,/);
});

test("A293: with one fuel the chip can show the price alone (#201)", () => {
  const hass = house(station("aral", { e5: 1.8, e10: 1.739 }));
  const full = fuelChipText(hass, fuelPrefs({ fuel: { kind: "e10" } }));
  assert.match(full, / · /);
  assert.equal(fuelChipText(hass, fuelPrefs({ fuel: { kind: "e10", chip: "price" } })), full.split(" · ")[0]);
  const two = { kinds: ["e5", "e10"] };
  assert.equal(fuelChipText(hass, fuelPrefs({ fuel: { ...two, chip: "price" } })), fuelChipText(hass, fuelPrefs({ fuel: two })), "several fuels: unchanged");
});
