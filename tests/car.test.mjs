// Cars: which devices count as one, and how a Volkswagen is read without a device tracker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { carDevices, carSlots, carOpenings, chargeMinutes, isVwCar, carText } = await import(LIB + "car.js");

const km = (v) => ({ state: String(v), attributes: { unit_of_measurement: "km", device_class: "distance" } });
const pct = (v) => ({ state: String(v), attributes: { unit_of_measurement: "%" } });
const bin = (state, device_class) => ({ state, attributes: { device_class } });

/**
 * A Volkswagen as the volkswagen_connect integration builds it: no device tracker, no lock and no
 * climate entity, entity ids in whatever language Home Assistant was set up in (here German), and
 * the meaning carried by the translation key.
 */
const vw = ({ platform = "volkswagen_connect", open = {}, locked = "off", extra = {} } = {}) => {
  const ents = {
    "sensor.passat_batterieladestand": ["soc", pct(62)],
    "sensor.passat_tankfullstand": ["fuel_level_current_level", pct(45)],
    "sensor.passat_reichweite_gesamt": ["cruising_range_combined", km(520)],
    "sensor.passat_reichweite_sekundar": ["cruising_range_secondary_engine", km(48)],
    "sensor.passat_reichweite_primar": ["cruising_range_primary_engine", km(472)],
    "sensor.passat_ladezustand": ["charging_state", { state: "charging", attributes: {} }],
    "sensor.passat_verbleibende_ladezeit": ["charge_time_remaining", { state: "65535", attributes: { unit_of_measurement: "min" } }],
    "sensor.passat_kilometerstand": ["odometer", km(31400)],
    "sensor.passat_inspektion_fallig_in_tage": ["inspection_due_days", { state: "210", attributes: {} }],
    "binary_sensor.passat_verriegelt": ["locked", bin(locked, "lock")],
    "binary_sensor.passat_tur_vorne_links": ["open_state_front_left_door", bin(open.door || "off", "door")],
    "binary_sensor.passat_fenster_vorne_links": ["state_front_left_door_window_lifter", bin(open.window || "off", "window")],
    "binary_sensor.passat_offen": ["open", bin(open.door === "on" || open.window === "on" ? "on" : "off", "opening")],
    ...extra,
  };
  return fakeHass({
    devices: { passat: { name: "Passat" } },
    entities: Object.fromEntries(Object.entries(ents).map(([id, [key]]) => [id, { device_id: "passat", platform, translation_key: key }])),
    states: Object.fromEntries(Object.entries(ents).map(([id, [, st]]) => [id, st])),
  });
};

/** A car from an integration that does have a tracker, the way HausPanel found them before. */
const classic = () =>
  fakeHass({
    devices: { id3: { name: "ID.3" } },
    entities: Object.fromEntries(["sensor.id3_reichweite", "sensor.id3_batteriestand", "device_tracker.id3", "lock.id3"]
      .map((id) => [id, { device_id: "id3", platform: "some_other" }])),
    states: {
      "sensor.id3_reichweite": km(310),
      "sensor.id3_batteriestand": pct(74),
      "device_tracker.id3": { state: "home", attributes: {} },
      "lock.id3": { state: "locked", attributes: {} },
    },
  });

test("a Volkswagen counts as a car although it has no device tracker", () => {
  const hass = vw();
  assert.deepEqual(carDevices(hass), ["passat"]);
  assert.equal(isVwCar(hass, "passat"), true);
  const s = carSlots(hass, "passat");
  assert.equal(s.battery, "sensor.passat_batterieladestand");
  assert.equal(s.fuel, "sensor.passat_tankfullstand");
  assert.equal(s.range, "sensor.passat_reichweite_gesamt");
  // The source gives the secondary engine the EV icon and the primary one the petrol pump.
  assert.equal(s.erange, "sensor.passat_reichweite_sekundar");
  assert.equal(s.frange, "sensor.passat_reichweite_primar");
  assert.equal(s.mileage, "sensor.passat_kilometerstand");
  assert.equal(s.tracker, undefined, "there is none, and that is fine");
  assert.equal(carText(hass, "passat").includes("62 %"), true);
});

test("the same entities from another integration are not read that way", () => {
  const hass = vw({ platform: "template" });
  assert.equal(isVwCar(hass, "passat"), false);
  // Without the platform nothing matches by translation key, and the German ids are no match either.
  assert.deepEqual(carDevices(hass), []);
});

test("doors, windows and locks come from the car's own contacts", () => {
  assert.deepEqual(carOpenings(vw(), "passat"), { open: [], locks: 1, unlocked: 0 });
  assert.deepEqual(carOpenings(vw({ open: { door: "on" } }), "passat"), { open: ["car_door"], locks: 1, unlocked: 0 });
  assert.deepEqual(carOpenings(vw({ open: { window: "on" } }), "passat"), { open: ["car_window"], locks: 1, unlocked: 0 });
  assert.deepEqual(carOpenings(vw({ open: { door: "on", window: "on" } }), "passat").open, ["car_door", "car_window"]);
  // device class lock: "on" means unlocked.
  assert.deepEqual(carOpenings(vw({ locked: "on" }), "passat"), { open: [], locks: 1, unlocked: 1 });
  // Diagnostic copies of the same door must not be counted a second time.
  const withDiag = vw({ open: { door: "on" } });
  withDiag.entities["binary_sensor.passat_tur_hinten_links"] = { entity_id: "binary_sensor.passat_tur_hinten_links", device_id: "passat", platform: "volkswagen_connect", translation_key: "locked_state_rear_left_door", entity_category: "diagnostic" };
  withDiag.states["binary_sensor.passat_tur_hinten_links"] = bin("on", "lock");
  assert.deepEqual(carOpenings(withDiag, "passat"), { open: ["car_door"], locks: 1, unlocked: 0 });
});

