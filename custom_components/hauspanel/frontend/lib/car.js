// Car popup: the car's picture, battery ring and fuel gauge with range, charging, doors and windows,
// where it is, mileage and service, last trip, and pre-heating.
import { h, icon, fmtState } from "./util.js";
import { openMoreInfo } from "./domains.js";
import { openSheet } from "./dialogs.js";
import { t } from "./i18n.js";
import { num, live, slotsOf, ring, stat, hint, btn, twoTap, ago, clock, fmt, chargeLeftMin } from "./popkit.js";
import { wallboxes, openWallbox } from "./wallbox.js";

const SLOTS = [
  ["battery", /^sensor\..*_(batteriestand|battery_level|battery_percentage)$/],
  ["fuel", /^sensor\..*_(fullstand_tank|fuel_level)$/],
  ["range", /^sensor\.(?!.*(elektrische|fossile|electric|combustion|fuel)_(reichweite|range)$).*_(reichweite|range)$/],
  ["erange", /^sensor\..*_(elektrische_reichweite|electric_range)$/],
  ["frange", /^sensor\..*_(fossile_reichweite|combustion_range|fuel_range)$/],
  ["chargeState", /^sensor\..*_(ladestatus|charging_state)$/],
  ["chargePower", /^sensor\..*_(ladeleistung|charging_power)$/],
  ["chargeLeft", /^sensor\..*_(verbleibende_ladezeit|remaining_charging_time)$/],
  ["chargeLimit", /^sensor\..*_(ladegrenze_in_prozent|target_battery_percentage)$/],
  // A plug sensor can be a binary_sensor or a sensor that says True/False (smart, #49).
  ["cable", /^(binary_)?sensor\..*_(ladekabel|charger_connected)$/],
  ["mileage", /^sensor\..*_(kilometerstand|mileage|odometer)$/],
  ["inspDays", /^sensor\..*_(nachste_inspektion|service_inspection)$/],
  ["inspKm", /^sensor\..*_(nachste_inspektion_2|service_inspection_distance)$/],
  ["oilDays", /^sensor\..*_(ol_service|oil_service)$/],
  ["outside", /^sensor\..*_(aussentemperatur|outside_temperature)$/],
  ["updated", /^sensor\..*_(letzte_aktualisierung|last_updated)$/],
  ["tripKm", /^sensor\..*_(last_trip_mileage)$/],
  ["tripMin", /^sensor\..*_(last_trip_travel_time)$/],
  ["tripFuel", /^sensor\..*_(last_trip_average_fuel_consumption)$/],
  ["tracker", /^device_tracker\./],
  ["lock", /^lock\./],
  ["climate", /^climate\./],
  ["windowHeat", /^switch\..*_(scheiben_beheizen|window_heating)$/],
  ["image", /^image\./],
  ["doors", /^binary_sensor\..*_(turen_offen|doors)$/],
  ["windows", /^binary_sensor\..*_(fenster|windows)$/],
  ["trunk", /^binary_sensor\..*_(kofferraum|trunk)$/],
  ["bonnet", /^binary_sensor\..*_(motorhaube|bonnet|hood)$/],
];

