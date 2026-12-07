// The pool card (A217, #147): ORP and warn limits found, picks by hand first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { poolSlots, poolDevices } = await import(LIB + "pool.js");
const tuya = () => fakeHass({
  states: { "sensor.pool_ph": "7.2", "sensor.pool_orp": "700", "sensor.pool_ph_warn_min": "6.8", "sensor.pool_ph_warn_max": "7.6", "sensor.pool_temperature": "26",
    "sensor.garden_water": "24", "climate.pool_heater": { state: "heat", attributes: { current_temperature: 25, temperature: 28 } }, "switch.filter_pump": "on" },
  entities: Object.fromEntries(["sensor.pool_ph", "sensor.pool_orp", "sensor.pool_ph_warn_min", "sensor.pool_ph_warn_max", "sensor.pool_temperature"].map((id) => [id, { device_id: "p" }])),
});

test("A217: a Tuya tester's ORP and pH warn limits are found, and it counts as a pool", () => {
  const hass = tuya();
  assert.deepEqual(poolDevices(hass), ["p"]);
  const s = poolSlots(hass, "p");
  assert.equal(s.redox, "sensor.pool_orp");
  assert.equal(s.phMin, "sensor.pool_ph_warn_min");
  assert.equal(s.phMax, "sensor.pool_ph_warn_max");
});

test("A217: picks by hand beat the automatic ones; a pick that is gone falls back", () => {
  const hass = tuya();
  const pick = { p: { temp: "sensor.garden_water", heater: "climate.pool_heater", pump: "switch.filter_pump", ph: "sensor.gone" } };
  const s = poolSlots(hass, "p", pick);
  assert.equal(s.temp, "sensor.garden_water");
  assert.equal(s.heater, "climate.pool_heater");
  assert.equal(s.pump, "switch.filter_pump");
  assert.equal(s.ph, "sensor.pool_ph", "the picked one is gone: the pool's own");
  assert.equal(poolSlots(hass, "p", { other: { temp: "sensor.garden_water" } }).temp, "sensor.pool_temperature");
});