test("a car whose locks are only diagnostic sensors still shows them, without the bonnet (#34)", () => {
  const diag = (hass, id, key, state, dc = "lock") => {
    hass.entities[id] = { entity_id: id, device_id: "passat", platform: "volkswagen_connect", translation_key: key, entity_category: "diagnostic" };
    hass.states[id] = bin(state, dc);
  };
  const hass = vw();
  delete hass.entities["binary_sensor.passat_verriegelt"];
  delete hass.states["binary_sensor.passat_verriegelt"];
  diag(hass, "binary_sensor.passat_turschloss_vorne_links", "locked_state_front_left_door", "off");
  diag(hass, "binary_sensor.passat_turschloss_vorne_rechts", "locked_state_front_right_door", "off");
  diag(hass, "binary_sensor.passat_heckklappenschloss", "locked_state_tailgate", "off");
  diag(hass, "binary_sensor.passat_motorhaubenschloss", "locked_state_front_engine_bonnet", "on");
  assert.deepEqual(carOpenings(hass, "passat"), { open: [], locks: 3, unlocked: 0 }, "the bonnet lock is left out");
  hass.states["binary_sensor.passat_turschloss_vorne_rechts"] = bin("on", "lock");
  assert.deepEqual(carOpenings(hass, "passat"), { open: [], locks: 3, unlocked: 1 });
  // Diagnostic door contacts still never count as open doors.
  diag(hass, "binary_sensor.passat_tur_diag", "open_state_front_left_door", "on", "door");
  assert.deepEqual(carOpenings(hass, "passat").open, []);
  // Config entities are never read.
  hass.entities["binary_sensor.passat_turschloss_vorne_rechts"].entity_category = "config";
  assert.equal(carOpenings(hass, "passat").locks, 2);
  // A plain bonnet lock does not count either.
  const plain = vw();
  plain.entities["binary_sensor.passat_motorhaube_lock"] = { entity_id: "binary_sensor.passat_motorhaube_lock", device_id: "passat", platform: "volkswagen_connect", translation_key: "bonnet_locked" };
  plain.states["binary_sensor.passat_motorhaube_lock"] = bin("on", "lock");
  assert.deepEqual(carOpenings(plain, "passat"), { open: [], locks: 1, unlocked: 0 });
});

test("a charge time of 65535 is no time at all", () => {
  assert.equal(chargeMinutes("65535"), null, "Volkswagen's placeholder");
  assert.equal(chargeMinutes("invalid"), null);
  assert.equal(chargeMinutes("-5"), null);
  assert.equal(chargeMinutes("0"), null);
  assert.equal(chargeMinutes(undefined), null);
  assert.equal(chargeMinutes("45"), 45);
  assert.equal(chargeMinutes("90.5"), 90.5);
});

test("cars with a tracker are found exactly as before", () => {
  const hass = classic();
  assert.deepEqual(carDevices(hass), ["id3"]);
  const s = carSlots(hass, "id3");
  assert.equal(s.tracker, "device_tracker.id3");
  assert.equal(s.lock, "lock.id3");
  assert.equal(s.battery, "sensor.id3_batteriestand");
  // No platform of ours, so no translation keys are consulted.
  assert.equal(isVwCar(hass, "id3"), false);
});

// #42: a Stellantis car (Opel Corsa Electric) from stellantis_vehicles, entity ids in German, slots by translation_key.
const { carPlatform, isKnownCar, carCharging } = await import(LIB + "car.js");
const { chargeLeftMin } = await import(LIB + "popkit.js");
const stellantis = ({ platform = "stellantis_vehicles", doors = "off", trunk = "off", driver = "off", charging = "off", end = null, extra = {} } = {}) => {
  const ents = {
    "sensor.corsa_batterie": ["battery", pct(81)],
    "sensor.corsa_reichweite": ["autonomy", km(287)],
    "sensor.corsa_kilometer": ["mileage", km(18450)],
    "sensor.corsa_tage_bis_zur_nachsten_wartung": ["days_before_maintenance", { state: "120", attributes: { unit_of_measurement: "d", device_class: "duration" } }],
    "sensor.corsa_kilometer_bis_zur_nachsten_wartung": ["mileage_before_maintenance", km(11550)],
    "sensor.corsa_temperatur": ["temperature", { state: "7", attributes: { unit_of_measurement: "°C" } }],
    "sensor.corsa_ladeende": ["battery_charging_end", { state: end ?? "unknown", attributes: { device_class: "timestamp" } }],
    "sensor.corsa_ladegeschwindigkeit": ["battery_charging_rate", { state: "30", attributes: { unit_of_measurement: "km/h" } }],
    "binary_sensor.corsa_ladekabel_angeschlossen": ["battery_plugged", bin("on", "plug")],
    "binary_sensor.corsa_laden": ["battery_charging", bin(charging, "battery_charging")],
    "binary_sensor.corsa_ladelimit": ["battery_charging_limit", bin("off")],
    "number.corsa_ladelimit": ["battery_charging_limit", { state: "80", attributes: {} }],
    "binary_sensor.corsa_doors": ["doors", bin(doors, "lock")],
    "binary_sensor.corsa_kofferraum": ["door_trunk", bin(trunk, "door")],
    "binary_sensor.corsa_fahrertur": ["door_driver", bin(driver, "door")],
    "device_tracker.corsa_fahrzeug": ["vehicle", { state: "home", attributes: { entity_picture: "https://example.invalid/corsa.png" } }],
    ...extra,
  };
  return fakeHass({
    devices: { corsa: { name: "Corsa" } },
    entities: Object.fromEntries(Object.entries(ents).map(([id, [key]]) => [id, { device_id: "corsa", platform, translation_key: key }])),
    states: Object.fromEntries(Object.entries(ents).map(([id, [, st]]) => [id, st])),
  });
};

test("a Stellantis car is found by translation_key, whatever language its ids are in", () => {
  const hass = stellantis();
  assert.deepEqual(carDevices(hass), ["corsa"]);
  assert.equal(carPlatform(hass, "corsa"), "stellantis_vehicles");
  assert.equal(isKnownCar(hass, "corsa"), true);
  assert.equal(isVwCar(hass, "corsa"), false);
  const s = carSlots(hass, "corsa");
  assert.equal(s.battery, "sensor.corsa_batterie");
  assert.equal(s.erange, "sensor.corsa_reichweite");
  assert.equal(s.range, "sensor.corsa_reichweite", "an electric car: its only range");
  assert.equal(s.mileage, "sensor.corsa_kilometer");
  assert.equal(s.inspDays, "sensor.corsa_tage_bis_zur_nachsten_wartung");
  assert.equal(s.inspKm, "sensor.corsa_kilometer_bis_zur_nachsten_wartung");
  assert.equal(s.outside, "sensor.corsa_temperatur");
  assert.equal(s.chargeLeft, "sensor.corsa_ladeende");
  assert.equal(s.chargeLimit, "number.corsa_ladelimit", "the number, not the binary_sensor with the same key");
  assert.equal(s.cable, "binary_sensor.corsa_ladekabel_angeschlossen");
  assert.equal(s.charging, "binary_sensor.corsa_laden");
  assert.equal(s.trunk, "binary_sensor.corsa_kofferraum");
  assert.equal(s.tracker, "device_tracker.corsa_fahrzeug");
  assert.equal(s.chargePower, undefined, "km/h of range is no charging power");
  assert.equal(carText(hass, "corsa"), "81 % · 287 km");
  assert.equal(carText(stellantis({ charging: "on" }), "corsa"), "Charging · 81 % · 287 km");
  assert.equal(carCharging(stellantis({ charging: "on" }), carSlots(stellantis({ charging: "on" }), "corsa")), true);
});