// A Volkswagen read out by the volkswagen_connect integration has no device tracker, no lock and no
// climate entity, and its entity ids follow the language Home Assistant ran in when it was set up.
// So its slots go by translation_key, which never changes (the lesson from #6). Checked against the
// source of rafaelhutter/ha-volkswagen-connect 0.5.40: there the primary engine's range carries the
// petrol icon and the secondary one the EV icon, which is the only place that says which is which.
const VW = "volkswagen_connect";
const VW_SLOTS = [
  ["battery", "sensor", ["soc", "state_of_charge", "battery_level_hv_value", "battery_state_report_soc"]],
  ["fuel", "sensor", ["fuel_level_current_level"]],
  ["range", "sensor", ["cruising_range_combined", "primary_range"]],
  ["erange", "sensor", ["electric_range", "cruising_range_secondary_engine"]],
  ["frange", "sensor", ["cruising_range_primary_engine"]],
  ["chargeState", "sensor", ["charging_state", "charging_state_report_current_charge_state"]],
  ["chargePower", "sensor", ["charge_power", "battery_state_report_charge_power"]],
  ["chargeLeft", "sensor", ["charge_time_remaining", "battery_state_report_remaining_charging_time_complete"]],
  ["chargeLimit", "sensor", ["target_soc", "settings_target_soc"]],
  // 0.5.40 has the plug as a sensor ("Connected"/"Disconnected"), older ones as a binary_sensor.
  ["cable", "binary_sensor", ["plug_connection"]],
  ["cable", "sensor", ["plug_connection"]],
  ["mileage", "sensor", ["odometer", "mileage", "mileage_value"]],
  ["inspDays", "sensor", ["inspection_due_days"]],
  ["inspKm", "sensor", ["inspection_due_km"]],
  ["oilDays", "sensor", ["oil_service_due_days"]],
  ["outside", "sensor", ["outside_temperature", "outdoor_temperature"]],
  ["updated", "sensor", ["last_report", "car_captured_time"]],
  ["image", "image", ["image", "image_view_front_left", "image_view_side_left"]],
];
// A Stellantis car (Opel, Peugeot, Citroën, Fiat, Jeep …) from andreadegiovine/homeassistant-stellantis-vehicles:
// a tracker, but entity ids in the setup language ("…_batterie"). Checked against its source (const.py,
// number.py, device_tracker.py): the domain is stellantis_vehicles, "autonomy" is the electric range,
// "battery_charging_end" a timestamp, "battery_charging_rate" km of range per hour (so no kW, left out),
// "battery_charging_limit" a number (a binary_sensor shares the key), and "doors" a lock contact
// (on = unlocked), not an open door.
const STELLANTIS = "stellantis_vehicles";
const STELLANTIS_SLOTS = [
  ["battery", "sensor", ["battery"]],
  ["fuel", "sensor", ["fuel"]],
  ["erange", "sensor", ["autonomy"]],
  ["frange", "sensor", ["fuel_autonomy"]],
  ["charging", "binary_sensor", ["battery_charging"]],
  ["cable", "binary_sensor", ["battery_plugged"]],
  ["chargeLeft", "sensor", ["battery_charging_end"]],
  ["chargeLimit", "number", ["battery_charging_limit"]],
  ["mileage", "sensor", ["mileage"]],
  ["inspDays", "sensor", ["days_before_maintenance"]],
  ["inspKm", "sensor", ["mileage_before_maintenance"]],
  ["outside", "sensor", ["temperature"]],
  ["trunk", "binary_sensor", ["door_trunk"]],
  ["tracker", "device_tracker", ["vehicle"]],
];
// Kia and Hyundai from Hyundai-Kia-Connect/kia_uvo (#49). Checked against its source (sensor.py, binary_sensor.py,
// device_tracker.py): the drive battery is "ev_battery_percentage", the 12 V one "car_battery_percentage" (never
// the car's charge level), the plug "ev_battery_is_plugged_in", charging "ev_battery_is_charging", the place "location".
const KIA = "kia_uvo";
const KIA_SLOTS = [
  ["battery", "sensor", ["ev_battery_percentage"]],
  ["fuel", "sensor", ["fuel_level"]],
  ["range", "sensor", ["total_driving_range"]],
  ["erange", "sensor", ["ev_driving_range"]],
  ["frange", "sensor", ["fuel_driving_range"]],
  ["charging", "binary_sensor", ["ev_battery_is_charging"]],
  ["cable", "binary_sensor", ["ev_battery_is_plugged_in"]],
  ["chargeLeft", "sensor", ["ev_estimated_current_charge_duration"]],
  ["mileage", "sensor", ["odometer"]],
  ["outside", "sensor", ["air_temperature"]],
  ["updated", "sensor", ["last_updated_at"]],
  ["trunk", "binary_sensor", ["trunk_is_open"]],
  ["bonnet", "binary_sensor", ["hood_is_open"]],
  ["tracker", "device_tracker", ["location"]],
];
const KIA_12V = "car_battery_percentage";
// smart #1/#3/#5 from DasBasti/SmartHashtag (A212, #49). Checked against its source (sensor.py, sensor_groups,
// binary_sensor.py, number.py, en.json): the drive battery is "remaining_battery_percent", the plug a sensor
// "is_charger_connected" (True/False), charging the enum "charging_status" (charging, dc_charging …); the 12 V
// battery's sensors all start with "main_batter" and are never the car's charge level. The tracker has no key.
const SMART = "smarthashtag";
const SMART_SLOTS = [
  ["battery", "sensor", ["remaining_battery_percent"]],
  ["range", "sensor", ["remaining_range"]],
  ["chargeState", "sensor", ["charging_status"]],
  ["cable", "sensor", ["is_charger_connected"]],
  ["chargePower", "sensor", ["charging_power"]],
  ["chargeLeft", "sensor", ["charging_time_remaining"]],
  ["chargeLimit", "sensor", ["charging_target_soc"]],
  ["chargeLimit", "number", ["charging_limit"]],
  ["mileage", "sensor", ["odometer"]],
  ["outside", "sensor", ["exterior_temperature"]],
  ["updated", "sensor", ["last_update"]],
  ["trunk", "binary_sensor", ["trunk_open_status"]],
];
const SMART_12V = /^main_batter/;
// Nissan from dan-r/HomeAssistant-NissanConnect (A221, #148). Checked against its source (sensor.py,
// binary_sensor.py, device_tracker.py): entity ids follow the language, the keys don't. "range_ac_off" and
// "range_ac_on" are the range with the air conditioning off and on, "fuel_range" a petrol car's; there is no lock
// entity, "doors_locked" is a lock contact (on = unlocked). A petrol car may have no fuel level at all.
const NISSAN = "nissan_connect";
const NISSAN_SLOTS = [
  ["battery", "sensor", ["battery_level"]],
  ["fuel", "sensor", ["fuel_level"]],
  ["range", "sensor", ["range_ac_off"]],
  ["rangeAc", "sensor", ["range_ac_on"]],
  ["frange", "sensor", ["fuel_range"]],
  ["charging", "binary_sensor", ["charging"]],
  ["cable", "binary_sensor", ["plugged"]],
  ["mileage", "sensor", ["odometer"]],
  ["outside", "sensor", ["external_temperature"]],
  ["updated", "sensor", ["last_updated"]],
  ["tracker", "device_tracker", ["location"]],
  // A231 (#148): horn, flash lights and the distance driven today and this month.
  ["horn", "button", ["honk_horn"]],
  ["flash", "button", ["flash_lights"]],
  ["distToday", "sensor", ["daily_distance"]],
  ["distMonth", "sensor", ["monthly_distance"]],
];
// Toyota from pytoyoda/ha_toyota, "Toyota EU community integration" (A233, #157). Checked against its source
// (sensor.py, binary_sensor.py, device_tracker.py, 4.1.0): electric, hybrid and petrol cars alike; doors, windows
// and locks are contacts per seat (device_class door, window, lock), the bonnet is "hood". No lock entity.
const TOYOTA = "toyota";
const TOYOTA_SLOTS = [
  ["battery", "sensor", ["battery_level", "phev_usable_battery_level"]],
  ["fuel", "sensor", ["fuel_level"]],
  ["range", "sensor", ["total_range"]],
  ["erange", "sensor", ["battery_range"]],
  ["frange", "sensor", ["fuel_range"]],
  ["chargeState", "sensor", ["charging_status"]],
  ["chargeLeft", "sensor", ["remaining_charge_time"]],
  ["mileage", "sensor", ["odometer"]],
  ["distToday", "sensor", ["current_day_statistics"]],
  ["distMonth", "sensor", ["current_month_statistics"]],
  ["tracker", "device_tracker", ["parking_location"]],
];
// Škoda from the Home Assistant core skoda integration (skoda-public-api) (A246, #172). Checked against its
// source (sensor.py, binary_sensor.py, number.py, switch.py, device_tracker.py): entity ids follow the setup
// language, the keys don't. The drive battery is "battery_percentage", the tank "fuel_level", the combined
// range "total_range" and the electric one "electric_range"; "remaining_time_to_full_battery" is a moment,
// the charge limit a number, the plug a binary_sensor ("charging_cable") and charging a switch. The lock is
// a binary_sensor with device_class lock and no key, doors and windows are contacts (door/window), trunk and
// bonnet device_class opening (so they never count as open, like A98 with the bonnet lock). The tracker has
// no key either and is found through the device, as is the lock.
const SKODA = "skoda";
const SKODA_SLOTS = [
  ["battery", "sensor", ["battery_percentage"]],
  ["fuel", "sensor", ["fuel_level"]],
  ["range", "sensor", ["total_range"]],
  ["erange", "sensor", ["electric_range"]],
  ["chargeState", "sensor", ["charging_state"]],
  ["chargePower", "sensor", ["charging_power"]],
  ["chargeLeft", "sensor", ["remaining_time_to_full_battery"]],
  ["chargeLimit", "number", ["charge_limit"]],
  ["cable", "binary_sensor", ["charging_cable"]],
  ["charging", "switch", ["charging"]],
  ["mileage", "sensor", ["mileage"]],
];
// Tesla from the core tesla_fleet integration and from teslemetry (A282, #194), which use the same keys. Checked
// against their source (sensor.py, binary_sensor.py, number.py, lock.py, climate.py, device_tracker.py, cover.py):
// "minutes_to_full_charge" is a moment, the cable a binary_sensor, charging the enum "charging_state". The charge
// port has a lock of its own ("charge_port_latch") and the trip a tracker of its own ("route"): neither is the car's.
const TESLA = ["tesla_fleet", "teslemetry"];
const TESLA_SLOTS = [
  ["battery", "sensor", ["charge_state_battery_level"]],
  ["range", "sensor", ["charge_state_battery_range"]],
  ["chargeState", "sensor", ["charge_state_charging_state"]],
  ["chargePower", "sensor", ["charge_state_charger_power"]],
  ["chargeLeft", "sensor", ["charge_state_minutes_to_full_charge"]],
  ["chargeLimit", "number", ["charge_state_charge_limit_soc"]],
  ["cable", "binary_sensor", ["charge_state_conn_charge_cable"]],
  ["mileage", "sensor", ["vehicle_state_odometer"]],
  ["outside", "sensor", ["climate_state_outside_temp"]],
  ["inside", "sensor", ["climate_state_inside_temp"]],
  ["lock", "lock", ["vehicle_state_locked"]],
  ["climate", "climate", ["driver_temp"]],
  ["tracker", "device_tracker", ["location"]],
];
/** Integrations whose cars are read by translation_key, which never changes with the language. */
const KNOWN = { [VW]: VW_SLOTS, [STELLANTIS]: STELLANTIS_SLOTS, [KIA]: KIA_SLOTS, [SMART]: SMART_SLOTS, [NISSAN]: NISSAN_SLOTS, [TOYOTA]: TOYOTA_SLOTS, [SKODA]: SKODA_SLOTS, [TESLA[0]]: TESLA_SLOTS, [TESLA[1]]: TESLA_SLOTS };

