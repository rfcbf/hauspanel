// The robot vacuum popup: rooms to clean (A216, #145).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { cleanAreas, pickedAreas, CLEAN_AREA } = await import(LIB + "vacuum.js");

test("A216: the mapped areas of a robot that can clean by area, in Home Assistant's order", () => {
  const hass = fakeHass({ areas: { kitchen: { area_id: "kitchen", name: "Kitchen" }, bath: { area_id: "bath", name: "Bath" }, hall: { area_id: "hall", name: "Hall" } } });
  const st = { attributes: { supported_features: CLEAN_AREA | 8192 } };
  const options = { vacuum: { area_mapping: { bath: ["3"], kitchen: ["1", "2"], hall: [] } } };
  assert.deepEqual(cleanAreas(hass, st, options), [{ id: "kitchen", name: "Kitchen" }, { id: "bath", name: "Bath" }]);
  assert.deepEqual(cleanAreas(hass, { attributes: { supported_features: 8192 } }, options), [], "without the feature: as before");
  assert.deepEqual(cleanAreas(hass, st, {}), [], "nothing mapped yet");
  assert.deepEqual(cleanAreas(hass, st, undefined), []);
});

test("A216: picked areas keep the order they were tapped in, and ones that are gone drop out", () => {
  const areas = [{ id: "kitchen" }, { id: "bath" }];
  assert.deepEqual(pickedAreas(["bath", "kitchen"], areas), ["bath", "kitchen"]);
  assert.deepEqual(pickedAreas(["garage", "kitchen"], areas), ["kitchen"]);
  assert.deepEqual(pickedAreas([], areas), []);
});