test("the same entities from another integration are not read by translation_key", () => {
  const hass = stellantis({ platform: "some_other" });
  assert.equal(isKnownCar(hass, "corsa"), false);
  assert.equal(carSlots(hass, "corsa").battery, undefined, "…_batterie matches no name");
  assert.deepEqual(carDevices(hass), [], "without a battery or fuel level it is no car");
});

test("Stellantis 'doors' is the lock: unlocked, not an open door; the trunk is the trunk", () => {
  assert.deepEqual(carOpenings(stellantis(), "corsa"), { open: [], locks: 1, unlocked: 0 });
  assert.deepEqual(carOpenings(stellantis({ doors: "on" }), "corsa"), { open: [], locks: 1, unlocked: 1 });
  assert.deepEqual(carOpenings(stellantis({ trunk: "on" }), "corsa").open, ["car_trunk"]);
  assert.deepEqual(carOpenings(stellantis({ driver: "on" }), "corsa").open, ["car_door"]);
});

test("the end of charging as a moment gives minutes; durations and placeholders as before", () => {
  const at = (min) => new Date(Date.now() + min * 60000).toISOString();
  const hass = stellantis({ charging: "on", end: at(95) });
  assert.equal(Math.round(chargeLeftMin(hass, carSlots(hass, "corsa").chargeLeft)), 95);
  const st = (state, attributes = {}) => fakeHass({ states: { "sensor.x": { state, attributes } } });
  assert.equal(chargeLeftMin(st(at(-5), { device_class: "timestamp" }), "sensor.x"), null, "already past");
  assert.equal(chargeLeftMin(st(at(25 * 60), { device_class: "timestamp" }), "sensor.x"), null, "more than a day");
  assert.equal(chargeLeftMin(st("unknown", { device_class: "timestamp" }), "sensor.x"), null);
  assert.equal(chargeLeftMin(st("45"), "sensor.x"), 45, "no unit: minutes, like before");
  assert.equal(chargeLeftMin(st("2", { unit_of_measurement: "h" }), "sensor.x"), 120);
  assert.equal(chargeLeftMin(st("65535", { unit_of_measurement: "min" }), "sensor.x"), null);
});

// #34: the plug of a Volkswagen from volkswagen_connect, and no "not plugged in" without a plug sensor.
const { cableIn, plugKey } = await import(LIB + "car.js");
const { ringPlugged } = await import(LIB + "wallbox.js");
/** A Passat whose plug only comes as the raw EU Data Act field: no translation_key, diagnostic. */
const vwPlug = (state, { platform = "volkswagen_connect" } = {}) => {
  const hass = vw({ platform, extra: { "sensor.passat_ladezustand": ["charging_state", { state: "notReadyForCharging", attributes: {} }] } });
  const id = "sensor.passat_charging_plug1_connectionstate";
  hass.entities[id] = { entity_id: id, device_id: "passat", platform, entity_category: "diagnostic" };
  hass.states[id] = { entity_id: id, state, attributes: { friendly_name: "Passat charging.plug1.connectionstate" } };
  return hass;
};

test("a Volkswagen reads its plug from the connection state sensor", () => {
  const hass = vwPlug("connected");
  const s = carSlots(hass, "passat");
  assert.equal(s.cable, "sensor.passat_charging_plug1_connectionstate");
  assert.equal(cableIn(hass, s.cable), true);
  assert.equal(plugKey(hass, s), "car_plugged", "the car popup says plugged in");
  assert.equal(ringPlugged(hass, {}, { cstate: s.chargeState, ccable: s.cable }), true, "and so does the wallbox ring");
  const off = vwPlug("disconnected");
  assert.equal(cableIn(off, s.cable), false);
  assert.equal(plugKey(off, carSlots(off, "passat")), "car_not_plugged");
  assert.equal(ringPlugged(off, {}, { cstate: s.chargeState, ccable: s.cable }), false);
  for (const st of ["unavailable", "unknown", "invalid"]) assert.equal(plugKey(vwPlug(st), s), "", st);
});

test("without a plug sensor the car popup says nothing about the plug, whatever the charging state", () => {
  const hass = vw({ extra: { "sensor.passat_ladezustand": ["charging_state", { state: "notReadyForCharging", attributes: {} }] } });
  const s = carSlots(hass, "passat");
  assert.equal(s.cable, undefined);
  assert.ok(s.chargeState);
  assert.equal(plugKey(hass, s), "");
  assert.equal(cableIn(hass, undefined), null);
});

test("the plug sensor by translation_key comes first, as a sensor (0.5.40) or a binary_sensor", () => {
  const asSensor = vwPlug("disconnected");
  asSensor.entities["sensor.passat_stecker"] = { entity_id: "sensor.passat_stecker", device_id: "passat", platform: "volkswagen_connect", translation_key: "plug_connection" };
  asSensor.states["sensor.passat_stecker"] = { entity_id: "sensor.passat_stecker", state: "Connected", attributes: { raw_value: "PLUG_CONNECTION_STATE_CONNECTED" } };
  const s = carSlots(asSensor, "passat");
  assert.equal(s.cable, "sensor.passat_stecker");
  assert.equal(plugKey(asSensor, s), "car_plugged");
  const asBinary = vw({ extra: { "binary_sensor.passat_stecker": ["plug_connection", bin("off", "plug")] } });
  assert.equal(carSlots(asBinary, "passat").cable, "binary_sensor.passat_stecker");
  assert.equal(plugKey(asBinary, carSlots(asBinary, "passat")), "car_not_plugged");
});

test("another integration with the same connection state ending gets no plug from it", () => {
  const hass = vwPlug("connected", { platform: "template" });
  assert.equal(carSlots(hass, "passat").cable, undefined);
});

