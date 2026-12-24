// Washers, dryers and dishwashers in a room: no pool pumps, and one machine seen twice shows once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { appliancesIn } = await import(LIB + "usage.js");

test("a pool's filter pump is no appliance; a machine from two integrations shows once", () => {
  const hass = fakeHass({
    areas: { kitchen: { area_id: "kitchen", name: "Kitchen" }, garden: { area_id: "garden", name: "Garden" } },
    devices: {
      hc: { id: "hc", area_id: "kitchen", name: "Dishwasher" },
      wd: { id: "wd", area_id: "kitchen", name: "Dishwasher" },
      pool: { id: "pool", area_id: "garden", name: "Pool", model: "Pool Manager" },
    },
    entities: {
      "sensor.dishwasher_betriebszustand": { device_id: "hc" },
      "sensor.dishwasher_programm_fortschritt": { device_id: "hc" },
      "sensor.dish_zustand": { device_id: "wd" },
      "sensor.dish_fortschritt": { device_id: "wd" },
      "sensor.dish_verbleibende_zeit": { device_id: "wd" },
      "sensor.dish_aktuelle_leistung": { device_id: "wd" },
      "sensor.pool_filter_pump_state": { device_id: "pool" },
      "sensor.pool_filter_pump_progress": { device_id: "pool" },
    },
    states: {
      "sensor.dishwasher_betriebszustand": "ready", "sensor.dishwasher_programm_fortschritt": "0",
      "sensor.dish_zustand": "off", "sensor.dish_fortschritt": "0", "sensor.dish_verbleibende_zeit": "0", "sensor.dish_aktuelle_leistung": "0",
      "sensor.pool_filter_pump_state": "on", "sensor.pool_filter_pump_progress": "50",
    },
  });
  assert.deepEqual(appliancesIn(hass, "kitchen").map((a) => a.dev), ["wd"], "the one that tells more");
  assert.deepEqual(appliancesIn(hass, "garden"), [], "no pool pump");
});

// #43: a machine's socket on a power strip. Only the machine's outlet folds into its popup; the
// other outlets stay tiles of their own, and a socket picked by hand wins.
const { plugLinks, linkedPlugEntities, plugEntityFor } = await import(LIB + "usage.js");

/** A printer in the office and a three-outlet strip with one meter for all of them. */
function printerHouse({ strip = {}, extraDevices = {}, extraEntities = {}, extraStates = {} } = {}) {
  return fakeHass({
    devices: {
      prn: { id: "prn", area_id: "office", name: "H2D", manufacturer: "Bambu Lab", model: "H2D" },
      strip: { id: "strip", area_id: "office", name: "3D printer power strip", manufacturer: "Eve Systems", model: "Eve Energy Strip", ...strip },
      ...extraDevices,
    },
    entities: {
      "sensor.h2d_print_status": { device_id: "prn" },
      "sensor.h2d_print_progress": { device_id: "prn" },
      "switch.strip_1": { device_id: "strip", name: "3D printer", original_name: "Eve Energy Strip 1" },
      "switch.strip_2": { device_id: "strip", name: "Dryer", original_name: "Eve Energy Strip 2" },
      "switch.strip_3": { device_id: "strip", name: "Free", original_name: "Eve Energy Strip 3" },
      "switch.strip_lock": { device_id: "strip", original_name: "Child lock", entity_category: "config" },
      "sensor.strip_power": { device_id: "strip" },
      "sensor.strip_energy": { device_id: "strip" },
      ...extraEntities,
    },
    states: {
      "sensor.h2d_print_status": "unavailable", "sensor.h2d_print_progress": "unavailable",
      "switch.strip_1": "off", "switch.strip_2": "on", "switch.strip_3": "off", "switch.strip_lock": "off",
      "sensor.strip_power": { state: "12", attributes: { device_class: "power" } },
      "sensor.strip_energy": { state: "3.2", attributes: { device_class: "energy" } },
      ...extraStates,
    },
  });
}

test("power strip: only the outlet named after the printer folds in, with the strip's meters", () => {
  const hass = printerHouse();
  const folded = linkedPlugEntities(hass);
  assert.deepEqual([...folded].sort(), ["sensor.strip_energy", "sensor.strip_power", "switch.strip_1"]);
  assert.ok(!folded.has("switch.strip_2") && !folded.has("switch.strip_3"), "the other outlets stay tiles");
  assert.equal(plugEntityFor(hass, "prn"), "switch.strip_1");
});

test("power strip with outlets named only by the integration: none folds in, the meter still shows usage", () => {
  const plain = Object.fromEntries([1, 2, 3].map((n) => [`switch.strip_${n}`, { device_id: "strip", original_name: `Eve Energy Strip ${n}` }]));
  const hass = printerHouse({ extraEntities: plain });
  assert.deepEqual([...linkedPlugEntities(hass)], []);
  assert.equal(plugEntityFor(hass, "prn"), "sensor.strip_power");
});

test("a socket that was called printer once but was renamed is not taken", () => {
  const hass = printerHouse({ strip: { name: "Eve Energy Strip printer", name_by_user: "Desk strip" } });
  assert.equal(plugLinks(hass).has("prn"), false);
  assert.equal(plugEntityFor(hass, "prn"), null);
});

test("a socket picked by hand beats the automatic one", () => {
  const hass = printerHouse({
    extraDevices: { lamp: { id: "lamp", area_id: "office", name: "Desk plug" } },
    extraEntities: { "switch.desk_plug": { device_id: "lamp" }, "sensor.desk_plug_power": { device_id: "lamp" } },
    extraStates: { "switch.desk_plug": "on", "sensor.desk_plug_power": { state: "3", attributes: { device_class: "power" } } },
  });
  // Another outlet of the strip: that one folds in, the printer outlet found by name goes back to the room.
  const pick = { prn: "switch.strip_3" };
  assert.equal(plugEntityFor(hass, "prn", pick), "switch.strip_3");
  assert.deepEqual([...linkedPlugEntities(hass, pick)].sort(), ["sensor.strip_energy", "sensor.strip_power", "switch.strip_3"]);
  // A plain socket picked by hand folds in as a whole, the strip stays out.
  const other = { prn: "switch.desk_plug" };
  assert.equal(plugEntityFor(hass, "prn", other), "switch.desk_plug");
  assert.deepEqual([...linkedPlugEntities(hass, other)].sort(), ["sensor.desk_plug_power", "switch.desk_plug"]);
  // A pick that is gone falls back to the automatic one.
  assert.equal(plugEntityFor(hass, "prn", { prn: "switch.gone" }), "switch.strip_1");
});