/**
 * What was picked by hand for a car (A231, #148, house setting carPick { [device]: { fuel, image } }): a fuel
 * sensor stands in for the tank when it is there, a picture of its own goes on top. The picture is an address
 * on this Home Assistant (/local/…) or an http(s) address, nothing else.
 */
export function carImageUrl(url) {
  const u = String(url || "").trim();
  if (/^\/(?!\/)[^\s]*$/.test(u) || /^https?:\/\/[^\s]+$/i.test(u)) return u;
  return null;
}
/** Sensors that can be a car's tank by hand (A231): in %, the car's own first, then fuel or tank ones, the rest only through the search. */
export function carFuelCandidates(hass, dev) {
  const name = (id) => String(hass.states[id]?.attributes?.friendly_name || id);
  const rank = { device: 0, fuel: 1, other: 2 };
  return Object.keys(hass.states || {})
    .filter((id) => id.startsWith("sensor.") && String(hass.states[id].attributes?.unit_of_measurement || "").trim() === "%" && hass.states[id].attributes?.device_class !== "battery" && hass.states[id].attributes?.device_class !== "humidity")
    .map((id) => ({ id, group: hass.entities?.[id]?.device_id === dev ? "device" : /fuel|tank|kraftstoff|benzin|diesel/i.test(`${id} ${name(id)}`) ? "fuel" : "other" }))
    .sort((a, b) => rank[a.group] - rank[b.group] || name(a.id).localeCompare(name(b.id)));
}
export function withCarPick(hass, slots, pick) {
  const out = { ...slots };
  if (pick?.fuel && hass.states?.[pick.fuel]) out.fuel = pick.fuel;
  return out;
}