test("Stellantis and cars with a tracker keep their plug as before", () => {
  const corsa = stellantis();
  const s = carSlots(corsa, "corsa");
  assert.equal(s.cable, "binary_sensor.corsa_ladekabel_angeschlossen");
  assert.equal(plugKey(corsa, s), "car_plugged");
  const named = fakeHass({
    devices: { id3: { name: "ID.3" } },
    entities: Object.fromEntries(["sensor.id3_reichweite", "sensor.id3_batteriestand", "device_tracker.id3", "binary_sensor.id3_ladekabel"].map((id) => [id, { device_id: "id3", platform: "some_other" }])),
    states: { "sensor.id3_reichweite": km(310), "sensor.id3_batteriestand": pct(74), "device_tracker.id3": { state: "home", attributes: {} }, "binary_sensor.id3_ladekabel": bin("off", "plug") },
  });
  const n = carSlots(named, "id3");
  assert.equal(n.cable, "binary_sensor.id3_ladekabel");
  assert.equal(plugKey(named, n), "car_not_plugged");
  assert.equal(carSlots(classic(), "id3").cable, undefined);
});

// #49: a Kia EV3 from kia_uvo, next to a smart whose plug is a sensor saying True/False.
const kiaHouse = (platform = "kia_uvo", plug = "on") => {
  const e = (id, key, dev = "ev3") => ({ device_id: dev, platform, translation_key: key, entity_id: id });
  return fakeHass({
    states: {
      "sensor.ev3_ev_battery_level": pct(71), "sensor.ev3_car_battery_level": pct(88), "sensor.ev3_total_driving_range": km(402),
      "binary_sensor.ev3_ev_battery_plug": bin(plug, "plug"), "binary_sensor.ev3_ev_battery_charge": bin("off", "battery_charging"),
      "device_tracker.ev3_location": "home",
      "sensor.smart_battery_level": pct(40), "sensor.smart_range": km(120), "sensor.smart_charger_connected": "False", "device_tracker.smart": "home",
    },
    entities: {
      "sensor.ev3_ev_battery_level": e("sensor.ev3_ev_battery_level", "ev_battery_percentage"),
      "sensor.ev3_car_battery_level": e("sensor.ev3_car_battery_level", "car_battery_percentage"),
      "sensor.ev3_total_driving_range": e("sensor.ev3_total_driving_range", "total_driving_range"),
      "binary_sensor.ev3_ev_battery_plug": e("binary_sensor.ev3_ev_battery_plug", "ev_battery_is_plugged_in"),
      "binary_sensor.ev3_ev_battery_charge": e("binary_sensor.ev3_ev_battery_charge", "ev_battery_is_charging"),
      "device_tracker.ev3_location": e("device_tracker.ev3_location", "location"),
      "sensor.smart_battery_level": { device_id: "smart", platform: "smart_hello" }, "sensor.smart_range": { device_id: "smart", platform: "smart_hello" },
      "sensor.smart_charger_connected": { device_id: "smart", platform: "smart_hello" }, "device_tracker.smart": { device_id: "smart", platform: "smart_hello" },
    },
  });
};

test("a Kia or Hyundai from kia_uvo: drive battery not the 12 V one, plug, charging, range, place (#49)", () => {
  const hass = kiaHouse();
  assert.ok(carDevices(hass).includes("ev3"));
  const s = carSlots(hass, "ev3");
  assert.equal(s.battery, "sensor.ev3_ev_battery_level");
  assert.equal(s.cable, "binary_sensor.ev3_ev_battery_plug");
  assert.equal(s.charging, "binary_sensor.ev3_ev_battery_charge");
  assert.equal(s.range, "sensor.ev3_total_driving_range");
  assert.equal(s.tracker, "device_tracker.ev3_location");
  // A plug sensor that says True or False.
  assert.equal(carSlots(hass, "smart").cable, "sensor.smart_charger_connected");
  assert.equal(cableIn(hass, "sensor.smart_charger_connected"), false);
  hass.states["sensor.smart_charger_connected"].state = "True";
  assert.equal(cableIn(hass, "sensor.smart_charger_connected"), true);
});

test("without its EV battery a kia_uvo car never takes the 12 V battery; another platform is read by name (#49)", () => {
  const hass = kiaHouse();
  delete hass.states["sensor.ev3_ev_battery_level"];
  delete hass.entities["sensor.ev3_ev_battery_level"];
  assert.notEqual(carSlots(hass, "ev3").battery, "sensor.ev3_car_battery_level");
  const other = kiaHouse("some_car");
  assert.equal(carSlots(other, "ev3").cable, undefined, "no translation keys read for an unknown platform");
});

test("A196: a car without a drive battery shows its tank in the ring and in its line; hybrids keep the battery (#128)", async () => {
  const { ringSlot } = await import(LIB + "car.js");
  assert.equal(ringSlot({ fuel: "sensor.f" }), "fuel");
  assert.equal(ringSlot({ battery: "sensor.b", fuel: "sensor.f" }), "battery", "a hybrid keeps the battery");
  assert.equal(ringSlot({ battery: "sensor.b" }), "battery");
  assert.equal(ringSlot({}), "battery");
  // A Kia Ceed from kia_uvo: no EV battery, a tank and a range.
  const hass = kiaHouse();
  delete hass.states["sensor.ev3_ev_battery_level"];
  delete hass.entities["sensor.ev3_ev_battery_level"];
  hass.states["sensor.ev3_fuel_level"] = { entity_id: "sensor.ev3_fuel_level", state: "47", attributes: { unit_of_measurement: "%" } };
  hass.entities["sensor.ev3_fuel_level"] = { entity_id: "sensor.ev3_fuel_level", device_id: "ev3", platform: "kia_uvo", translation_key: "fuel_level" };
  const s = carSlots(hass, "ev3");
  assert.equal(s.fuel, "sensor.ev3_fuel_level");
  assert.equal(ringSlot(s), "fuel");
  assert.equal(carText(hass, "ev3"), "47 % · 402 km");
  // The electric one is unchanged.
  assert.equal(carText(kiaHouse(), "ev3"), "71 % · 402 km");
});