test("a plain socket (one switch) folds in as a whole, like before, and one in the printer's room comes first", () => {
  const hass = fakeHass({
    devices: {
      prn: { id: "prn", area_id: "office", name: "P1S", manufacturer: "Bambu Lab", model: "P1S" },
      far: { id: "far", area_id: "cellar", name: "Printer plug cellar" },
      plug: { id: "plug", area_id: "office", name: "Printer plug" },
    },
    entities: {
      "sensor.p1s_print_status": { device_id: "prn" },
      "switch.far": { device_id: "far" },
      "switch.plug": { device_id: "plug" },
      "sensor.plug_power": { device_id: "plug" },
      "sensor.plug_voltage": { device_id: "plug" },
      "switch.plug_led": { device_id: "plug", entity_category: "config" },
    },
    states: { "sensor.p1s_print_status": "idle", "switch.far": "on", "switch.plug": "on", "switch.plug_led": "on",
      "sensor.plug_power": { state: "8", attributes: { device_class: "power" } }, "sensor.plug_voltage": { state: "230", attributes: { device_class: "voltage" } } },
  });
  assert.equal(plugEntityFor(hass, "prn"), "switch.plug");
  assert.deepEqual([...linkedPlugEntities(hass)].sort(), ["sensor.plug_power", "sensor.plug_voltage", "switch.plug", "switch.plug_led"]);
});

// Last in this file: WashData's answer stays loaded for the module.
test("WashData on a power strip: only the outlet named after the machine folds in", async () => {
  const { loadPlugLinks } = await import(LIB + "usage.js");
  const hass = fakeHass({
    devices: {
      wm: { id: "wm", area_id: "bath", name: "Washing machine", config_entries: ["e1"] },
      strip: { id: "strip", area_id: "bath", name: "Bathroom strip" },
    },
    entities: {
      "switch.strip_1": { device_id: "strip", name: "Washing machine" },
      "switch.strip_2": { device_id: "strip", name: "Hair dryer" },
      "sensor.strip_power": { device_id: "strip" },
    },
    states: { "switch.strip_1": "on", "switch.strip_2": "off", "sensor.strip_power": { state: "400", attributes: { device_class: "power" } } },
  });
  hass.services = { ha_washdata: {} };
  hass.connection = { sendMessagePromise: async () => ({ devices: [{ entry_id: "e1", options: { power_sensor: "sensor.strip_power" } }] }) };
  await new Promise((done) => loadPlugLinks(hass, done));
  assert.equal(plugEntityFor(hass, "wm"), "switch.strip_1");
  assert.deepEqual([...linkedPlugEntities(hass)].sort(), ["sensor.strip_power", "switch.strip_1"]);
});

// #41: Home Connect NG (renaudallard/homeassistant_homeconnect) with a dishwasher and a washer. Every
// slot takes its own domain, whatever order the registry lists the entities in.
const { applianceText, applianceState, applianceSlots } = await import(LIB + "usage.js");
const { sensorsOf, readAppliance, doorOpen } = await import(LIB + "appliance.js");

const NOW = Date.now();
const iso = (min) => new Date(NOW + min * 60000).toISOString();
const OP = (s) => `BSH.Common.EnumType.OperationState.${s}`;

/** The dishwasher from the issue, the wrong twins first in the registry. */
function hcHouse(states = {}) {
  const dw = "dw";
  const ents = [
    "binary_sensor.spuler_door_state", "switch.spuler_power_state", "select.spuler_programm", "event.spuler_programm",
    "sensor.spuler_silence_on_demand_remaining_time", "binary_sensor.spuler_salt_nearly_empty", "binary_sensor.spuler_rinse_aid_nearly_empty",
    "sensor.spuler_operation_state", "sensor.spuler_aktives_programm", "sensor.spuler_programme_progress",
    "sensor.spuler_remaining_programme_time", "sensor.spuler_fertig_um", "sensor.spuler_programme_all_count_started",
    "sensor.spuler_learning_dishwasher_phase",
  ];
  return fakeHass({
    areas: { kitchen: { area_id: "kitchen", name: "Kitchen" } },
    devices: { [dw]: { id: dw, area_id: "kitchen", name: "Geschirrspüler", manufacturer: "Bosch" } },
    entities: Object.fromEntries(ents.map((id) => [id, { device_id: dw, platform: "homeconnect" }])),
    states: {
      "binary_sensor.spuler_door_state": "off", "switch.spuler_power_state": "on", "select.spuler_programm": "Eco 50", "event.spuler_programm": "unknown",
      "sensor.spuler_silence_on_demand_remaining_time": { state: "0", attributes: { unit_of_measurement: "s" } },
      "binary_sensor.spuler_salt_nearly_empty": "off", "binary_sensor.spuler_rinse_aid_nearly_empty": "off",
      "sensor.spuler_operation_state": { state: "Ready", attributes: { value: OP("Ready") } },
      "sensor.spuler_aktives_programm": "unknown", "sensor.spuler_programme_progress": "0",
      "sensor.spuler_remaining_programme_time": { state: "8760", attributes: { unit_of_measurement: "s" } },
      "sensor.spuler_fertig_um": { state: "unknown", attributes: { device_class: "timestamp" } },
      "sensor.spuler_programme_all_count_started": "663", "sensor.spuler_learning_dishwasher_phase": "off",
      ...states,
    },
  });
}

