// The thermostat popup: which humidity it shows, and where that comes from (#106).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { climateHumidity } = await import(LIB + "climate.js");

const hum = (v) => ({ state: String(v), attributes: { device_class: "humidity" } });

const house = () => fakeHass({
  states: {
    "climate.living": { state: "heat", attributes: { current_humidity: 77 } },
    "sensor.living_hum": hum(64),
    "sensor.wall_hum": hum(72),
    "climate.bath": { state: "heat", attributes: { current_humidity: 55 } },
    "climate.hall": { state: "heat", attributes: {} },
  },
  devices: { d_knx: {} },
  entities: {
    "climate.living": { device_id: "d_knx" },
    "sensor.wall_hum": { device_id: "d_knx" },
  },
});

test("A157: the room's own sensor first, then one on the thermostat, its own number last (#106)", () => {
  const hass = house();
  // The room has its own sensor: that is what the room popup shows, so the thermostat shows it too.
  assert.deepEqual(climateHumidity(hass, { humidity: "sensor.living_hum" }, "climate.living"),
    { value: 64, id: "sensor.living_hum", from: "room" });
  // No room sensor: a humidity sensor on the thermostat's own device comes next.
  assert.deepEqual(climateHumidity(hass, {}, "climate.living"),
    { value: 72, id: "sensor.wall_hum", from: "device" });
  // Neither: the thermostat's own number, which is what it used to show first — and which read 77 %
  // at the wall while the room sensor said 64 % in the middle of the room.
  assert.deepEqual(climateHumidity(hass, {}, "climate.bath"), { value: 55, id: null, from: "climate" });
  // Nothing anywhere: nothing to show, rather than a number that is not a reading.
  assert.deepEqual(climateHumidity(hass, {}, "climate.hall"), { value: null, id: null, from: null });
  assert.deepEqual(climateHumidity(hass, null, "climate.gone"), { value: null, id: null, from: null });
});

test("A157: a sensor that says nothing usable is passed over (#106)", () => {
  for (const bad of ["unavailable", "unknown", "", 130, -5]) {
    const hass = house();
    hass.states["sensor.living_hum"] = hum(bad);
    assert.equal(climateHumidity(hass, { humidity: "sensor.living_hum" }, "climate.living").from, "device", String(bad));
  }
  // And with nothing else around, down to the thermostat's own number.
  const hass = house();
  hass.states["sensor.living_hum"] = hum("unavailable");
  delete hass.entities["sensor.wall_hum"];
  assert.equal(climateHumidity(hass, { humidity: "sensor.living_hum" }, "climate.living").from, "climate");
});

test("A199: the shared dial maths gives the thermostat the same values as before", async () => {
  const { DIAL_START, DIAL_SWEEP, dialPt, dialArc, dialDeg, dialValue } = await import(LIB + "popkit.js");
  // The thermostat's own formulas before they moved to popkit.js.
  const START = 135, SWEEP = 270, R = 92;
  const pt = (deg, r = R) => { const a = (deg * Math.PI) / 180; return [110 + r * Math.cos(a), 110 + r * Math.sin(a)]; };
  const arc = (from, to, r = R) => {
    const [x1, y1] = pt(from, r); const [x2, y2] = pt(to, r);
    return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  };
  const toDeg = (v, min, max) => START + ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * SWEEP;
  const fromDeg = (deg, min, max) => {
    let rel = deg - START;
    if (rel < 0) rel += 360;
    if (rel > SWEEP) rel = rel > SWEEP + (360 - SWEEP) / 2 ? 0 : SWEEP;
    return min + (rel / SWEEP) * (max - min);
  };
  assert.equal(DIAL_START, START);
  assert.equal(DIAL_SWEEP, SWEEP);
  for (const v of [-5, 5, 7, 17.5, 21.5, 30, 40]) assert.equal(dialDeg(v, 5, 30), toDeg(v, 5, 30), `value ${v}`);
  for (let deg = 0; deg < 360; deg += 7.5) {
    assert.equal(dialValue(deg, 5, 30), fromDeg(deg, 5, 30), `angle ${deg}`);
    assert.deepEqual(dialPt(deg, R), pt(deg));
    assert.deepEqual(dialPt(deg, R - 16), pt(deg, R - 16));
  }
  for (const [a, b] of [[135, 405], [135, 300], [135, 135.5], [200, 260]]) assert.equal(dialArc(a, b, R), arc(a, b));
  // Dragging past either end stays at that end; the gap at the bottom snaps to the nearer one.
  assert.equal(dialValue(90, 1, 100), 100, "just past the end, bottom right");
  assert.equal(dialValue(130, 1, 100), 1, "just before the start, bottom left");
  assert.equal(dialValue(135, 1, 100), 1);
  assert.equal(dialValue(45, 1, 100), 100);
  assert.equal(Math.round(dialValue(270, 1, 100)), 51, "the top is the middle");
});

test("A213: a thermostat without a target takes nothing; the offset on its own device is found, not one elsewhere (#146)", async () => {
  const { canSetTarget, offsetOf } = await import(LIB + "climate.js");
  const { fakeHass } = await import("./fake.mjs");
  const hass = fakeHass({
    states: {
      "climate.altherma_leaving_water_temperature": { state: "heat", attributes: { supported_features: 0, current_temperature: 34, min_temp: 7 } },
      "climate.living": { state: "heat", attributes: { supported_features: 1, temperature: 21 } },
      "number.altherma_austrittswasser_offset": { state: "0", attributes: { unit_of_measurement: "°C", min: -10, max: 10, step: 1 } },
      "number.other_offset": { state: "1", attributes: { unit_of_measurement: "°C" } },
      "number.altherma_power_limit": { state: "3", attributes: { unit_of_measurement: "kW" } },
    },
    entities: {
      "climate.altherma_leaving_water_temperature": { device_id: "alt" }, "number.altherma_austrittswasser_offset": { device_id: "alt" },
      "number.altherma_power_limit": { device_id: "alt" }, "climate.living": { device_id: "liv" }, "number.other_offset": { device_id: "x" },
    },
  });
  assert.equal(canSetTarget(hass.states["climate.altherma_leaving_water_temperature"]), false);
  assert.equal(canSetTarget(hass.states["climate.living"]), true);
  assert.equal(canSetTarget({ attributes: { supported_features: 1 } }), false, "no target to show");
  assert.equal(offsetOf(hass, "climate.altherma_leaving_water_temperature"), "number.altherma_austrittswasser_offset");
  assert.equal(offsetOf(hass, "climate.living"), null, "an offset on another device is not this one's");
});