test("A208: the car tile's bar shows the level of its text, the tank for a petrol car, never the 12 V battery (#128)", async () => {
  const { carTilePct } = await import(LIB + "car.js");
  assert.equal(carTilePct(kiaHouse(), "ev3"), 71, "an electric car: its drive battery");
  const ceed = kiaHouse();
  delete ceed.states["sensor.ev3_ev_battery_level"];
  delete ceed.entities["sensor.ev3_ev_battery_level"];
  assert.equal(carTilePct(ceed, "ev3"), null, "no drive battery and no tank: no bar, not the 12 V one");
  ceed.states["sensor.ev3_fuel_level"] = { entity_id: "sensor.ev3_fuel_level", state: "25", attributes: { unit_of_measurement: "%" } };
  ceed.entities["sensor.ev3_fuel_level"] = { entity_id: "sensor.ev3_fuel_level", device_id: "ev3", platform: "kia_uvo", translation_key: "fuel_level" };
  assert.equal(carTilePct(ceed, "ev3"), 25);
  assert.equal(carTilePct(kiaHouse(), "smart"), 40, "a car read by name keeps its battery");
});

// A212 (#49): a smart #1 from smarthashtag, read by translation_key.
const smartHouse = (platform = "smarthashtag") => {
  const e = (key) => ({ device_id: "s1", platform, translation_key: key });
  return fakeHass({
    states: {
      "sensor.smart_battery": pct(64), "sensor.smart_range": km(280), "sensor.smart_charging_status": "charging",
      "sensor.smart_charger_connected": "True", "sensor.smart_charging_target": pct(90), "sensor.smart_odometer": km(12000),
      "sensor.smart_12v_battery_state_of_charge": pct(95), "device_tracker.smart_s1": "home",
    },
    entities: {
      "sensor.smart_battery": e("remaining_battery_percent"), "sensor.smart_range": e("remaining_range"),
      "sensor.smart_charging_status": e("charging_status"), "sensor.smart_charger_connected": e("is_charger_connected"),
      "sensor.smart_charging_target": e("charging_target_soc"), "sensor.smart_odometer": e("odometer"),
      "sensor.smart_12v_battery_state_of_charge": e("main_battery_state_of_charge"), "device_tracker.smart_s1": { device_id: "s1", platform },
    },
  });
};

test("A212: a smart from smarthashtag is a car: drive battery, target, charging, plug, range; never the 12 V battery", async () => {
  const { carCharging, carTilePct } = await import(LIB + "car.js");
  const hass = smartHouse();
  assert.ok(carDevices(hass).includes("s1"));
  const s = carSlots(hass, "s1");
  assert.equal(s.battery, "sensor.smart_battery");
  assert.equal(s.chargeLimit, "sensor.smart_charging_target");
  assert.equal(s.cable, "sensor.smart_charger_connected");
  assert.equal(s.range, "sensor.smart_range");
  assert.equal(s.tracker, "device_tracker.smart_s1");
  assert.equal(cableIn(hass, s.cable), true);
  assert.equal(carCharging(hass, s), true);
  hass.states["sensor.smart_charging_status"].state = "dc_charging";
  assert.equal(carCharging(hass, s), true, "fast charging is charging too");
  assert.equal(carTilePct(hass, "s1"), 64);
  // Without its drive battery the 12 V one never stands in.
  delete hass.states["sensor.smart_battery"];
  delete hass.entities["sensor.smart_battery"];
  assert.notEqual(carSlots(hass, "s1").battery, "sensor.smart_12v_battery_state_of_charge");
  // Another platform: not read by these keys.
  assert.equal(carSlots(smartHouse("other_car"), "s1").chargeLimit, undefined);
});

// A221 (#148): a Nissan Qashqai from NissanConnect, set up in Portuguese, petrol without a fuel level.
const nissanHouse = (extra = {}) => {
  const e = (key) => ({ device_id: "q", platform: "nissan_connect", translation_key: key });
  return fakeHass({
    states: { "sensor.qashqai_autonomia": km(540), "sensor.qashqai_autonomia_ac": km(510), "sensor.qashqai_conta_quilometros": km(30120),
      "sensor.qashqai_ultima_atualizacao": "2026-12-07T08:00:00Z", "device_tracker.qashqai_localizacao": "home", "binary_sensor.qashqai_portas": { state: "off", attributes: { device_class: "lock" } }, ...extra.states },
    entities: { "sensor.qashqai_autonomia": e("range_ac_off"), "sensor.qashqai_autonomia_ac": e("range_ac_on"), "sensor.qashqai_conta_quilometros": e("odometer"),
      "sensor.qashqai_ultima_atualizacao": e("last_updated"), "device_tracker.qashqai_localizacao": e("location"), "binary_sensor.qashqai_portas": e("doors_locked"), ...extra.entities },
  });
};

test("A221: a Nissan with Portuguese ids is a car by its keys, a petrol one without a fuel level too, the ring shows the range", async () => {
  const { carTilePct, ringSlot } = await import(LIB + "car.js");
  const hass = nissanHouse();
  assert.ok(carDevices(hass).includes("q"));
  const s = carSlots(hass, "q");
  assert.equal(s.range, "sensor.qashqai_autonomia");
  assert.equal(s.mileage, "sensor.qashqai_conta_quilometros");
  assert.equal(s.updated, "sensor.qashqai_ultima_atualizacao");
  assert.equal(s.tracker, "device_tracker.qashqai_localizacao");
  assert.equal(ringSlot(s), "range");
  assert.equal(carText(hass, "q"), "540 km");
  assert.equal(carTilePct(hass, "q"), null, "no level, no bar");
  // Only the range with the air conditioning on: that is the range.
  const ac = nissanHouse();
  delete ac.states["sensor.qashqai_autonomia"];
  delete ac.entities["sensor.qashqai_autonomia"];
  assert.equal(carSlots(ac, "q").range, "sensor.qashqai_autonomia_ac");
  // An electric Leaf: its battery.
  const leaf = nissanHouse({ states: { "sensor.leaf_bateria": pct(55) }, entities: { "sensor.leaf_bateria": { device_id: "q", platform: "nissan_connect", translation_key: "battery_level" } } });
  assert.equal(carText(leaf, "q"), "55 % · 540 km");
  // Another platform with the same ids is no car (no range sensor by name, no keys).
  const other = nissanHouse();
  for (const e of Object.values(other.entities)) e.platform = "something";
  assert.ok(!carDevices(other).includes("q"));
});

test("A212/A221: Volkswagen, Stellantis and Kia unchanged", () => {
  assert.equal(carSlots(kiaHouse(), "ev3").battery, "sensor.ev3_ev_battery_level");
  assert.equal(carText(kiaHouse(), "ev3"), "71 % · 402 km");
});