test("Home Connect NG: each slot from its own domain, never door, power switch, select/event program or quiet mode", () => {
  const hass = hcHouse();
  const s = sensorsOf(hass, "dw");
  assert.equal(s.state, "sensor.spuler_operation_state");
  assert.equal(s.program, "sensor.spuler_aktives_programm");
  assert.equal(s.progress, "sensor.spuler_programme_progress");
  assert.equal(s.remaining, "sensor.spuler_remaining_programme_time");
  assert.equal(s.end, "sensor.spuler_fertig_um");
  assert.equal(s.count, "sensor.spuler_programme_all_count_started");
  assert.equal(s.door, "binary_sensor.spuler_door_state");
  assert.equal(s.salt, "binary_sensor.spuler_salt_nearly_empty");
  assert.equal(s.phase, undefined, "the learning phase is no program phase");
  // The tile reads the same entities as the popup.
  const [a] = appliancesIn(hass, "kitchen");
  assert.equal(a.dev, "dw");
  for (const k of ["state", "program", "progress", "remaining", "end"]) assert.equal(a[k], s[k], k);
});

test("Home Connect NG: the same slots whatever order the registry has", () => {
  const hass = hcHouse();
  const rev = { ...hass, entities: Object.fromEntries(Object.entries(hass.entities).reverse()) };
  assert.deepEqual(sensorsOf(rev, "dw"), sensorsOf(hass, "dw"));
});

test("a program only from select when there is no sensor; a disabled entity is skipped", () => {
  const hass = hcHouse();
  delete hass.entities["sensor.spuler_aktives_programm"];
  hass.entities["sensor.spuler_operation_state"].disabled_by = "user";
  const s = applianceSlots(hass, ["dw"]);
  assert.equal(s.program, "select.spuler_programm");
  assert.equal(s.state, undefined);
});

test("the program by translation_key in any language", () => {
  const hass = hcHouse();
  delete hass.entities["sensor.spuler_aktives_programm"];
  hass.entities["sensor.lave_vaisselle_programme_actif"] = { entity_id: "sensor.lave_vaisselle_programme_actif", device_id: "dw", translation_key: "active_program" };
  assert.equal(applianceSlots(hass, ["dw"]).program, "sensor.lave_vaisselle_programme_actif");
});

test("the state in one spelling: attributes.value first, else spaces and dashes as _", () => {
  assert.equal(applianceState({ state: "Startverzögerung", attributes: { value: OP("DelayedStart") } }), "delayedstart");
  assert.equal(applianceState({ state: "Delayed start", attributes: {} }), "delayed_start");
  assert.equal(applianceState({ state: "running", attributes: {} }), "running");
  assert.equal(applianceState(undefined), "");
});

test("the run from the issue: ready, delayed start, run, finished; tile and popup agree", () => {
  const steps = [
    [{ "sensor.spuler_operation_state": { state: "Ready", attributes: { value: OP("Ready") } } }, "off", null],
    [{ "sensor.spuler_operation_state": { state: "Delayed start", attributes: {} }, "sensor.spuler_aktives_programm": "Auto 2" }, "later", "Starts later"],
    [{ "sensor.spuler_operation_state": { state: "Startverzögerung", attributes: { value: OP("DelayedStart") } }, "sensor.spuler_aktives_programm": "Auto 2" }, "later", "Starts later"],
    [{ "sensor.spuler_operation_state": { state: "Run", attributes: { value: OP("Run") } }, "sensor.spuler_aktives_programm": "Auto 2",
      "sensor.spuler_programme_progress": "40", "sensor.spuler_remaining_programme_time": { state: "5400", attributes: { unit_of_measurement: "s" } },
      "sensor.spuler_fertig_um": { state: iso(90), attributes: { device_class: "timestamp" } } }, "run", "Running · 40 % · 90 min left"],
    [{ "sensor.spuler_operation_state": { state: "Finished", attributes: { value: OP("Finished") } }, "sensor.spuler_programme_progress": "100",
      "sensor.spuler_remaining_programme_time": { state: "0", attributes: { unit_of_measurement: "s" } } }, "done", null],
  ];
  for (const [st, phase, text] of steps) {
    const hass = hcHouse(st);
    const r = readAppliance(hass, sensorsOf(hass, "dw"));
    assert.equal(r.phase, phase, JSON.stringify(st));
    const [a] = appliancesIn(hass, "kitchen");
    assert.equal(applianceText(hass, a), text);
    if (phase === "run") {
      assert.equal(r.program, "Auto 2");
      assert.equal(Math.round(r.left), 90);
    }
  }
});

test("a remaining time that is a moment counts like the end; no remaining time falls back to the end", () => {
  const hass = hcHouse({
    "sensor.spuler_operation_state": { state: "Run", attributes: { value: OP("Run") } },
    "sensor.spuler_remaining_programme_time": { state: iso(30), attributes: { device_class: "timestamp" } },
  });
  assert.equal(Math.round(readAppliance(hass, sensorsOf(hass, "dw")).left), 30);
  const h2 = hcHouse({
    "sensor.spuler_operation_state": { state: "Run", attributes: { value: OP("Run") } },
    "sensor.spuler_remaining_programme_time": { state: "unknown", attributes: { unit_of_measurement: "s" } },
    "sensor.spuler_fertig_um": { state: iso(45), attributes: { device_class: "timestamp" } },
  });
  assert.equal(Math.round(readAppliance(h2, sensorsOf(h2, "dw")).left), 45);
});

test("an open door: binary_sensor on, or a sensor that says open", () => {
  const hass = fakeHass({ states: { "binary_sensor.w_door_state": "on", "binary_sensor.d_door": "off", "sensor.x_tur": "Offen", "sensor.y_door": "closed" } });
  assert.equal(doorOpen(hass, "binary_sensor.w_door_state"), true);
  assert.equal(doorOpen(hass, "binary_sensor.d_door"), false);
  assert.equal(doorOpen(hass, "sensor.x_tur"), true);
  assert.equal(doorOpen(hass, "sensor.y_door"), false);
  assert.equal(doorOpen(hass, undefined), false);
});

