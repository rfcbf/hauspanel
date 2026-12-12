// Room popup: pure helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { climateTiles } = await import(LIB + "roompop.js");

const st = (modes) => ({ state: "heat", attributes: { hvac_modes: modes } });
const hass = {
  states: {
    "climate.radiator_a": st(["off", "heat"]),
    "climate.radiator_b": st(["off", "heat", "auto"]),
    "climate.ac": st(["off", "cool", "heat", "dry", "fan_only"]),
    "climate.ac2": st(["off", "heat_cool"]),
  },
};

test("room popup thermostats: heating in the ring, a single air conditioner is just 'Air conditioning' (A59)", () => {
  const r = climateTiles(hass, ["climate.ac", "climate.radiator_a"]);
  assert.equal(r.ring, "climate.radiator_a");
  assert.deepEqual(r.tiles, [{ id: "climate.ac", heat: false, named: false }]);
});

test("room popup thermostats: a second radiator gets its own name and the radiator icon (A59)", () => {
  const r = climateTiles(hass, ["climate.radiator_a", "climate.radiator_b"]);
  assert.equal(r.ring, "climate.radiator_a");
  assert.deepEqual(r.tiles, [{ id: "climate.radiator_b", heat: true, named: true }]);
});

test("room popup thermostats: several air conditioners are named, none alone falls back to the first (A59)", () => {
  const r = climateTiles(hass, ["climate.ac", "climate.ac2", "climate.radiator_a"]);
  assert.equal(r.ring, "climate.radiator_a");
  assert.deepEqual(r.tiles.map((x) => [x.id, x.heat, x.named]), [["climate.ac", false, true], ["climate.ac2", false, true]]);
  assert.deepEqual(climateTiles(hass, ["climate.ac"]), { ring: "climate.ac", tiles: [] });
  assert.deepEqual(climateTiles(hass, []), { ring: undefined, tiles: [] });
});

/** A bathroom with a sauna listed first and the heating second, no temperature sensor (#56). */
const bath = () => ({
  states: {
    "climate.sauna": { state: "heat", attributes: { hvac_modes: ["off", "heat"], current_temperature: 85 } },
    "climate.bath_heating": { state: "heat", attributes: { hvac_modes: ["off", "heat"], current_temperature: 21 } },
    "climate.ac": { state: "cool", attributes: { hvac_modes: ["off", "cool", "heat"], current_temperature: 23 } },
    "sensor.bath_temperature": { state: "22.5", attributes: { device_class: "temperature" } },
  },
});

test("room popup ring: a sauna over 50 degrees doesn't get it, the picked thermostat does (#56)", () => {
  assert.equal(climateTiles(bath(), ["climate.sauna", "climate.bath_heating"]).ring, "climate.bath_heating");
  // An air conditioner that reads like a room beats a sauna.
  assert.equal(climateTiles(bath(), ["climate.sauna", "climate.ac"]).ring, "climate.ac");
  // Picked under Customise: that one, even the sauna; a pick from another room changes nothing.
  assert.equal(climateTiles(bath(), ["climate.sauna", "climate.bath_heating"], "climate.sauna").ring, "climate.sauna");
  assert.equal(climateTiles(bath(), ["climate.sauna", "climate.bath_heating"], "climate.elsewhere").ring, "climate.bath_heating");
  // Only the sauna: it keeps the ring, as before.
  assert.deepEqual(climateTiles(bath(), ["climate.sauna"]), { ring: "climate.sauna", tiles: [] });
});

test("room temperature: sauna first and heating second gives the heating, a pick and a sensor win (#56)", async () => {
  const { roomClimate, roomClimateTemp } = await import(LIB + "model.js");
  const { roomTempNum } = await import(LIB + "layouts.js");
  const hass = bath();
  const area = { id: "bath", tiles: ["climate.sauna", "climate.bath_heating"] };
  assert.equal(roomTempNum(hass, area), 21);
  assert.equal(roomClimate(hass, area.tiles), "climate.bath_heating");
  // The picked thermostat stands in, but still only with a reading that fits a room.
  assert.equal(roomClimate(hass, area.tiles, "climate.sauna"), "climate.sauna");
  assert.equal(roomTempNum(hass, area, "climate.sauna"), null);
  const two = { id: "bath", tiles: ["climate.bath_heating", "climate.ac"] };
  assert.equal(roomTempNum(hass, two), 21);
  assert.equal(roomTempNum(hass, two, "climate.ac"), 23);
  // The room's own sensor wins over everything.
  assert.equal(roomTempNum(hass, { ...two, temperature: "sensor.bath_temperature" }, "climate.ac"), 22.5);
  // Only a sauna: no room temperature at all.
  assert.equal(roomClimateTemp(hass, ["climate.sauna"]), null);
  // A thermostat without a reading is skipped.
  hass.states["climate.bath_heating"].attributes.current_temperature = null;
  assert.equal(roomTempNum(hass, area), null);
});

test("room popup → Customise: sorting the shown devices keeps separators and machine parts in place (#44)", async () => {
  const { mergeOrder } = await import(LIB + "roompop.js");
  const all = ["light.a", "sep:1", "light.b", "app:washer", "switch.c"];
  const sortable = ["light.a", "light.b", "switch.c"];
  assert.deepEqual(mergeOrder(all, sortable, ["switch.c", "light.a", "light.b"]), ["switch.c", "sep:1", "light.a", "app:washer", "light.b"]);
  // Nothing moved: nothing changes; a key that is not sortable is ignored.
  assert.deepEqual(mergeOrder(all, sortable, sortable), all);
  assert.deepEqual(mergeOrder(all, sortable, ["light.b", "sep:1"]), ["light.b", "sep:1", "light.a", "app:washer", "switch.c"]);
});

test("climate overview: a room with several thermostats lists them, one opens it, none shows the sensor", async () => {
  const { roomClimateTap } = await import(LIB + "overviews.js");
  assert.equal(roomClimateTap(["climate.a", "climate.b"]), "list");
  assert.equal(roomClimateTap(["climate.a"]), "one");
  assert.equal(roomClimateTap([]), "temp");
});

test("A253: a light group added by hand shows on top of the lights; one not added and Hue's own groups as before", async () => {
  const { addedLightGroups } = await import(LIB + "roompop.js");
  const { dedupeGroups } = await import(LIB + "model.js");
  const hass = fakeHass({
    entities: { "light.decke_alle": { platform: "group" }, "light.wand_alle": { platform: "group" }, "light.hue_zone": { platform: "hue" } },
    states: {
      "light.decke_1": "on", "light.decke_2": "off", "light.wand": "on",
      "light.decke_alle": { state: "on", attributes: { entity_id: ["light.decke_1", "light.decke_2"] } },
      "light.wand_alle": { state: "on", attributes: { entity_id: ["light.wand"] } },
      "light.hue_zone": { state: "on", attributes: { entity_id: ["light.decke_1"], is_hue_group: true } },
    },
  });
  const tiles = ["light.decke_1", "light.decke_2", "light.wand", "light.decke_alle", "light.wand_alle", "light.hue_zone"];
  const once = dedupeGroups(hass, tiles);
  assert.ok(!once.includes("light.decke_alle"), "next to its lamps a group is no light of its own (A4)");
  const added = new Set(["light.decke_alle", "light.hue_zone"]);
  assert.deepEqual(addedLightGroups(hass, tiles, once, added), ["light.decke_alle"]);
  assert.deepEqual(addedLightGroups(hass, tiles, once, new Set()), [], "not added: as before");
  assert.equal(once.filter((id) => !id.endsWith("_alle") && id !== "light.hue_zone").length, 3, "the count stays the lamps");
});