test("A231: a Nissan's horn, flash lights and distances by their keys; a petrol one's fuel range is the range", async () => {
  const e = (key) => ({ device_id: "q", platform: "nissan_connect", translation_key: key });
  const hass = nissanHouse({
    states: { "button.qashqai_buzina": "unknown", "button.qashqai_piscar": "unknown", "sensor.qashqai_hoje": km(12), "sensor.qashqai_mes": km(340), "sensor.qashqai_autonomia_comb": km(610) },
    entities: { "button.qashqai_buzina": e("honk_horn"), "button.qashqai_piscar": e("flash_lights"), "sensor.qashqai_hoje": e("daily_distance"),
      "sensor.qashqai_mes": e("monthly_distance"), "sensor.qashqai_autonomia_comb": e("fuel_range") },
  });
  const s = carSlots(hass, "q");
  assert.equal(s.horn, "button.qashqai_buzina");
  assert.equal(s.flash, "button.qashqai_piscar");
  assert.equal(s.distToday, "sensor.qashqai_hoje");
  assert.equal(s.distMonth, "sensor.qashqai_mes");
  assert.equal(s.range, "sensor.qashqai_autonomia_comb", "a petrol Nissan: the fuel range");
  const leaf = nissanHouse({ states: { "sensor.leaf_bateria": pct(55), "sensor.leaf_comb": km(10) },
    entities: { "sensor.leaf_bateria": e("battery_level"), "sensor.leaf_comb": e("fuel_range") } });
  assert.equal(carSlots(leaf, "q").range, "sensor.qashqai_autonomia", "an electric one keeps the range with the air conditioning off");
});

test("A231: a fuel sensor picked by hand stands in for a missing tank, the picture address is checked", async () => {
  const { withCarPick, carImageUrl, carTilePct, carFuelCandidates } = await import(LIB + "car.js");
  const hass = nissanHouse({ states: { "sensor.tank_float": pct(42), "sensor.phone_battery": { state: "80", attributes: { unit_of_measurement: "%", device_class: "battery" } } } });
  const pick = { fuel: "sensor.tank_float" };
  assert.equal(withCarPick(hass, carSlots(hass, "q"), pick).fuel, "sensor.tank_float");
  assert.equal(withCarPick(hass, carSlots(hass, "q"), { fuel: "sensor.gone" }).fuel, undefined, "a pick that is gone does nothing");
  assert.equal(carTilePct(hass, "q", pick), 42);
  assert.equal(carText(hass, "q", pick), "42 % · 540 km");
  assert.equal(carTilePct(hass, "q"), null, "without the pick as before");
  assert.deepEqual(carFuelCandidates(hass, "q").map((x) => [x.id, x.group]), [["sensor.tank_float", "fuel"]], "no battery, only % sensors");
  assert.equal(carImageUrl("/local/qashqai.png"), "/local/qashqai.png");
  assert.equal(carImageUrl("https://example.com/car.jpg"), "https://example.com/car.jpg");
  assert.equal(carImageUrl("javascript:alert(1)"), null);
  assert.equal(carImageUrl("//evil.example/x.png"), null);
  assert.equal(carImageUrl("data:image/png;base64,xx"), null);
  assert.equal(carImageUrl(""), null);
});

test("A233: a Toyota with German ids is a car by its keys; doors per seat, the bonnet apart; other platforms and other cars unchanged", async () => {
  const e = (key, extra = {}) => ({ device_id: "y", platform: "toyota", translation_key: key, ...extra });
  const bs = (state, device_class) => ({ state, attributes: { device_class } });
  const hass = fakeHass({
    states: { "sensor.yaris_batterieladestand": pct(71), "sensor.yaris_kraftstoffstand": pct(40), "sensor.yaris_gesamtreichweite": km(620),
      "sensor.yaris_elektrische_reichweite": km(60), "sensor.yaris_kilometerstand": km(15000), "device_tracker.yaris_parkposition": "home",
      "sensor.yaris_ladestatus_x": "charging", "sensor.yaris_heute": km(23), "sensor.yaris_monat": km(410),
      "binary_sensor.yaris_fahrertur": bs("on", "door"), "binary_sensor.yaris_motorhaube_x": bs("on", "door"), "binary_sensor.yaris_fahrerschloss": bs("off", "lock") },
    entities: { "sensor.yaris_batterieladestand": e("battery_level"), "sensor.yaris_kraftstoffstand": e("fuel_level"), "sensor.yaris_gesamtreichweite": e("total_range"),
      "sensor.yaris_elektrische_reichweite": e("battery_range"), "sensor.yaris_kilometerstand": e("odometer"), "device_tracker.yaris_parkposition": e("parking_location"),
      "sensor.yaris_ladestatus_x": e("charging_status"), "sensor.yaris_heute": e("current_day_statistics"), "sensor.yaris_monat": e("current_month_statistics"),
      "binary_sensor.yaris_fahrertur": e("driverseat_door"), "binary_sensor.yaris_motorhaube_x": e("hood"), "binary_sensor.yaris_fahrerschloss": e("driverseat_lock") },
  });
  assert.ok(carDevices(hass).includes("y"));
  const s = carSlots(hass, "y");
  assert.equal(s.battery, "sensor.yaris_batterieladestand");
  assert.equal(s.fuel, "sensor.yaris_kraftstoffstand");
  assert.equal(s.range, "sensor.yaris_gesamtreichweite");
  assert.equal(s.mileage, "sensor.yaris_kilometerstand");
  assert.equal(s.tracker, "device_tracker.yaris_parkposition");
  assert.equal(s.distToday, "sensor.yaris_heute");
  assert.ok(carCharging(hass, s));
  const con = carOpenings(hass, "y");
  assert.deepEqual(con.open.sort(), ["car_bonnet", "car_door"]);
  assert.equal(con.unlocked, 0);
  // Only the electric range: that is the range.
  delete hass.states["sensor.yaris_gesamtreichweite"];
  delete hass.entities["sensor.yaris_gesamtreichweite"];
  assert.equal(carSlots(hass, "y").range, "sensor.yaris_elektrische_reichweite");
  // Another platform with these keys: not a Toyota.
  for (const x of Object.values(hass.entities)) x.platform = "other_car";
  assert.equal(carPlatform(hass, "y"), null);
});