test("the washer: process phase, door state and remaining time as before", () => {
  const hass = fakeHass({
    areas: { bath: { area_id: "bath", name: "Bath" } },
    devices: { wm: { id: "wm", area_id: "bath", name: "Waschmaschine" } },
    entities: Object.fromEntries(["select.wm_power_state", "binary_sensor.wm_door_open", "binary_sensor.wm_door_state", "sensor.wm_operation_state",
      "sensor.wm_process_phase", "sensor.wm_programme_progress", "sensor.wm_remaining_programme_time"].map((id) => [id, { device_id: "wm" }])),
    states: {
      "select.wm_power_state": "On", "binary_sensor.wm_door_open": "off", "binary_sensor.wm_door_state": "on",
      "sensor.wm_operation_state": { state: "Pause", attributes: { value: OP("Pause") } }, "sensor.wm_process_phase": "Spülen",
      "sensor.wm_programme_progress": "60", "sensor.wm_remaining_programme_time": { state: "1200", attributes: { unit_of_measurement: "s" } },
    },
  });
  const s = sensorsOf(hass, "wm");
  assert.equal(s.state, "sensor.wm_operation_state");
  assert.equal(s.door, "binary_sensor.wm_door_state");
  assert.equal(s.phase, "sensor.wm_process_phase");
  assert.ok(doorOpen(hass, s.door));
  const r = readAppliance(hass, s);
  assert.equal(r.phase, "pause");
  assert.equal(r.step, "Spülen");
  assert.equal(applianceText(hass, appliancesIn(hass, "bath")[0]), "Paused · 60 % · 20 min left");
});

test("WashData as before: zustand, fortschritt, verbleibende_zeit in minutes", () => {
  const hass = fakeHass({
    areas: { bath: { area_id: "bath", name: "Bath" } },
    devices: { wd: { id: "wd", area_id: "bath", name: "Trockner" } },
    entities: Object.fromEntries(["sensor.tr_zustand", "sensor.tr_fortschritt", "sensor.tr_verbleibende_zeit", "sensor.tr_aktuelle_leistung", "button.tr_als_entladen_markieren"]
      .map((id) => [id, { device_id: "wd" }])),
    states: {
      "sensor.tr_zustand": "running", "sensor.tr_fortschritt": "25", "sensor.tr_verbleibende_zeit": { state: "75", attributes: { unit_of_measurement: "min" } },
      "sensor.tr_aktuelle_leistung": { state: "800", attributes: { unit_of_measurement: "W" } }, "button.tr_als_entladen_markieren": "unknown",
    },
  });
  const [a] = appliancesIn(hass, "bath");
  assert.equal(a.state, "sensor.tr_zustand");
  assert.equal(a.power, "sensor.tr_aktuelle_leistung");
  assert.equal(sensorsOf(hass, "wd").unload, "button.tr_als_entladen_markieren");
  assert.equal(applianceText(hass, a), "Running · 25 % · 75 min left");
  assert.equal(readAppliance(hass, sensorsOf(hass, "wd")).power, 800);
});

// ---- a 3D printer is no appliance (#43): Bambu Lab with English entity ids has "…_print_status"
const { runningAppliances } = await import(LIB + "usage.js");
const { printerOf, runningPrinters } = await import(LIB + "printer.js");

function printerAndWasher(prefix, ids) {
  const entities = Object.fromEntries(ids.map((s) => [`${s.split(".")[0]}.${prefix}_${s.split(".")[1]}`, { device_id: "prn", platform: "bambu_lab" }]));
  Object.assign(entities, Object.fromEntries(["sensor.wm_zustand", "sensor.wm_fortschritt", "sensor.wm_verbleibende_zeit"].map((id) => [id, { device_id: "wm" }])));
  const states = Object.fromEntries(Object.keys(entities).map((id) => [id, "unknown"]));
  return fakeHass({
    areas: { office: { area_id: "office", name: "Office" } },
    devices: { prn: { id: "prn", area_id: "office", name: "H2D", model: "H2D", manufacturer: "Bambu Lab" }, wm: { id: "wm", area_id: "office", name: "Washer" } },
    entities,
    states: { ...states, "sensor.wm_zustand": "running", "sensor.wm_fortschritt": "40", "sensor.wm_verbleibende_zeit": "30" },
  });
}
const EN_IDS = ["sensor.print_status", "sensor.print_progress", "sensor.remaining_time", "sensor.end_time", "sensor.start_time", "sensor.current_stage", "sensor.current_layer", "sensor.task_name", "light.chamber_light", "button.pause"];
const DE_IDS = ["sensor.druckstatus", "sensor.druckfortschritt", "sensor.verbleibende_zeit", "sensor.endzeit", "sensor.startzeit", "sensor.aktueller_arbeitsschritt", "sensor.aktuelle_schicht", "sensor.name_der_aufgabe", "light.druckraumbeleuchtung", "button.druckvorgang_anhalten"];

test("a 3D printer with English entity ids is a printer, not also an appliance (#43)", () => {
  const hass = printerAndWasher("h2d", EN_IDS);
  hass.states["sensor.h2d_print_status"].state = "running";
  hass.states["sensor.h2d_print_progress"].state = "15";
  hass.states["sensor.h2d_remaining_time"].state = "85";
  assert.deepEqual(appliancesIn(hass, "office").map((a) => a.dev), ["wm"], "only the washer is an appliance");
  assert.deepEqual(runningAppliances(hass).map((a) => a.dev), ["wm"]);
  assert.equal(printerOf(hass, "prn").status, "sensor.h2d_print_status");
  assert.deepEqual(runningPrinters(hass).map((p) => p.dev), ["prn"]);
  // A print status never fills an appliance's state slot.
  assert.equal(applianceSlots(hass, ["prn"]).state, undefined);
});

test("a 3D printer with German entity ids is no appliance either; the washer stays (#43)", () => {
  const hass = printerAndWasher("h2d", DE_IDS);
  hass.states["sensor.h2d_druckstatus"].state = "running";
  hass.states["sensor.h2d_druckfortschritt"].state = "15";
  assert.deepEqual(appliancesIn(hass, "office").map((a) => a.dev), ["wm"]);
  assert.equal(applianceText(hass, appliancesIn(hass, "office")[0]), "Running · 40 % · 30 min left");
  assert.deepEqual(runningPrinters(hass).map((p) => p.dev), ["prn"]);
});