/**
 * Minutes until the battery is full, or null (see chargeLeftMin). Volkswagen sends 65535 when it does
 * not know, other integrations send "invalid" or a negative number; none of those is a time to show.
 */
export function chargeMinutes(state) {
  return chargeLeftMin({ states: { x: { state: String(state), attributes: {} } } }, "x");
}

/** The known integration a car device comes from (see KNOWN), or null. */
export function carPlatform(hass, dev) {
  for (const e of Object.values(hass.entities || {})) if (e.device_id === dev && KNOWN[e.platform]) return e.platform;
  return null;
}
/** Does this device come from an integration we read by translation_key? */
export const isKnownCar = (hass, dev) => !!carPlatform(hass, dev);
/** Does this device come from volkswagen_connect? */
export const isVwCar = (hass, dev) => carPlatform(hass, dev) === VW;

function keySlots(hass, dev, slots) {
  const out = {};
  for (const e of Object.values(hass.entities || {})) {
    if (e.device_id !== dev || !e.translation_key || e.disabled_by) continue;
    const domain = e.entity_id.split(".")[0];
    for (const [slot, dom, keys] of slots) {
      if (!out[slot] && domain === dom && keys.includes(e.translation_key)) out[slot] = e.entity_id;
    }
  }
  return out;
}

// volkswagen_connect also passes on raw EU Data Act fields: no translation_key, diagnostic, off by default,
// the unique_id and (English) entity id ending in the field name. The plug's connection state is one of them.
const VW_PLUG = /^sensor\..*_charging_plug1_connectionstate$/;

/** The car's slots: by translation key for a known integration, by entity name for everyone else. */
export function carSlots(hass, dev) {
  const base = slotsOf(hass, dev, SLOTS);
  const platform = carPlatform(hass, dev);
  if (!platform) return base;
  const out = keySlots(hass, dev, KNOWN[platform]);
  if (platform === VW && !out.cable) {
    const plug = Object.values(hass.entities || {}).find((e) => e.device_id === dev && !e.disabled_by && VW_PLUG.test(e.entity_id));
    if (plug) out.cable = plug.entity_id;
  }
  // Only one kind of range (an electric car): that is the range.
  if ((platform === STELLANTIS || platform === TOYOTA) && !out.range) {
    if (out.erange && !out.frange) out.range = out.erange;
    else if (out.frange && !out.erange) out.range = out.frange;
  }
  // The 12 V battery of a Kia or Hyundai (it ends in _battery_level too) is never the car's charge level.
  if (platform === KIA && base.battery && hass.entities?.[base.battery]?.translation_key === KIA_12V) delete base.battery;
  // Nor is a smart's (A212).
  for (const k of Object.keys(base)) if (platform === SMART && SMART_12V.test(hass.entities?.[base[k]]?.translation_key || "")) delete base[k];
  // What a Tesla doesn't have must not be filled with the charge port's lock, the trip's tracker and the like.
  if (TESLA.includes(platform)) return out;
  // A petrol Nissan (no drive battery): its fuel range is the range (A231); an electric one the range with the
  // air conditioning off, or on when that is all it reports (A221).
  if (platform === NISSAN && out.frange && !out.battery) out.range = out.frange;
  if (platform === NISSAN && !out.range && out.rangeAc) out.range = out.rangeAc;
  for (const [k, v] of Object.entries(base)) if (!out[k]) out[k] = v;
  return out;
}

/**
 * Is the charging cable in: true (on, connected), false (off, disconnected), or null when the sensor
 * doesn't say (unavailable, unknown, missing, anything else).
 */
