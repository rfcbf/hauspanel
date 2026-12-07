// Doors in the room popup and on the room page (A205, #142), and a door sensor never opening a shutter (A214, #133).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { roomDoors, doorsOpen } = await import(LIB + "doors.js");
const { linkedCover } = await import(LIB + "domains.js");

const house = () => fakeHass({
  states: {
    "binary_sensor.front_door": { state: "off", attributes: { device_class: "door" } },
    "binary_sensor.terrace_door": { state: "on", attributes: { device_class: "door" } },
    "binary_sensor.garage_contact": { state: "on", attributes: { device_class: "door" } },
    "cover.garage": { state: "open", attributes: { device_class: "garage" } },
    "binary_sensor.window": { state: "on", attributes: { device_class: "window" } },
    "binary_sensor.wc_door": { state: "on", attributes: { device_class: "door" } },
    "cover.wc_shutter": { state: "open", attributes: { device_class: "shutter" } },
  },
  entities: {
    "binary_sensor.garage_contact": { device_id: "garage" }, "cover.garage": { device_id: "garage" },
    "binary_sensor.wc_door": { device_id: "wc" }, "cover.wc_shutter": { device_id: "wc" },
  },
});

test("A205: a room's door contacts, closed and open; a garage door's contact and windows don't count", () => {
  const hass = house();
  const ids = Object.keys(hass.states);
  const doors = roomDoors(hass, ids);
  assert.deepEqual(doors.sort(), ["binary_sensor.front_door", "binary_sensor.terrace_door", "binary_sensor.wc_door"]);
  assert.equal(doorsOpen(hass, doors), 2);
  hass.states["binary_sensor.terrace_door"].state = "off";
  hass.states["binary_sensor.wc_door"].state = "unavailable";
  assert.equal(doorsOpen(hass, doors), 0, "closed, and an unavailable contact says nothing");
});

test("A205: a hidden door contact does not count", () => {
  const hass = house();
  const doors = roomDoors(hass, Object.keys(hass.states), (id) => id !== "binary_sensor.terrace_door");
  assert.ok(!doors.includes("binary_sensor.terrace_door"));
  assert.deepEqual(roomDoors(hass, []), []);
});

test("A214: a door contact on the same device as a shutter gets no link, one next to a garage door does", () => {
  const hass = house();
  assert.equal(linkedCover(hass, "binary_sensor.wc_door"), null);
  assert.equal(linkedCover(hass, "binary_sensor.garage_contact"), "cover.garage");
});

test("A214: a group of door sensors (Magic Areas) drops out next to its own contacts, and stays when they are hidden", async () => {
  const { dedupeSensorGroups, isSensorGroup } = await import(LIB + "model.js");
  const hass = fakeHass({
    states: {
      "binary_sensor.wc_door_contact": { state: "on", attributes: { device_class: "door" } },
      "binary_sensor.magic_areas_aggregates_wc_aggregate_door": { state: "on", attributes: { device_class: "door", entity_id: ["binary_sensor.wc_door_contact"] } },
      "binary_sensor.kitchen_door": { state: "off", attributes: { device_class: "door" } },
    },
  });
  const agg = "binary_sensor.magic_areas_aggregates_wc_aggregate_door";
  assert.ok(isSensorGroup(hass, agg));
  assert.ok(!isSensorGroup(hass, "binary_sensor.kitchen_door"));
  assert.deepEqual(dedupeSensorGroups(hass, ["binary_sensor.wc_door_contact", agg, "binary_sensor.kitchen_door"]), ["binary_sensor.wc_door_contact", "binary_sensor.kitchen_door"]);
  assert.deepEqual(dedupeSensorGroups(hass, [agg, "binary_sensor.kitchen_door"]), [agg, "binary_sensor.kitchen_door"], "contact hidden: the group stands for it");
});

test("A214: a group of window contacts is no extra window next to its own contacts", async () => {
  const { windowsOf } = await import(LIB + "windows.js");
  const hass = fakeHass({
    states: {
      "binary_sensor.bath_window": { state: "on", attributes: { device_class: "window" } },
      "binary_sensor.bath_windows_group": { state: "on", attributes: { device_class: "window", entity_id: ["binary_sensor.bath_window"] } },
    },
  });
  assert.deepEqual(windowsOf(hass).map((w) => w.id), ["binary_sensor.bath_window"]);
  assert.deepEqual(windowsOf(hass, (id) => id !== "binary_sensor.bath_window").map((w) => w.id), ["binary_sensor.bath_windows_group"]);
});