// In a big home the machines are looked for once for the whole house, not once per room (A71).
test("machines come out the same from the device index as from the whole registry", async () => {
  const { meterOf } = await import(LIB + "usage.js");
  const { memoBox, devIndex } = await import(LIB + "util.js");
  const hass = printerAndWasher("h2d", DE_IDS);
  hass.states["sensor.wm_zustand"].state = "running";
  const idx = devIndex(hass);
  assert.deepEqual(appliancesIn(hass, "office", idx), appliancesIn(hass, "office"));
  assert.deepEqual(runningAppliances(hass, idx), runningAppliances(hass));
  assert.deepEqual(runningAppliances(hass, idx).map((a) => a.dev), ["wm"]);
  // The same through the panel's memo, which is what the screens use.
  const ctx = { hass, _memo: memoBox(), settings: { s: {} } };
  const { roomAppliances, nowRunning } = await import(LIB + "usage.js");
  assert.deepEqual(roomAppliances(ctx, "office"), appliancesIn(hass, "office"));
  assert.deepEqual(nowRunning(ctx), runningAppliances(hass));
  assert.deepEqual(meterOf(ctx, "sensor.wm_zustand"), { power: null, energy: null });
});

test("a washer and a dishwasher with English '…_status' ids are still appliances (#43)", () => {
  const hass = fakeHass({
    areas: { bath: { area_id: "bath", name: "Bath" }, kitchen: { area_id: "kitchen", name: "Kitchen" } },
    devices: { wm: { id: "wm", area_id: "bath", name: "Washing machine" }, dw: { id: "dw", area_id: "kitchen", name: "Dishwasher" } },
    entities: {
      "sensor.washer_status": { device_id: "wm" }, "sensor.washer_progress": { device_id: "wm" }, "sensor.washer_remaining_time": { device_id: "wm" },
      "sensor.dishwasher_operation_state": { device_id: "dw" }, "sensor.dishwasher_program_progress": { device_id: "dw" },
    },
    states: {
      "sensor.washer_status": "running", "sensor.washer_progress": "50", "sensor.washer_remaining_time": "20",
      "sensor.dishwasher_operation_state": "run", "sensor.dishwasher_program_progress": "10",
    },
  });
  assert.equal(appliancesIn(hass, "bath")[0].state, "sensor.washer_status");
  assert.equal(appliancesIn(hass, "kitchen")[0].state, "sensor.dishwasher_operation_state");
  assert.deepEqual(runningAppliances(hass).map((a) => a.dev).sort(), ["dw", "wm"]);
});

// #41: delayed start from the popup (Home Connect NG). The dishwasher has a start-in clock, the washer a
// finish-in clock; both are started with the start button once the clock is set.
const { delayKind, delayStep, delayMax, delayPlan, delayedTimes, programMinutes, hms, hmsSeconds, DELAY_STEP } = await import(LIB + "appliance.js");

/** The dishwasher from hcHouse plus the start-in clock, the start button and remote start. */
function dwDelay(states = {}, platform = "homeconnect") {
  const hass = hcHouse({
    "time.spuler_start_in_relative": "00:00:00", "button.spuler_programm_starten": "unknown",
    "binary_sensor.spuler_remote_control_start_allowed": "on", ...states,
  });
  for (const id of ["time.spuler_start_in_relative", "button.spuler_programm_starten", "binary_sensor.spuler_remote_control_start_allowed"]) {
    hass.entities[id] = { entity_id: id, device_id: "dw", platform };
  }
  return hass;
}

/** A Home Connect washer: finish-in clock on the program's length while ready, remote start unavailable. */
function washer(states = {}) {
  const ids = ["sensor.wm_operation_state", "sensor.wm_programme_progress", "sensor.wm_remaining_programme_time",
    "time.wm_finish_in_relative", "button.wm_start_programme", "binary_sensor.wm_remote_control_start_allowed", "sensor.wm_estimated_total_programme_time"];
  return fakeHass({
    areas: { bath: { area_id: "bath", name: "Bath" } },
    devices: { wm: { id: "wm", area_id: "bath", name: "Waschmaschine" } },
    entities: Object.fromEntries(ids.map((id) => [id, { device_id: "wm", platform: "homeconnect", ...(id.startsWith("button.") ? { translation_key: "start_program" } : {}) }])),
    states: {
      "sensor.wm_operation_state": { state: "Ready", attributes: { value: OP("Ready") } }, "sensor.wm_programme_progress": "0",
      "sensor.wm_remaining_programme_time": "unknown", "time.wm_finish_in_relative": "03:46:00", "button.wm_start_programme": "unknown",
      "binary_sensor.wm_remote_control_start_allowed": "unavailable",
      "sensor.wm_estimated_total_programme_time": { state: "13560", attributes: { unit_of_measurement: "s" } },
      ...states,
    },
  });
}

test("delayed start: the Home Connect slots are found, on another platform not", () => {
  const s = sensorsOf(dwDelay(), "dw");
  assert.equal(s.startin, "time.spuler_start_in_relative");
  assert.equal(s.startbtn, "button.spuler_programm_starten");
  assert.equal(s.remote, "binary_sensor.spuler_remote_control_start_allowed");
  assert.equal(s.finishin, undefined);
  const other = sensorsOf(dwDelay({}, "other"), "dw");
  for (const k of ["startin", "startbtn", "remote"]) assert.equal(other[k], undefined, k);
  assert.equal(delayKind(dwDelay({}, "other"), other), null);
  const w = sensorsOf(washer(), "wm");
  assert.equal(w.finishin, "time.wm_finish_in_relative");
  assert.equal(w.startbtn, "button.wm_start_programme", "by its translation_key");
  assert.equal(w.progtime, "sensor.wm_estimated_total_programme_time");
});

test("delayed start: only when ready, with a start button that is there and remote start not off", () => {
  const kind = (st) => { const hass = dwDelay(st); return delayKind(hass, sensorsOf(hass, "dw")); };
  assert.equal(kind(), "start");
  assert.equal(kind({ "binary_sensor.spuler_remote_control_start_allowed": "off" }), null, "remote start off");
  assert.equal(kind({ "binary_sensor.spuler_remote_control_start_allowed": "unavailable" }), "start", "remote start unavailable");
  assert.equal(kind({ "button.spuler_programm_starten": "unavailable" }), null, "start button unavailable");
  assert.equal(kind({ "sensor.spuler_operation_state": { state: "Run", attributes: { value: OP("Run") } } }), null, "running");
  const hass = dwDelay();
  const s = sensorsOf(hass, "dw");
  delete s.remote;
  assert.equal(delayKind(hass, s), "start", "no remote start sensor at all");
  delete s.startbtn;
  assert.equal(delayKind(hass, s), null, "no start button");
  const w = washer();
  assert.equal(delayKind(w, sensorsOf(w, "wm")), "finish", "washer: remote start unavailable, starts anyway");
  const w2 = washer({ "binary_sensor.wm_remote_control_start_allowed": "off" });
  assert.equal(delayKind(w2, sensorsOf(w2, "wm")), null);
  const w3 = washer({ "button.wm_start_programme": "unavailable" });
  assert.equal(delayKind(w3, sensorsOf(w3, "wm")), null);
});