export function cableIn(hass, id) {
  const v = String(hass.states[id]?.state ?? "").trim().toLowerCase();
  if (v === "on" || v === "connected" || v === "true") return true;
  if (v === "off" || v === "disconnected" || v === "false") return false;
  return null;
}

/** What the car popup says about the plug while not charging: only what a plug sensor says, never a guess from the charging state. */
export const plugKey = (hass, s) => (cableIn(hass, s.cable) === true ? "car_plugged" : cableIn(hass, s.cable) === false ? "car_not_plugged" : "");

/** Is the car charging: its charging state says so, or its "charging" contact is on. */
export const carCharging = (hass, s) => /^(dc_)?charging$|^laden$/i.test(hass.states[s.chargeState]?.state || "") || hass.states[s.charging]?.state === "on";

/**
 * What stands open and what is unlocked, from the car's own contacts: a Volkswagen has no single
 * "doors" sensor but one per door, window, tailgate and bonnet, and its locks are binary sensors
 * (device class lock, so "on" means unlocked); Stellantis the same, with "doors" as its lock. Diagnostic
 * copies of doors and windows are left out, otherwise the same door would be counted twice. Locks come
 * from the plain sensors; only a car without any (volkswagen_connect keeps its per-door locks under
 * diagnostics) takes the diagnostic ones. A bonnet lock never counts: it often reports unlocked for good.
 * A tailgate or bonnet is named so.
 */
const TRUNK = /trunk|tailgate|kofferraum|heckklappe/i;
const BONNET = /bonnet|hood|motorhaube/i;
const TESLA_LIDS = { vehicle_state_rt: "car_trunk", vehicle_state_ft: "car_bonnet" };
export function carOpenings(hass, dev) {
  const open = new Set();
  const tesla = TESLA.includes(carPlatform(hass, dev));
  const plain = [];
  const diag = [];
  for (const e of Object.values(hass.entities || {})) {
    if (e.device_id !== dev) continue;
    // A Tesla's trunk and front trunk are covers.
    if (tesla && TESLA_LIDS[e.translation_key] && hass.states[e.entity_id]?.state === "open") open.add(TESLA_LIDS[e.translation_key]);
    if (!e.entity_id.startsWith("binary_sensor.")) continue;
    if (e.entity_category && e.entity_category !== "diagnostic") continue;
    const st = hass.states[e.entity_id];
    const dc = st?.attributes?.device_class;
    const what = `${e.translation_key || ""} ${e.entity_id}`;
    if (dc === "lock") {
      if (!BONNET.test(what)) (e.entity_category ? diag : plain).push(st);
    } else if ((!e.entity_category || tesla) && st?.state === "on") {
      if (dc === "door") open.add(TRUNK.test(what) ? "car_trunk" : BONNET.test(what) ? "car_bonnet" : "car_door");
      else if (dc === "window") open.add("car_window");
    }
  }
  const locks = plain.length ? plain : diag;
  return { open: [...open], locks: locks.length, unlocked: locks.filter((st) => st.state === "on").length };
}

/** Does the car say anything about its doors and windows? */
export function carHasContacts(hass, dev, s) {
  if (["doors", "windows", "trunk", "bonnet"].some((k) => hass.states[s[k]] && hass.states[s[k]].attributes?.device_class !== "lock")) return true;
  const tesla = TESLA.includes(carPlatform(hass, dev));
  return Object.values(hass.entities || {}).some((e) => e.device_id === dev && e.entity_id.startsWith("binary_sensor.") && (!e.entity_category || (tesla && e.entity_category === "diagnostic"))
    && ["door", "window"].includes(hass.states[e.entity_id]?.attributes?.device_class));
}

/**
 * The tiles of the car popup (#157, #148): doors and windows only with contacts, service only with a sensor, and
 * the distance today and this month in the places that leaves.
 */
export function carTiles(hass, dev, s) {
  const has = (k) => !!hass.states[s[k]];
  const out = ["lock", ...(carHasContacts(hass, dev, s) ? ["open"] : []), "km", ...(has("inspDays") || has("inspKm") ? ["service"] : [])];
  for (const k of ["distToday", "distMonth"]) if (out.length < 4 && has(k)) out.push(k);
  return out;
}

/** Cars: a device with a range sensor and a location, or one from a known integration (Volkswagen, Stellantis). */
export function carDevices(hass) {
  const out = [];
  const seen = new Set();
  for (const e of Object.values(hass.entities || {})) {
    if (!e.device_id || seen.has(e.device_id)) continue;
    const known = !!KNOWN[e.platform];
    if (!known && !/^sensor\..*_(reichweite|range)$/.test(e.entity_id)) continue;
    seen.add(e.device_id);
    const s = carSlots(hass, e.device_id);
    // Without a tracker there is no place on the map, but it is still a car.
    // A known car may report no level at all (a petrol Nissan without a fuel gauge): its tracker and range will do (A221).
    if (known ? (s.battery || s.fuel || s.tracker) && (s.range || s.erange || s.frange) : s.tracker && (s.battery || s.fuel)) {
      out.push(e.device_id);
    }
  }
  return out;
}
export const carOf = (hass, entityId) => {
  const dev = hass.entities?.[entityId]?.device_id;
  return dev && carDevices(hass).includes(dev) ? dev : null;
};
export function carName(hass, dev) {
  const d = hass.devices?.[dev];
  return d?.name_by_user || d?.name || "";
}
/** Short line for a tile: "82 % · 294 km" or "Lädt · 82 %". */
/**
 * What the car popup's ring shows (#128, A196): the drive battery, or the tank for a car that has none
 * (a petrol or diesel car). Hybrids and electric cars keep the battery.
 */