// A246 (#172): a Škoda Enyaq from the core skoda integration, ids in German, keys from its source.
const skodaHouse = (platform = "skoda", { doors = "off", windows = "off", bonnet = "off", trunk = "off", lock = "off", charging = "on", plug = "on", end = null } = {}) => {
  const e = (id, key) => ({ device_id: "enyaq", platform, translation_key: key, entity_id: id });
  const ents = {
    "sensor.enyaq_ladestand": ["battery_percentage", pct(71)],
    "sensor.enyaq_gesamtreichweite": ["total_range", km(402)],
    "sensor.enyaq_elektroreichweite": ["electric_range", km(180)],
    "sensor.enyaq_kilometerstand": ["mileage", km(12345)],
    "sensor.enyaq_ladezustand": ["charging_state", { state: charging === "on" ? "charging" : "notReadyForCharging", attributes: {} }],
    "sensor.enyaq_ladeleistung": ["charging_power", { state: "7.2", attributes: { unit_of_measurement: "kW" } }],
    "sensor.enyaq_ladeende": ["remaining_time_to_full_battery", { state: end ?? "unknown", attributes: { device_class: "timestamp" } }],
    "number.enyaq_ladelimit": ["charge_limit", { state: "80", attributes: {} }],
    "binary_sensor.enyaq_ladekabel": ["charging_cable", bin(plug, "plug")],
    "switch.enyaq_laden": ["charging", { state: charging, attributes: {} }],
    "binary_sensor.enyaq_tueren": ["doors", bin(doors, "door")],
    "binary_sensor.enyaq_fenster": ["windows", bin(windows, "window")],
    "binary_sensor.enyaq_schiebedach": ["sunroof", bin("off", "window")],
    "binary_sensor.enyaq_kofferraum": ["trunk", bin(trunk, "opening")],
    "binary_sensor.enyaq_motorhaube": ["bonnet", bin(bonnet, "opening")],
    "binary_sensor.enyaq_verriegelung": [null, bin(lock, "lock")],
    "device_tracker.enyaq_parkposition": [null, { state: "home", attributes: {} }],
  };
  return fakeHass({
    devices: { enyaq: { name: "Enyaq" } },
    entities: Object.fromEntries(Object.entries(ents).map(([id, [key]]) => [id, key ? e(id, key) : { device_id: "enyaq", platform, entity_id: id }])),
    states: Object.fromEntries(Object.entries(ents).map(([id, [, st]]) => [id, st])),
  });
};

test("A246: a Škoda with German ids is a car by its keys, whatever language they are in (#172)", async () => {
  const { chargeLeftMin } = await import(LIB + "popkit.js");
  const { carCharging, carTilePct } = await import(LIB + "car.js");
  const hass = skodaHouse();
  assert.deepEqual(carDevices(hass), ["enyaq"]);
  assert.equal(carPlatform(hass, "enyaq"), "skoda");
  assert.equal(isKnownCar(hass, "enyaq"), true);
  assert.equal(isVwCar(hass, "enyaq"), false);
  const s = carSlots(hass, "enyaq");
  assert.equal(s.battery, "sensor.enyaq_ladestand");
  assert.equal(s.range, "sensor.enyaq_gesamtreichweite");
  assert.equal(s.erange, "sensor.enyaq_elektroreichweite");
  assert.equal(s.fuel, undefined, "an electric car has no tank");
  assert.equal(s.mileage, "sensor.enyaq_kilometerstand");
  assert.equal(s.chargeState, "sensor.enyaq_ladezustand");
  assert.equal(s.chargePower, "sensor.enyaq_ladeleistung");
  assert.equal(s.chargeLeft, "sensor.enyaq_ladeende");
  assert.equal(s.chargeLimit, "number.enyaq_ladelimit");
  assert.equal(s.cable, "binary_sensor.enyaq_ladekabel");
  assert.equal(s.charging, "switch.enyaq_laden");
  assert.equal(s.tracker, "device_tracker.enyaq_parkposition", "the tracker is found through the device, it has no key");
  assert.equal(carText(hass, "enyaq"), "Charging · 71 % · 402 km");
  assert.equal(carCharging(hass, s), true);
  assert.equal(carTilePct(hass, "enyaq"), 71);
  const at = (min) => new Date(Date.now() + min * 60000).toISOString();
  const soon = skodaHouse("skoda", { end: at(95) });
  assert.equal(Math.round(chargeLeftMin(soon, carSlots(soon, "enyaq").chargeLeft)), 95, "the full-charge moment becomes minutes");
  // The plug sensor decides the plug line, like everywhere else.
  assert.equal(cableIn(hass, s.cable), true);
  assert.equal(plugKey(hass, s), "car_plugged");
  const off = skodaHouse("skoda", { plug: "off", charging: "off" });
  assert.equal(plugKey(off, carSlots(off, "enyaq")), "car_not_plugged");
  assert.equal(carCharging(off, carSlots(off, "enyaq")), false);
  assert.equal(carText(off, "enyaq"), "71 % · 402 km");
  // A petrol Škoda: the tank and the combined range, the ring shows the battery only with one.
  const petrol = skodaHouse("skoda", { charging: "off", plug: "off" });
  petrol.states["sensor.enyaq_tankfullstand"] = { entity_id: "sensor.enyaq_tankfullstand", state: "45", attributes: { unit_of_measurement: "%" } };
  petrol.entities["sensor.enyaq_tankfullstand"] = { entity_id: "sensor.enyaq_tankfullstand", device_id: "enyaq", platform: "skoda", translation_key: "fuel_level" };
  assert.equal(carSlots(petrol, "enyaq").fuel, "sensor.enyaq_tankfullstand");
  assert.equal(carText(petrol, "enyaq"), "71 % · 402 km", "a hybrid keeps the battery");
});