test("delayed start: 30-minute steps up to a day, the finish clock never under the program", () => {
  assert.equal(DELAY_STEP, 30);
  assert.equal(delayStep(60, 1), 90);
  assert.equal(delayStep(60, -1), 30);
  assert.equal(delayStep(30, -1), 30, "not under one step");
  assert.equal(delayStep(45, 1), 60, "back onto the steps");
  assert.equal(delayStep(1440, 1), 1440, "a day at most");
  assert.equal(delayMax("start", 146), 1440);
  assert.equal(delayMax("finish", 226), 1200, "a day minus the program, in whole steps");
  assert.equal(delayStep(1200, 1, 1200), 1200);
  assert.equal(delayMax("finish", null), 0);
  const now = Date.parse("2026-11-30T20:00:00Z");
  const d = delayPlan("start", 90, 146, now);
  assert.equal(d.value, "01:30:00");
  assert.equal(d.startAt.toISOString(), "2026-11-30T21:30:00.000Z");
  assert.equal(d.doneAt.toISOString(), "2026-11-30T23:56:00.000Z");
  const f = delayPlan("finish", 60, 226, now);
  assert.equal(f.value, "04:46:00", "program plus delay");
  assert.equal(f.doneAt.toISOString(), "2026-12-01T00:46:00.000Z");
  assert.equal(delayPlan("start", 1440, 100, now).value, "23:59:59", "the clock holds a second short of a day");
  assert.equal(hms(3725), "01:02:05");
  assert.equal(hmsSeconds("00:09:00"), 540);
  assert.equal(hmsSeconds("unknown"), null);
});

test("delayed start: while it waits, when it starts and is done (last update plus clock)", () => {
  const lu = "2026-11-28T23:52:24.000Z";
  const hass = dwDelay({
    "sensor.spuler_operation_state": { state: "Delayed start", attributes: { value: OP("DelayedStart") } },
    "time.spuler_start_in_relative": { state: "00:09:00", last_updated: lu },
  });
  const s = sensorsOf(hass, "dw");
  assert.equal(readAppliance(hass, s).phase, "later");
  assert.equal(programMinutes(hass, s), 146, "the dishwasher's time left is the program while it waits");
  const w = delayedTimes(hass, s);
  assert.equal(w.startAt.toISOString(), "2026-11-29T00:01:24.000Z");
  assert.equal(w.doneAt.toISOString(), "2026-11-29T02:27:24.000Z", "start plus the program, not fertig_um");
  // The washer: clock = program plus wait; start = last update plus wait, done = last update plus clock.
  const wm = washer({
    "sensor.wm_operation_state": { state: "Delayed start", attributes: { value: OP("DelayedStart") } },
    "time.wm_finish_in_relative": { state: "04:46:00", last_updated: lu }, "button.wm_start_programme": "unavailable",
  });
  const ws = delayedTimes(wm, sensorsOf(wm, "wm"));
  assert.equal(ws.startAt.toISOString(), "2026-11-29T00:52:24.000Z");
  assert.equal(ws.doneAt.toISOString(), "2026-11-29T04:38:24.000Z");
  // No clock set: nothing to tell.
  assert.deepEqual(delayedTimes(dwDelay(), sensorsOf(dwDelay(), "dw")), { startAt: null, doneAt: null });
});

// --- A152 (#102): what the appliances chip says -------------------------------------------------
test("A152: a machine waiting to be emptied is named before one that merely runs (#102)", async () => {
  const { applianceChip } = await import(LIB + "appliance.js");
  const m = (name, phase) => ({ name, phase });

  // Nothing at all: no chip on Home, and nothing to say.
  assert.deepEqual(applianceChip([]), { text: "–", show: false });
  assert.deepEqual(applianceChip(null), { text: "–", show: false });
  // Machines there, all quiet: the chip stays off Home (edit mode shows it anyway).
  assert.equal(applianceChip([m("Washer", "off"), m("Dryer", "ready")]).show, false);
  assert.equal(applianceChip([m("Washer", "off")]).text, "Nothing running");

  // One running: its name.
  let c = applianceChip([m("Washer", "run"), m("Dryer", "off")]);
  assert.deepEqual([c.text, c.show, c.active], ["Washer running", true, true]);
  // A paused machine still counts as running — it is not done.
  assert.equal(applianceChip([m("Washer", "pause")]).text, "Washer running");
  // Two or more: the count, because two names do not fit a chip.
  assert.equal(applianceChip([m("Washer", "run"), m("Dryer", "run")]).text, "2 running");

  // Done beats running: nobody needs reminding that the washer is washing, a full dryer is forgotten.
  c = applianceChip([m("Washer", "run"), m("Dryer", "done")]);
  assert.deepEqual([c.text, c.alert, c.active], ["Dryer is done", true, undefined]);
  assert.equal(applianceChip([m("Washer", "done"), m("Dryer", "done")]).text, "2 done");
  // A machine waiting for a delayed start is neither: it says nothing yet.
  assert.equal(applianceChip([m("Washer", "later")]).show, false);
});

