// Maintenance: devices that went quiet and consumables that are nearly used up; setup hints in the settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { quietAndWorn, SILENT_HOURS } = await import(LIB + "catsheets.js");
const { setupHints } = await import(LIB + "hints.js");
const { buildModel } = await import(LIB + "model.js");

const NOW = Date.parse("2026-11-09T12:00:00Z");
const ago = (h) => new Date(NOW - h * 3600e3).toISOString();

test("a chatty sensor without news for two days is quiet, a recent one is not", () => {
  const hass = fakeHass({
    entities: { "sensor.cellar_temp": { device_id: "d1" }, "sensor.cellar_hum": { device_id: "d1" }, "sensor.office_temp": { device_id: "d2" } },
    states: {
      "sensor.cellar_temp": { state: "12", last_updated: ago(SILENT_HOURS + 5), attributes: { device_class: "temperature" } },
      "sensor.cellar_hum": { state: "60", last_updated: ago(SILENT_HOURS + 5), attributes: { device_class: "humidity" } },
      "sensor.office_temp": { state: "21", last_updated: ago(2), attributes: { device_class: "temperature" } },
      "sensor.energy_total": { state: "1234", last_updated: ago(500), attributes: { device_class: "energy" } },
    },
  });
  const { silent } = quietAndWorn(hass, { now: NOW });
  assert.deepEqual(silent.map((x) => x.dev), ["d1"], "one entry per device, energy totals don't count");
});

test("unavailable, ignored or offline devices are not called quiet", () => {
  const hass = fakeHass({
    entities: { "sensor.a": { device_id: "a" }, "sensor.b": { device_id: "b" }, "sensor.c": { device_id: "c" } },
    states: {
      "sensor.a": { state: "unavailable", last_updated: ago(100), attributes: { device_class: "temperature" } },
      "sensor.b": { state: "20", last_updated: ago(100), attributes: { device_class: "temperature" } },
      "sensor.c": { state: "20", last_updated: ago(100), attributes: { device_class: "temperature" } },
    },
  });
  const { silent } = quietAndWorn(hass, { now: NOW, ignored: new Set(["b"]), offlineDev: new Set(["c"]) });
  assert.deepEqual(silent, []);
});

test("filters, brushes and ink at 10 % or less need replacing", () => {
  const hass = fakeHass({ states: {
    "sensor.vacuum_filter_left": { state: "8", attributes: { unit_of_measurement: "%" } },
    "sensor.vacuum_main_brush_left": { state: "55", attributes: { unit_of_measurement: "%" } },
    "sensor.printer_black_ink": { state: "4", attributes: { unit_of_measurement: "%" } },
    "sensor.phone_battery": { state: "5", attributes: { unit_of_measurement: "%", device_class: "battery" } },
    "sensor.humidity_bath": { state: "9", attributes: { unit_of_measurement: "%" } },
  } });
  const { consumables } = quietAndWorn(hass, { now: NOW });
  assert.deepEqual(consumables.map((x) => x.id).sort(), ["sensor.printer_black_ink", "sensor.vacuum_filter_left"]);
});

test("setup hints: devices without a room, rooms without a floor, cameras down", () => {
  const hass = fakeHass({
    floors: { g: { floor_id: "g", name: "Ground", level: 0 } },
    areas: { kitchen: { area_id: "kitchen", name: "Kitchen", floor_id: "g" }, shed: { area_id: "shed", name: "Shed" } },
    entities: { "light.k": { area_id: "kitchen" }, "light.loose": {}, "camera.yard": { area_id: "shed" } },
    states: { "light.k": "on", "light.loose": "off", "camera.yard": "unavailable" },
  });
  const ctx = { hass, model: buildModel(hass, {}) };
  const hints = Object.fromEntries(setupHints(ctx).map((x) => [x.key, x.n]));
  assert.deepEqual(hints, { no_room: 1, no_floor: 1, cams_down: 1 });
});

test("a tidy house has no hints", () => {
  const hass = fakeHass({
    areas: { kitchen: { area_id: "kitchen", name: "Kitchen" } },
    entities: { "light.k": { area_id: "kitchen" } },
    states: { "light.k": "on" },
  });
  assert.deepEqual(setupHints({ hass, model: buildModel(hass, {}) }), []);
});

test("a name that merely contains 'ink', like Starlink, is no ink cartridge (#89)", () => {
  const hass = fakeHass({ states: {
    "sensor.starlink_ping_drop_rate": { state: "0", attributes: { unit_of_measurement: "%", friendly_name: "Starlink Ping drop rate" } },
    "sensor.printer_ink_black": { state: "3", attributes: { unit_of_measurement: "%", friendly_name: "Printer Ink black" } },
    "sensor.hp_officejet": { state: "6", attributes: { unit_of_measurement: "%", friendly_name: "OfficeJet Ink cyan" } },
    "sensor.robot_mop_left": { state: "5", attributes: { unit_of_measurement: "%" } },
    "sensor.moped_battery_health": { state: "7", attributes: { unit_of_measurement: "%" } },
    "sensor.drinking_water_level": { state: "2", attributes: { unit_of_measurement: "%" } },
  } });
  const { consumables } = quietAndWorn(hass, { now: NOW });
  assert.deepEqual(consumables.map((x) => x.id).sort(), ["sensor.hp_officejet", "sensor.printer_ink_black", "sensor.robot_mop_left"]);
});

test("maintenance rows take the room from the device when the sensor has none (#87)", async () => {
  const { roomOf } = await import(LIB + "catsheets.js");
  const hass = fakeHass({
    areas: { cellar: { area_id: "cellar", name: "Cellar" } },
    devices: { d1: { area_id: "cellar" } },
    entities: { "sensor.smoke_battery": { device_id: "d1", entity_category: "diagnostic" }, "sensor.loose": {} },
    states: { "sensor.smoke_battery": "8", "sensor.loose": "1" },
  });
  const ctx = { hass, model: { areaById: new Map(), areaOf: {} } };
  assert.equal(roomOf(ctx, "sensor.smoke_battery"), "Cellar");
  assert.equal(roomOf(ctx, "sensor.loose"), "");
  ctx.model = { areaById: new Map([["kitchen", { name: "Kitchen" }]]), areaOf: { "sensor.smoke_battery": "kitchen" } };
  assert.equal(roomOf(ctx, "sensor.smoke_battery"), "Kitchen");
});

test("A299: a battery level that stays the same for days is not silent, a temperature is (#211)", () => {
  const old = new Date(NOW - 72 * 3600e3).toISOString();
  const s = (dc, dev) => ({ state: "80", attributes: { device_class: dc, unit_of_measurement: "%" }, last_updated: old, last_changed: old });
  const hass = fakeHass({
    devices: { a: { id: "a", name: "Remote" }, b: { id: "b", name: "Sensor" } },
    entities: { "sensor.remote_battery": { device_id: "a" }, "sensor.b_battery": { device_id: "b" }, "sensor.b_temperature": { device_id: "b" } },
    states: { "sensor.remote_battery": s("battery"), "sensor.b_battery": s("battery"), "sensor.b_temperature": s("temperature") },
  });
  const { silent } = quietAndWorn(hass, { now: NOW });
  assert.deepEqual(silent.map((x) => x.dev), ["b"], "the device with both once, the battery alone not at all");
});