test("A246: a Škoda's bonnet open counts as nothing open; doors, windows and the lock count (#172)", () => {
  assert.deepEqual(carOpenings(skodaHouse(), "enyaq"), { open: [], locks: 1, unlocked: 0 });
  assert.deepEqual(carOpenings(skodaHouse("skoda", { doors: "on" }), "enyaq"), { open: ["car_door"], locks: 1, unlocked: 0 });
  assert.deepEqual(carOpenings(skodaHouse("skoda", { windows: "on" }), "enyaq"), { open: ["car_window"], locks: 1, unlocked: 0 });
  assert.deepEqual(carOpenings(skodaHouse("skoda", { lock: "on" }), "enyaq"), { open: [], locks: 1, unlocked: 1 });
  // The bonnet and the trunk come as device_class opening: they are never counted as open (like A98 with the bonnet lock).
  assert.deepEqual(carOpenings(skodaHouse("skoda", { bonnet: "on" }), "enyaq"), { open: [], locks: 1, unlocked: 0 });
  assert.deepEqual(carOpenings(skodaHouse("skoda", { trunk: "on" }), "enyaq"), { open: [], locks: 1, unlocked: 0 });
  assert.deepEqual(carOpenings(skodaHouse("skoda", { bonnet: "on", trunk: "on", doors: "on" }), "enyaq"), { open: ["car_door"], locks: 1, unlocked: 0 });
});

test("A246: the same entities from another platform are not read by translation_key (#172)", () => {
  const hass = skodaHouse("template");
  assert.equal(carPlatform(hass, "enyaq"), null);
  assert.equal(isKnownCar(hass, "enyaq"), false);
  const s = carSlots(hass, "enyaq");
  assert.equal(s.battery, undefined, "no translation keys read for an unknown platform");
  assert.equal(s.charging, undefined, "the charging switch has no name pattern of its own");
  // The plug still comes through the name fallback (_ladekabel), as for any car read by name — but
  // without a battery, fuel level or range it is no car.
  assert.equal(s.cable, "binary_sensor.enyaq_ladekabel");
  assert.deepEqual(carDevices(hass), [], "without a battery or fuel level it is no car");
});

// A282 (#194): a Tesla from tesla_fleet (and teslemetry, same keys), ids in German, keys from their source.
const teslaHouse = (platform = "tesla_fleet") => {
  const ents = {
    "lock.modell_ladeanschluss": ["charge_state_charge_port_latch", { state: "locked", attributes: {} }],
    "lock.modell_verriegelung": ["vehicle_state_locked", { state: "unlocked", attributes: {} }],
    "device_tracker.modell_a_route": ["route", { state: "not_home", attributes: {} }],
    "device_tracker.modell_standort": ["location", { state: "home", attributes: {} }],
    "climate.modell_a_ueberhitzung": ["climate_state_cabin_overheat_protection", { state: "off", attributes: {} }],
    "climate.modell_klima": ["driver_temp", { state: "off", attributes: {} }],
    "sensor.modell_batteriestand": ["charge_state_battery_level", pct(64)],
    "sensor.modell_akkureichweite": ["charge_state_battery_range", km(310)],
    "sensor.modell_laden": ["charge_state_charging_state", { state: "charging", attributes: {} }],
    "sensor.modell_ladegeraet": ["charge_state_charger_power", { state: "11", attributes: {} }],
    "sensor.modell_voll_um": ["charge_state_minutes_to_full_charge", { state: "unknown", attributes: { device_class: "timestamp" } }],
    "number.modell_ladegrenze": ["charge_state_charge_limit_soc", { state: "80", attributes: {} }],
    "binary_sensor.modell_ladekabel": ["charge_state_conn_charge_cable", bin("on", "connectivity")],
    "sensor.modell_kilometer": ["vehicle_state_odometer", km(23456)],
    "sensor.modell_innen": ["climate_state_inside_temp", { state: "21", attributes: {} }],
    "sensor.modell_aussen": ["climate_state_outside_temp", { state: "4", attributes: {} }],
    "binary_sensor.modell_tuer": ["vehicle_state_df", bin("on", "door")],
    "cover.modell_heck": ["vehicle_state_rt", { state: "open", attributes: { device_class: "door" } }],
  };
  return fakeHass({
    devices: { car: { name: "Model" } },
    entities: Object.fromEntries(Object.entries(ents).map(([id, [key]]) => [id, { device_id: "car", platform, translation_key: key, entity_id: id, entity_category: id.startsWith("binary_sensor") ? "diagnostic" : null }])),
    states: Object.fromEntries(Object.entries(ents).map(([id, [, st]]) => [id, st])),
  });
};

test("A282: a Tesla is a car by its keys; the charge port's lock and the trip never stand in for the car's (#194)", async () => {
  const { carTiles } = await import(LIB + "car.js");
  for (const p of ["tesla_fleet", "teslemetry"]) {
    const hass = teslaHouse(p);
    assert.deepEqual(carDevices(hass), ["car"]);
    const s = carSlots(hass, "car");
    assert.deepEqual([s.battery, s.range, s.lock, s.climate, s.tracker, s.chargeLimit, s.cable, s.mileage, s.inside, s.outside],
      ["sensor.modell_batteriestand", "sensor.modell_akkureichweite", "lock.modell_verriegelung", "climate.modell_klima", "device_tracker.modell_standort",
        "number.modell_ladegrenze", "binary_sensor.modell_ladekabel", "sensor.modell_kilometer", "sensor.modell_innen", "sensor.modell_aussen"]);
    assert.equal(carCharging(hass, s), true);
    assert.equal(cableIn(hass, s.cable), true);
    assert.deepEqual(carOpenings(hass, "car").open.sort(), ["car_door", "car_trunk"]);
    assert.deepEqual(carTiles(hass, "car", s), ["lock", "open", "km"]);
    delete hass.entities["lock.modell_verriegelung"];
    assert.equal(carSlots(hass, "car").lock, undefined, "no lock rather than the charge port's");
  }
});

test("A284: car tiles only with data, the distances take the free places (#157, #148)", async () => {
  const { carTiles } = await import(LIB + "car.js");
  const states = Object.fromEntries(["a", "b", "c", "d"].map((k) => [`sensor.${k}`, km(1)]));
  const hass = fakeHass({ states, entities: {}, devices: {} });
  const s = { mileage: "sensor.a", distToday: "sensor.b", distMonth: "sensor.c" };
  assert.deepEqual(carTiles(hass, "x", s), ["lock", "km", "distToday", "distMonth"]);
  assert.deepEqual(carTiles(hass, "x", { ...s, inspDays: "sensor.d" }), ["lock", "km", "service", "distToday"]);
  hass.states["binary_sensor.w"] = bin("off", "window");
  hass.entities["binary_sensor.w"] = { entity_id: "binary_sensor.w", device_id: "x" };
  assert.deepEqual(carTiles(hass, "x", { ...s, inspDays: "sensor.d" }), ["lock", "open", "km", "service"], "a car with everything as before");
});