// #43, HA 2026.12: homekit_controller splits the strip into one device per outlet (service-id identifiers),
// the meters stay on the strip (accessory-id). A second accessory behind the same bridge must not be pulled in.
function splitStripHouse() {
  const acc = ["homekit_controller:accessory-id", "AA:BB:aid:5"];
  const out = (n) => ({ id: `out${n}`, area_id: "office", name: `Outlet ${n}`, identifiers: [["homekit_controller:service-id", `AA:BB:aid:5:iid:${10 + n}`]], config_entries: ["hk"] });
  return fakeHass({
    devices: {
      prn: { id: "prn", area_id: "office", name: "P1S", manufacturer: "Bambu Lab", model: "P1S" },
      strip: { id: "strip", area_id: "office", name: "3D printer power strip", manufacturer: "Eve Systems", model: "Eve Energy Strip", identifiers: [acc], config_entries: ["hk"] },
      out1: out(1), out2: out(2), out3: out(3),
      lamp: { id: "lamp", name: "Other accessory", identifiers: [["homekit_controller:service-id", "AA:BB:aid:9:iid:11"]], config_entries: ["hk"] },
    },
    entities: {
      "sensor.p1s_print_status": { device_id: "prn", platform: "bambu_lab" },
      "switch.out_1": { device_id: "out1", name: "3D printer" },
      "switch.out_2": { device_id: "out2", name: "Dryer" },
      "switch.out_3": { device_id: "out3", name: "Free" },
      "switch.lamp": { device_id: "lamp", name: "3D printer lamp" },
      "sensor.strip_power": { device_id: "strip" },
      "sensor.strip_energy": { device_id: "strip" },
    },
    states: {
      "sensor.p1s_print_status": "idle",
      "switch.out_1": "off", "switch.out_2": "on", "switch.out_3": "off", "switch.lamp": "on",
      "sensor.strip_power": { state: "12", attributes: { device_class: "power" } },
      "sensor.strip_energy": { state: "3.2", attributes: { device_class: "energy" } },
    },
  });
}

test("HA 2026.12 split strip: the printer's outlet folds in with the strip's meters, nothing from another accessory", async () => {
  const { hkOutlets, hkStrip } = await import(LIB + "usage.js");
  const hass = splitStripHouse();
  assert.deepEqual(hkOutlets(hass, "strip").sort(), ["out1", "out2", "out3"]);
  assert.equal(hkStrip(hass, "out2"), "strip");
  assert.equal(hkStrip(hass, "lamp"), null, "another accessory has no strip here");
  const folded = linkedPlugEntities(hass);
  assert.deepEqual([...folded].sort(), ["sensor.strip_energy", "sensor.strip_power", "switch.out_1"]);
  assert.equal(plugEntityFor(hass, "prn"), "switch.out_1");
  assert.ok(!folded.has("switch.lamp"));
});

test("HA 2026.12 split strip, outlet picked by hand: the switch plus the strip's power", () => {
  const hass = splitStripHouse();
  const link = plugLinks(hass, { prn: "switch.out_3" }).get("prn");
  assert.equal(link.switch, "switch.out_3");
  assert.deepEqual([...link.sensors].sort(), ["sensor.strip_energy", "sensor.strip_power"]);
});

// --- A209 (#102): hidden machines stay out, and the chip can stay on Home -------------------------
test("A209: a machine whose state sensor is hidden, in HausPanel or in Home Assistant, no longer counts; the other stays", async () => {
  const { houseAppliances } = await import(LIB + "usage.js");
  const { hideMatcher } = await import(LIB + "model.js");
  const twin = () => fakeHass({
    areas: { kitchen: { area_id: "kitchen", name: "Kitchen" } },
    devices: { hc: { id: "hc", area_id: "kitchen", name: "Dishwasher" }, wd: { id: "wd", area_id: "kitchen", name: "Spülmaschine WashData" } },
    entities: {
      "sensor.dishwasher_operation_state": { device_id: "hc", platform: "home_connect" }, "sensor.dishwasher_program_progress": { device_id: "hc", platform: "home_connect" },
      "sensor.wd_state": { device_id: "wd", platform: "ha_washdata" }, "sensor.wd_progress": { device_id: "wd", platform: "ha_washdata" },
    },
    states: { "sensor.dishwasher_operation_state": "run", "sensor.dishwasher_program_progress": "40", "sensor.wd_state": "running", "sensor.wd_progress": "40" },
  });
  let hass = twin();
  assert.deepEqual(runningAppliances(hass).map((a) => a.dev).sort(), ["hc", "wd"], "seen twice under two names");
  const rule = hideMatcher(hass, { platforms: ["home_connect"] });
  assert.deepEqual(runningAppliances(hass, undefined, rule).map((a) => a.dev), ["wd"]);
  assert.deepEqual(houseAppliances(hass, undefined, rule).map((a) => a.dev), ["wd"]);
  assert.deepEqual(runningAppliances(hass, undefined, hideMatcher(hass, { entities: ["sensor.wd_state"] })).map((a) => a.dev), ["hc"]);
  hass = twin();
  hass.entities["sensor.wd_state"].hidden = true;
  assert.deepEqual(runningAppliances(hass).map((a) => a.dev), ["hc"], "hidden in Home Assistant");
});

test("A209: set to stay, the chip is on Home with Nothing running, not highlighted", async () => {
  const { applianceChip } = await import(LIB + "appliance.js");
  const quiet = [{ name: "Washer", phase: "off" }];
  assert.equal(applianceChip(quiet).show, false);
  const c = applianceChip(quiet, true);
  assert.deepEqual([c.text, c.show, !!c.active, !!c.alert], ["Nothing running", true, false, false]);
  assert.equal(applianceChip([], true).show, false, "no machine at all: still no chip");
  assert.equal(applianceChip([{ name: "Washer", phase: "run" }], true).active, true);
});