export const ringSlot = (s) => (!s?.battery && s?.fuel ? "fuel" : !s?.battery && !s?.fuel && (s?.range || s?.erange || s?.frange) ? "range" : "battery");

/** The level on the car tile's bar (A208): the same as the text, the drive battery or else the tank; null without one. */
export function carTilePct(hass, dev, pick) {
  const s = withCarPick(hass, carSlots(hass, dev), pick);
  const slot = ringSlot(s);
  const v = slot === "range" ? null : num(hass, s[slot]);
  return v == null ? null : Math.max(0, Math.min(100, v));
}

export function carText(hass, dev, pick) {
  const s = withCarPick(hass, carSlots(hass, dev), pick);
  const b = ringSlot(s) === "range" ? null : num(hass, s[ringSlot(s)]);
  const r = num(hass, s.range) ?? num(hass, s.erange) ?? num(hass, s.frange);
  const charging = carCharging(hass, s);
  return [charging ? t("car_charging") : null, b != null ? `${Math.round(b)} %` : null, r != null ? `${Math.round(r)} km` : null].filter(Boolean).join(" · ");
}

export function openCar(ctx, dev) {
  const hass = ctx.hass;
  const own = ctx.settings?.s?.carPick?.[dev] || {};
  const s = withCarPick(hass, carSlots(hass, dev), own);
  const ownImg = carImageUrl(own.image);
  const known = isKnownCar(hass, dev);
  const name = carName(hass, dev);
  const area = ctx.model.areaById.get(hass.devices?.[dev]?.area_id)?.name;

  const pic = h("img", { class: "hp-car-pic", alt: "" });
  const picBox = h("div", { class: "hp-car-stage" }, h("i", { class: "hp-car-floor" }), pic, h("span", { class: "hp-car-where" }));
  const rg = ring("hp-app-ring hp-car-ring");
  const bBig = h("b");
  // No drive battery but a tank: the ring shows the tank, and the tank bar on the right goes (#128).
  const onFuel = ringSlot(s) === "fuel";
  // Neither battery nor tank (a petrol Nissan without a fuel gauge, A221): the range big in a full ring.
  const onRange = ringSlot(s) === "range";
  const battDial = h("div", { class: "hp-car-dial" }, rg.svg, h("div", { class: "hp-app-center" }, h("span", { class: "hp-car-bolt" }, icon(onRange ? "mdi:map-marker-distance" : onFuel ? "mdi:gas-station" : "mdi:lightning-bolt")), bBig, h("small", {}, t(onRange ? "wb_range" : onFuel ? "car_fuel" : "car_battery"))));
  const fuelFill = h("i");
  const fuelVal = h("b");
  const fuel = h("div", { class: "hp-car-fuel" }, h("div", { class: "head" }, h("span", {}, icon("mdi:gas-station"), t("car_fuel")), fuelVal), h("div", { class: "bar" }, fuelFill));
  const range = h("div", { class: "hp-car-range" });
  const charge = h("div", { class: "hp-car-charge" });
  const hero = h("div", { class: "hp-car-hero" }, battDial, h("div", { class: "hp-car-side" }, range, s.fuel && !onFuel ? fuel : "", charge));

  const sLock = stat("mdi:car-key", t("car_locked"));
  const sOpen = stat("mdi:car-door", t("car_doors"));
  const sKm = stat("mdi:counter", t("car_mileage"));
  const sService = stat("mdi:wrench-clock", t("car_service"));
  const sToday = stat("mdi:calendar-today", `${t("car_distance")} · ${t("today")}`);
  const sMonth = stat("mdi:calendar-month-outline", `${t("car_distance")} · ${t("car_this_month")}`);
  // Only what this car has data for (#157, #148).
  const tiles = carTiles(hass, dev, s);
  const stats = h("div", { class: "hp-app-stats hp-pr-stats" }, ...tiles.map((k) => ({ lock: sLock, open: sOpen, km: sKm, service: sService, distToday: sToday, distMonth: sMonth })[k]));
  const trip = h("div", { class: "hp-car-trip" });
  const hints = h("div", { class: "hp-app-hints" });

  const sheet = openSheet(ctx, { title: name, subtitle: area, cls: "appliance car" });
  const clim = s.climate ? btn("mdi:fan", t("car_climate")) : null;
  clim?.addEventListener("click", () => {
    const on = ctx.hass.states[s.climate]?.state !== "off";
    ctx.hass.callService("climate", "set_hvac_mode", { entity_id: s.climate, hvac_mode: on ? "off" : (ctx.hass.states[s.climate].attributes.hvac_modes || []).find((m) => m !== "off") || "heat_cool" });
  });
  const heat = s.windowHeat ? btn("mdi:car-defrost-front", t("car_defrost")) : null;
  heat?.addEventListener("click", () => ctx.hass.callService("switch", "toggle", { entity_id: s.windowHeat }));
  // Only locking from here; unlocking needs the car's app and PIN.
  const lockB = s.lock ? twoTap(btn("mdi:lock-outline", t("car_lock_now")), () => ctx.hass.callService("lock", "lock", { entity_id: s.lock })) : null;
  const more = btn("mdi:home-assistant", t("more_short"));
  more.addEventListener("click", () => { sheet.close(); openMoreInfo(ctx.root, s.range || s.battery); });
  // With a wallbox at home, the charging popup is one tap away (instead of "More").
  const wb = wallboxes(hass)[0];
  const wbB = wb ? btn("mdi:ev-station", t("wb_title")) : null;
  wbB?.addEventListener("click", () => openWallbox(ctx, wb));
  const foot = h("div", { class: "hp-sheet-actions hp-app-foot hp-pr-foot" }, ...[clim, heat, lockB, wbB || more].filter(Boolean));
  // Horn and flash lights (Nissan, A231): two taps, so a brush against the screen never honks.
  const press = (id) => () => ctx.hass.callService("button", "press", { entity_id: id });
  const hornB = s.horn ? twoTap(h("button", { class: "hp-chip" }, icon("mdi:bullhorn-outline"), t("car_horn")), press(s.horn)) : null;
  const flashB = s.flash ? twoTap(h("button", { class: "hp-chip" }, icon("mdi:car-light-high"), t("car_flash")), press(s.flash)) : null;
  const acts = hornB || flashB ? h("div", { class: "hp-modes hp-pk-chips hp-car-acts" }, ...[hornB, flashB].filter(Boolean)) : "";
  sheet.body.append(picBox, hero, stats, trip, acts, hints, foot);

  const update = (hs) => {
    // No picture of its own (Stellantis): the one the tracker carries.
    const img = ownImg || hs.states[s.image]?.attributes.entity_picture || hs.states[s.tracker]?.attributes.entity_picture;
    if (img && pic.dataset.src !== img) { pic.dataset.src = img; pic.src = img; }
    picBox.classList.toggle("no-pic", !img);
    const tr = hs.states[s.tracker];
    const where = tr ? (tr.state === "home" ? t("car_home") : tr.state === "not_home" ? t("car_away") : fmtState(hs, tr) || tr.state) : "";
    picBox.querySelector(".hp-car-where").replaceChildren(icon(tr?.state === "home" ? "mdi:home-outline" : "mdi:map-marker-outline"), h("span", {}, where));
    const b = onRange ? null : num(hs, onFuel ? s.fuel : s.battery);
    const rangeKm = onRange ? num(hs, s.range) ?? num(hs, s.erange) ?? num(hs, s.frange) : null;
    rg.set(onRange ? (rangeKm != null ? 100 : 0) : b ?? 0);
    bBig.textContent = onRange ? (rangeKm != null ? `${Math.round(rangeKm)} km` : "–") : b != null ? `${Math.round(b)}%` : "–";
    const charging = carCharging(hs, s);
    hero.classList.toggle("charging", charging);
    hero.dataset.tone = b != null && b < (onFuel ? 15 : 20) ? "low" : "";
    const f = num(hs, s.fuel);
    fuelFill.style.width = `${f ?? 0}%`;
    fuelVal.textContent = f != null ? `${Math.round(f)} %` : "–";
    fuel.dataset.tone = f != null && f < 15 ? "low" : "";
    const r = num(hs, s.range);
    const er = num(hs, s.erange);
    const fr = num(hs, s.frange);
    range.replaceChildren(
      h("div", { class: "total" }, h("b", {}, r != null ? fmt(hs, r) : "–"), h("small", {}, "km")),
      // Without an electric range the petrol one is the whole range again: then just say what the number is (#157, #148).
      er == null || (er === r && fr == null) ? h("div", { class: "split" }, t("wb_range"))
        : h("div", { class: "split" }, h("span", { class: "e" }, icon("mdi:lightning-bolt"), `${fmt(hs, er)} km`), ...(fr != null ? [h("span", { class: "f" }, icon("mdi:gas-station"), `${fmt(hs, fr)} km`)] : [])));
    const lim = num(hs, s.chargeLimit);
    const left = chargeLeftMin(hs, s.chargeLeft);
    const pw = num(hs, s.chargePower);
    const cable = cableIn(hs, s.cable) === true;
    let ctext = "";
    if (charging) ctext = [t("car_charging"), pw ? `${fmt(hs, pw, 1)} kW` : null, left ? t("car_until", { time: clock(hs, new Date(Date.now() + left * 60000)) }) : lim ? t("car_to", { n: lim }) : null].filter(Boolean).join(" · ");
    else if (plugKey(hs, s)) ctext = t(plugKey(hs, s));
    charge.replaceChildren(...(ctext ? [icon(charging ? "mdi:ev-station" : cable ? "mdi:power-plug" : "mdi:power-plug-off-outline"), h("span", {}, ctext)] : []));
    charge.classList.toggle("on", charging);
    // Without a lock entity (Volkswagen, Stellantis) the locks are contacts, and "all locked" means none is open.
    const con = s.lock ? null : carOpenings(hs, dev);
    const hasLock = con ? con.locks > 0 : !!s.lock;
    const locked = con ? con.unlocked === 0 : hs.states[s.lock]?.state === "locked";
    sLock.set(hasLock ? (locked ? t("car_yes") : t("car_no")) : "–");
    sLock.classList.toggle("warn", hasLock && !locked);
    // A known integration's contacts tell what they are; otherwise the named slots, never a lock contact.
    const opens = known && con
      ? con.open.map((k) => t(k))
      : [["doors", "car_door"], ["windows", "car_window"], ["trunk", "car_trunk"], ["bonnet", "car_bonnet"]]
        .filter(([k]) => hs.states[s[k]]?.state === "on" && hs.states[s[k]].attributes?.device_class !== "lock").map(([, l]) => t(l));
    sOpen.set(opens.length ? opens.join(", ") : t("car_all_closed"));
    sOpen.classList.toggle("warn", opens.length > 0);
    const km = num(hs, s.mileage);
    sKm.set(km != null ? `${fmt(hs, km)} km` : "–");
    const days = num(hs, s.inspDays);
    const skm = num(hs, s.inspKm);
    sService.set(days != null ? t("car_in_days", { n: fmt(hs, days) }) : skm != null ? `${fmt(hs, skm)} km` : "–");
    sService.querySelector("small").textContent = days != null && skm != null ? `${t("car_service")} · ${fmt(hs, skm)} km` : t("car_service");
    const tk = num(hs, s.tripKm);
    const dToday = num(hs, s.distToday);
    const dMonth = num(hs, s.distMonth);
    sToday.set(dToday != null ? `${fmt(hs, dToday)} km` : "–");
    sMonth.set(dMonth != null ? `${fmt(hs, dMonth)} km` : "–");
    // What has a tile of its own isn't said again below.
    const rToday = tiles.includes("distToday") ? null : dToday;
    const rMonth = tiles.includes("distMonth") ? null : dMonth;
    trip.replaceChildren(...(tk != null ? [h("div", { class: "hp-label" }, t("car_last_trip")),
      h("div", { class: "row" }, h("span", {}, icon("mdi:map-marker-distance"), `${fmt(hs, tk)} km`), h("span", {}, icon("mdi:timer-outline"), `${fmt(hs, num(hs, s.tripMin))} min`),
        ...(num(hs, s.tripFuel) != null ? [h("span", {}, icon("mdi:gas-station-outline"), `${fmt(hs, num(hs, s.tripFuel), 1)} l/100`)] : []))]
      : rToday != null || rMonth != null ? [h("div", { class: "hp-label" }, t("car_distance")),
        h("div", { class: "row" }, ...(rToday != null ? [h("span", {}, icon("mdi:calendar-today"), `${t("today")} ${fmt(hs, rToday)} km`)] : []),
          ...(rMonth != null ? [h("span", {}, icon("mdi:calendar-month-outline"), `${t("car_this_month")} ${fmt(hs, rMonth)} km`)] : []))] : []));
    const list = [];
    if (opens.length) list.push(hint("mdi:car-door", t("car_open_hint", { what: opens.join(", ") }), true));
    if (hasLock && !locked) list.push(hint("mdi:lock-open-variant-outline", t("car_unlocked_hint")));
    if (days != null && days < 30) list.push(hint("mdi:wrench-outline", t("car_service_soon", { n: fmt(hs, days) })));
    const upd = hs.states[s.updated]?.state;
    if (!s.updated && (num(hs, s.inside) != null || num(hs, s.outside) != null)) list.push(h("div", { class: "hp-car-updated" }, icon("mdi:thermometer"), [[s.inside, "car_inside"], [s.outside, "car_outside"]]
      .filter(([id]) => num(hs, id) != null).map(([id, k]) => `${fmt(hs, num(hs, id), 0)}° ${t(k)}`).join(" · ")));
    if (upd && live(hs, s.updated)) list.push(h("div", { class: "hp-car-updated" }, icon("mdi:update"), t("car_updated", { when: ago(hs, upd) }), num(hs, s.outside) != null ? ` · ${fmt(hs, num(hs, s.outside), 0)}° ${t("car_outside")}` : "", num(hs, s.inside) != null ? ` · ${fmt(hs, num(hs, s.inside), 0)}° ${t("car_inside")}` : ""));
    hints.replaceChildren(...list);
    if (clim) {
      const on = hs.states[s.climate]?.state && hs.states[s.climate].state !== "off";
      clim.classList.toggle("lit", !!on);
      clim.querySelector("span").textContent = on ? t("car_climate_off") : t("car_climate");
    }
    heat?.classList.toggle("lit", hs.states[s.windowHeat]?.state === "on");
    if (lockB) lockB.hidden = locked || !live(hs, s.lock);
    // Three buttons side by side on one line; two or four as a 2×2 grid.
    const shown = [...foot.children].filter((b) => !b.hidden).length;
    foot.style.gridTemplateColumns = shown === 3 ? "repeat(3, minmax(0, 1fr))" : "";
  };
  update(hass);
  sheet.updaters.push(update);
}