// --- A222 (#153): Samsung over LocalThings, read by translation_key -----------------------------
test("A222: a Samsung washer from LocalThings: state, program, time left, finish, progress and door by their keys", async () => {
  const { readAppliance } = await import(LIB + "appliance.js");
  const e = (key, platform = "localthings") => ({ device_id: "sw", platform, translation_key: key });
  const house = (platform) => fakeHass({
    areas: { bath: { area_id: "bath", name: "Bath" } },
    devices: { sw: { id: "sw", area_id: "bath", name: "Waschmaschine" } },
    entities: {
      "sensor.waschmaschine_maschinenstatus": e("machine_state", platform), "sensor.waschmaschine_jobstatus": e("job_beginning_status", platform),
      "sensor.waschmaschine_restzeit": e("wash_remaining_minutes", platform), "sensor.waschmaschine_fortschritt_prozent": e("wash_progress_percentage", platform),
      "sensor.waschmaschine_endet": e("finish_time", platform), "select.waschmaschine_waschprogramm": e("washer_cycle_table_00", platform),
      "binary_sensor.waschmaschine_klappe": e("door_open", platform),
    },
    states: {
      "sensor.waschmaschine_maschinenstatus": "active", "sensor.waschmaschine_jobstatus": "wash",
      "sensor.waschmaschine_restzeit": { state: "42", attributes: { unit_of_measurement: "min" } }, "sensor.waschmaschine_fortschritt_prozent": "35",
      "sensor.waschmaschine_endet": "2026-12-07T12:00:00Z", "select.waschmaschine_waschprogramm": "cotton", "binary_sensor.waschmaschine_klappe": "off",
    },
  });
  const hass = house("localthings");
  const [a] = appliancesIn(hass, "bath");
  assert.equal(a.state, "sensor.waschmaschine_maschinenstatus");
  assert.equal(a.program, "select.waschmaschine_waschprogramm");
  assert.equal(a.remaining, "sensor.waschmaschine_restzeit");
  assert.equal(a.progress, "sensor.waschmaschine_fortschritt_prozent");
  assert.equal(a.end, "sensor.waschmaschine_endet");
  assert.equal(a.door, "binary_sensor.waschmaschine_klappe");
  const r = readAppliance(hass, a);
  assert.equal(r.phase, "run");
  assert.equal(r.left, 42);
  hass.states["sensor.waschmaschine_maschinenstatus"].state = "pause";
  assert.equal(readAppliance(hass, a).phase, "pause");
  hass.states["sensor.waschmaschine_maschinenstatus"].state = "idle";
  assert.equal(readAppliance(hass, a).phase, "off");
  assert.deepEqual(runningAppliances(hass).map((x) => x.dev), []);
});

// --- A242 (#167): Home Connect Direct (homeconnect_ws), keys with the domain in front ------------
test("A242: a washer from Home Connect Direct runs, is done and is off by its prefixed keys; Home Connect unchanged", async () => {
  const { readAppliance } = await import(LIB + "appliance.js");
  const e = (key) => ({ device_id: "hw", platform: "homeconnect_ws", translation_key: key });
  const hass = fakeHass({
    areas: { bath: { area_id: "bath", name: "Bath" } },
    devices: { hw: { id: "hw", area_id: "bath", name: "Waschmaschine" } },
    entities: {
      "sensor.wm_betrieb": e("sensor_operation_state"), "sensor.wm_programm_aktiv": e("sensor_active_program"),
      "sensor.wm_rest": e("sensor_remaining_program_time"), "sensor.wm_fortschr": e("sensor_program_progress"),
      "binary_sensor.wm_klappe": e("binary_sensor_door_state"), "sensor.wm_zaehler": e("sensor_count_started"),
    },
    states: {
      "sensor.wm_betrieb": "run", "sensor.wm_programm_aktiv": "Baumwolle", "sensor.wm_rest": { state: "2520", attributes: { unit_of_measurement: "s" } },
      "sensor.wm_fortschr": "35", "binary_sensor.wm_klappe": "off", "sensor.wm_zaehler": "812",
    },
  });
  const [a] = appliancesIn(hass, "bath");
  assert.ok(a, "the machine is found by its key alone");
  assert.equal(a.state, "sensor.wm_betrieb");
  assert.equal(a.program, "sensor.wm_programm_aktiv");
  assert.equal(a.remaining, "sensor.wm_rest");
  assert.equal(a.progress, "sensor.wm_fortschr");
  assert.equal(a.door, "binary_sensor.wm_klappe");
  const r = readAppliance(hass, a);
  assert.equal(r.phase, "run");
  assert.equal(r.left, 42);
  hass.states["sensor.wm_betrieb"].state = "finished";
  assert.equal(readAppliance(hass, a).phase, "done");
  hass.states["sensor.wm_betrieb"].state = "inactive";
  assert.equal(readAppliance(hass, a).phase, "off");
});

test("A300: a Miele washer is found by its status sensor, which has no ending; an oven is not (#212)", () => {
  const e = (dev, key) => ({ device_id: dev, platform: "miele", translation_key: key });
  const hass = fakeHass({
    areas: { bath: { area_id: "bath", name: "Bath" }, kitchen: { area_id: "kitchen", name: "Kitchen" } },
    devices: { w: { id: "w", area_id: "bath", name: "Waschmaschine", model: "Washing machine" }, o: { id: "o", area_id: "kitchen", name: "Herd oben", model: "Oven" } },
    entities: {
      "sensor.waschmaschine": e("w", "status"), "sensor.waschmaschine_programm": e("w", "program_id"), "sensor.waschmaschine_restzeit": e("w", "remaining_time"),
      "sensor.waschmaschine_ende": e("w", "finish"), "sensor.waschmaschine_programmphase": e("w", "program_phase"),
      "sensor.herd_oben": e("o", "status"), "sensor.herd_oben_restzeit": e("o", "remaining_time"),
    },
    states: {
      "sensor.waschmaschine": "in_use", "sensor.waschmaschine_programm": "cottons", "sensor.waschmaschine_restzeit": { state: "42", attributes: { unit_of_measurement: "min" } },
      "sensor.waschmaschine_ende": "unknown", "sensor.waschmaschine_programmphase": "rinse",
      "sensor.herd_oben": "in_use", "sensor.herd_oben_restzeit": { state: "10", attributes: { unit_of_measurement: "min" } },
    },
  });
  const [a] = appliancesIn(hass, "bath");
  assert.equal(a.state, "sensor.waschmaschine");
  assert.equal(a.program, "sensor.waschmaschine_programm");
  assert.equal(a.end, "sensor.waschmaschine_ende");
  assert.equal(readAppliance(hass, a).left, 42);
  assert.match(applianceText(hass, a), /42/);
  assert.equal(appliancesIn(hass, "kitchen").length, 0);
  assert.equal(runningAppliances(hass).length, 1);
  const phase = (s) => { hass.states["sensor.waschmaschine"].state = s; return readAppliance(hass, a).phase; };
  assert.deepEqual(["in_use", "pause", "rinse_hold", "program_interrupted", "program_ended", "waiting_to_start", "programmed", "off", "idle"].map(phase),
    ["run", "pause", "pause", "pause", "done", "later", "later", "off", "off"]);
  // Another integration's "status" key says nothing.
  hass.entities["sensor.waschmaschine"].platform = "other";
  assert.equal(appliancesIn(hass, "bath").length, 0);
});
