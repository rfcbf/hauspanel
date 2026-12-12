// Person popup (#63): where someone is (zone, address, distance from home) and what their phone's
// Companion app reports (battery, Wi-Fi, steps, ringer, activity). Opened by a tap on a person in
// the header. Optional: a faint map behind the big tile, from OpenStreetMap's raster tiles.
import { ruleOff } from "./rules.js";
import { h, icon, fmtState, formatDate } from "./util.js";
import { openMoreInfo } from "./domains.js";
import { openSheet } from "./dialogs.js";
import { t } from "./i18n.js";
import { stat, btn, ago, clock, fmt } from "./popkit.js";

const BAD = new Set(["unavailable", "unknown", ""]);
const live = (hass, id) => {
  const s = id && hass.states[id];
  return s && !BAD.has(s.state) ? s : null;
};
const updatedAt = (s) => Date.parse(s?.last_updated || s?.last_changed || "") || 0;

/**
 * The Companion app's sensors, by the id the app registers them with: the end of the registry's
 * unique_id, after the webhook id (`<webhook>_<sensor id>`, see mobile_app/webhook.py). That id
 * never changes with the phone's language, the entity id does. Checked on 30.11. against the app
 * sources: home-assistant/android (BatterySensorManager, ActivitySensorManager, GeocodeSensorManager,
 * NetworkSensorManager, StepsSensorManager, HealthConnectSensorManager, AudioSensorManager) and
 * home-assistant/iOS (WebhookSensorId, BatterySensor, PedometerSensor). The patterns on the entity
 * id are only the fallback for when the registry entries could not be read, and match English names.
 */
const SLOTS = [
  ["battery", "sensor", ["battery_level"], /_battery_level$/],
  ["batteryState", "sensor", ["battery_state"], /_battery_state$/],
  ["charging", "binary_sensor", ["is_charging"], /_is_charging$/],
  ["activity", "sensor", ["detected_activity", "activity"], /_(detected_)?activity$/],
  ["address", "sensor", ["geocoded_location"], /_geocoded_location$/],
  ["wifi", "sensor", ["wifi_connection", "connectivity_ssid"], /_(wifi_connection|ssid)$/],
  ["steps", "sensor", ["steps_sensor", "health_connect_steps", "pedometer_steps"], /_(daily_)?steps$/],
  ["ringer", "sensor", ["audio_sensor"], /_ringer_mode$/],
];

/** The person's trackers that come from the Companion app. */
export function personTrackers(hass, personId) {
  const list = hass.states[personId]?.attributes?.device_trackers || [];
  return list.filter((id) => hass.entities?.[id]?.platform === "mobile_app");
}

/** The phone to read: the one the person follows right now, else one in the person's state, else the freshest. */
export function pickTracker(hass, personId) {
  const ts = personTrackers(hass, personId);
  if (!ts.length) return null;
  const p = hass.states[personId];
  if (ts.includes(p?.attributes?.source)) return p.attributes.source;
  const same = ts.filter((id) => hass.states[id]?.state === p?.state);
  return (same.length ? same : ts).slice().sort((a, b) => updatedAt(hass.states[b]) - updatedAt(hass.states[a]))[0];
}

/** The phone's sensors as { slot: entity_id }, diagnostic ones included. `reg` maps entity_id → full registry entry. */
export function phoneSensors(hass, dev, reg = {}) {
  const out = {};
  if (!dev) return out;
  const ents = Object.values(hass.entities || {}).filter((e) => e.device_id === dev);
  for (const [slot, domain, ids, re] of SLOTS) {
    for (const e of ents) {
      if (!e.entity_id.startsWith(domain + ".")) continue;
      const uid = reg[e.entity_id]?.unique_id;
      if (uid ? ids.some((k) => uid.endsWith("_" + k)) : re.test(e.entity_id)) { out[slot] = e.entity_id; break; }
    }
  }
  // An app version or language we don't know: the battery still tells by its device class.
  if (!out.battery) {
    const b = ents.find((e) => e.entity_id.startsWith("sensor.") && hass.states[e.entity_id]?.attributes?.device_class === "battery");
    if (b) out.battery = b.entity_id;
  }
  return out;
}

/**
 * Distance and direction from the Proximity integration. Its sensors per tracked entity carry the
 * translation keys dist_to_zone and dir_of_travel and the unique_id `<entry>_<id>_<key>`, where id is the
 * tracked entity's registry id (or its entity id when it has none); see proximity/sensor.py. The person
 * comes first, then the tracker. Without registry entries: the tracked entity's object id in the sensor's.
 */
export function proximityOf(hass, ids, reg = {}) {
  const sens = Object.values(hass.entities || {}).filter((e) => e.platform === "proximity" && ["dist_to_zone", "dir_of_travel"].includes(e.translation_key));
  for (const id of ids.filter(Boolean)) {
    const idents = [reg[id]?.id, id].filter(Boolean);
    const obj = id.split(".")[1];
    const mine = (e) => {
      const uid = reg[e.entity_id]?.unique_id;
      if (uid) return idents.some((x) => uid.endsWith(`_${x}_${e.translation_key}`));
      return new RegExp(`(^|_)${obj.replace(/[^a-z0-9_]/gi, "")}(_|$)`).test(e.entity_id.split(".")[1]);
    };
    const dist = sens.find((e) => e.translation_key === "dist_to_zone" && mine(e));
    const dir = sens.find((e) => e.translation_key === "dir_of_travel" && mine(e));
    if (dist || dir) return { dist: dist?.entity_id || null, dir: dir?.entity_id || null };
  }
  return { dist: null, dir: null };
}

/** The entity ids whose full registry entries `personInfo` can use (unique ids tell the sensors apart). */
export function personRegIds(hass, personId) {
  const ts = personTrackers(hass, personId);
  const devs = new Set(ts.map((id) => hass.entities[id]?.device_id).filter(Boolean));
  return [personId, ...ts, ...Object.values(hass.entities || {})
    .filter((e) => devs.has(e.device_id) || (e.platform === "proximity" && e.translation_key))
    .map((e) => e.entity_id)].filter((v, i, a) => a.indexOf(v) === i);
}

const ACTIVITY = { still: "still", stationary: "still", tilting: null, walking: "walk", on_foot: "walk", running: "run", on_bicycle: "bike", cycling: "bike", in_vehicle: "car", automotive: "car" };
export const ACTIVITY_ICON = { still: "mdi:human-male", walk: "mdi:walk", run: "mdi:run", bike: "mdi:bike", car: "mdi:car" };
const NO_WIFI = /^(<not connected>|not connected|<unknown>)$/i;

/** Green, from 30 % amber, from 15 % red. */
export const batteryTone = (p) => (p == null ? "" : p < 15 ? "red" : p < 30 ? "amber" : "green");

/** The street of an address: the app's thoroughfare, else the first part without the house number. */
export function streetOf(addr, attrs = {}) {
  const th = attrs.thoroughfare || attrs.Thoroughfare;
  if (th) return th;
  const first = String(addr || "").split(",")[0].trim();
  return first.replace(/^\d+[a-z]?\s+/i, "").replace(/\s+\d+[a-z]?(\s*-\s*\d+[a-z]?)?$/i, "") || first;
}

/**
 * Everything the popup shows about a person, as plain values. `reg` maps entity_id → full registry
 * entry (from config/entity_registry/get_entries); without it the entity ids are read instead.
 */
export function personInfo(hass, personId, reg = {}) {
  const p = hass.states[personId];
  if (!p) return null;
  const tracker = pickTracker(hass, personId);
  const dev = tracker ? hass.entities[tracker]?.device_id : null;
  const s = phoneSensors(hass, dev, reg);
  const state = p.state;
  const tone = state === "home" ? "home" : state === "not_home" || BAD.has(state) ? "away" : "zone";
  const zone = tone === "home" ? hass.states["zone.home"]?.attributes?.friendly_name || null : tone === "zone" ? state : null;
  const info = {
    id: personId, name: p.attributes.friendly_name || personId, picture: p.attributes.entity_picture || null,
    state, tone, zone, since: p.last_changed || null, tracker, device: dev,
    deviceName: dev ? hass.devices?.[dev]?.name_by_user || hass.devices?.[dev]?.name || null : null,
    sensors: s,
  };
  const trS = hass.states[tracker];
  const geo = trS?.attributes?.latitude != null ? trS.attributes : p.attributes;
  if (Number.isFinite(geo?.latitude) && Number.isFinite(geo?.longitude)) {
    info.lat = geo.latitude;
    info.lon = geo.longitude;
    info.acc = Number.isFinite(geo.gps_accuracy) ? geo.gps_accuracy : null;
  }
  if (!tracker) return info;
  const addr = live(hass, s.address);
  if (addr && !/^(n\/a)$/i.test(addr.state)) {
    info.address = addr.state;
    info.street = streetOf(addr.state, addr.attributes);
  }
  const act = live(hass, s.activity);
  if (act) info.activity = ACTIVITY[act.state.toLowerCase()] ?? null;
  const b = live(hass, s.battery);
  if (b && Number.isFinite(Number(b.state))) {
    const level = Number(b.state);
    let st = live(hass, s.batteryState)?.state.toLowerCase().replace(/\s+/g, "_") || null;
    if (!["charging", "discharging", "full", "not_charging"].includes(st)) st = null;
    if (!st && live(hass, s.charging)) st = hass.states[s.charging].state === "on" ? "charging" : "discharging";
    info.battery = { level, state: st, charging: st === "charging", tone: batteryTone(level) };
  }
  const w = live(hass, s.wifi);
  if (w) info.wifi = NO_WIFI.test(w.state.trim()) ? null : w.state;
  const st = live(hass, s.steps);
  if (st && Number.isFinite(Number(st.state))) info.steps = Number(st.state);
  const r = live(hass, s.ringer)?.state;
  if (["normal", "silent", "vibrate"].includes(r)) info.ringer = r;
  const prox = proximityOf(hass, [personId, tracker], reg);
  const d = live(hass, prox.dist);
  if (d && Number.isFinite(Number(d.state))) {
    info.distance = { value: Number(d.state), unit: d.attributes?.unit_of_measurement || "m" };
    const dir = live(hass, prox.dir)?.state;
    if (["towards", "away_from"].includes(dir)) info.distance.dir = dir;
  }
  info.updated = Math.max(updatedAt(trS), updatedAt(hass.states[s.battery])) || null;
  return info;
}

/** A distance for people: metres from 1 km on as km; other units as they come. */
export function distanceParts(d) {
  if (!d) return null;
  if (d.unit === "m") return d.value >= 1000 ? { v: d.value / 1000, unit: "km", digits: d.value < 100000 ? 1 : 0 } : { v: d.value, unit: "m", digits: 0 };
  return { v: d.value, unit: d.unit, digits: d.value < 100 ? 1 : 0 };
}

// ---- the map behind the big tile (opt-in, house setting personMap)

export const TILE = 256;
export const MAP_ZOOM = 15;
/** OpenStreetMap's own raster tiles, the URL its tile usage policy asks for. */
export const tileUrl = ({ z, x, y }) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;

/** Web Mercator: latitude/longitude → tile coordinates (with the fraction) at zoom z. */
export function tileXY(lat, lon, z) {
  const n = 2 ** z;
  const r = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return { x: ((lon + 180) / 360) * n, y: ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n };
}

/** Metres per screen pixel at a latitude and zoom. */
export const metersPerPixel = (lat, z) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (TILE * 2 ** z);

/**
 * The tiles that cover a box of w × h pixels with the point (lat, lon) at (ax, ay) inside it, each with
 * where it goes: { z, x, y, left, top }. Only what the box shows, nothing ahead (the tile policy forbids prefetching).
 */
export function mapTiles(lat, lon, z, w, hgt, ax, ay) {
  const n = 2 ** z;
  const p = tileXY(lat, lon, z);
  const left = p.x * TILE - ax;
  const top = p.y * TILE - ay;
  const out = [];
  for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + hgt - 1) / TILE); ty++) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w - 1) / TILE); tx++) {
      out.push({ z, x: ((tx % n) + n) % n, y: ty, left: Math.round(tx * TILE - left), top: Math.round(ty * TILE - top) });
    }
  }
  return out;
}

// ---- the popup

const RINGER = { normal: ["mdi:bell-ring-outline", "pe_r_normal"], silent: ["mdi:bell-off-outline", "pe_r_silent"], vibrate: ["mdi:vibrate", "pe_r_vibrate"] };
const BATT_STATE = { charging: "pe_charging", discharging: "pe_discharging", full: "pe_full", not_charging: "pe_not_charging" };

/** When, short: the time today, else the weekday and time. */
function sinceText(hass, when) {
  const d = new Date(when);
  if (!Number.isFinite(d.getTime())) return "";
  const today = new Date().toDateString() === d.toDateString();
  return today ? clock(hass, d) : `${formatDate(hass, d, { weekday: "short" })} ${clock(hass, d)}`;
}

/** Opens the popup for a person. `color` is the avatar colour the header uses when there is no picture. */
// ---- travel time home (#126): a Waze or Google travel time sensor picked for a person

/** The integrations whose sensors say how long a drive takes (homeassistant/components/<platform>/sensor.py). */
export const TRAVEL_PLATFORMS = ["waze_travel_time", "google_travel_time"];

/** Every travel time sensor, by its integration in the registry, never by its name. */
export const travelSensors = (hass) => Object.values(hass.entities || {})
  .filter((e) => TRAVEL_PLATFORMS.includes(e.platform) && e.entity_id.startsWith("sensor.") && hass.states?.[e.entity_id])
  .map((e) => e.entity_id).sort();

/** A duration state in minutes: Waze counts minutes, Google seconds (both device_class duration). */
export function durationMinutes(state, unit) {
  const v = Number(state);
  if (state == null || state === "" || !Number.isFinite(v)) return null;
  const k = { s: 1 / 60, min: 1, h: 60, d: 1440 }[unit || "min"];
  return k ? v * k : null;
}

/**
 * The way home for a person: { id, minutes } while they are away and their picked sensor has a value, else null.
 * Only a sensor of a travel time integration counts, whatever is stored.
 */
export function travelTime(hass, personId, picks) {
  const id = picks?.[personId];
  if (!id || !travelSensors(hass).includes(id)) return null;
  const ps = hass.states?.[personId]?.state;
  if (!ps || ps === "home" || ps === "unavailable" || ps === "unknown") return null;
  const st = hass.states[id];
  const minutes = durationMinutes(st?.state, st?.attributes?.unit_of_measurement);
  return minutes == null ? null : { id, minutes };
}

/** "23 min", "1 h 5 min". */
export function travelText(minutes) {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

export function openPerson(ctx, personId, color = "#f3b37a") {
  let reg = {};
  const name = ctx.hass.states[personId]?.attributes?.friendly_name || personId;
  const sheet = openSheet(ctx, { title: name, subtitle: " ", cls: "appliance person" });
  const avatar = h("div", { class: "hp-pe-av" });
  sheet.head.prepend(avatar);

  const face = h("div", { class: "face" });
  const badge = h("div", { class: "badge" });
  const pic = h("div", { class: "hp-pe-pic" }, h("i", { class: "ring" }), face, badge);
  const pill = h("span", { class: "hp-pe-pill" });
  const zone = h("div", { class: "hp-pe-zone" });
  const addr = h("div", { class: "hp-pe-addr" });
  const dist = h("div", { class: "hp-pe-dist" });
  const map = h("div", { class: "hp-pe-map", "aria-hidden": "true" });
  const loc = h("span", { class: "hp-pe-loc" }, h("i", { class: "acc" }), h("i", { class: "pulse" }), h("i", { class: "dot" }, icon("mdi:home")));
  const attr = h("a", { class: "hp-pe-attr", href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" }, "© OpenStreetMap contributors");
  const hero = h("div", { class: "hp-pe-hero" }, map, loc, attr, pic, h("div", { class: "hp-pe-where" }, pill, zone, addr, dist));

  const sBatt = stat("mdi:cellphone", t("pe_battery"));
  const meter = h("i");
  sBatt.querySelector("div").append(h("span", { class: "hp-pe-meter" }, meter));
  const sDist = stat("mdi:map-marker-distance", t("pe_from_home"));
  const sWifi = stat("mdi:wifi", t("pe_wifi"));
  const sSteps = stat("mdi:shoe-print", t("pe_steps"));
  const sRing = stat("mdi:bell-ring-outline", t("pe_ringer"));
  const sAct = stat("mdi:walk", t("pe_activity"));
  const sWay = stat("mdi:car-clock", t("pe_way_home"));
  const stats = h("div", { class: "hp-app-stats hp-pr-stats hp-pe-stats" }, sWay, sBatt, sDist, sWifi, sSteps, sRing, sAct);
  const upd = h("div", { class: "hp-pe-upd" });
  const onMap = btn("mdi:map-outline", t("pe_on_map"));
  // With the map behind the card switched on, the big map in HausPanel; otherwise Home Assistant's dialog (#75).
  onMap.addEventListener("click", () => {
    const own = !!ctx.settings?.s?.personMap && personInfo(ctx.hass, personId)?.lat != null;
    sheet.close();
    if (own) openPersonMap(ctx, personId);
    else openMoreInfo(ctx.root, personId);
  });
  const more = btn("mdi:home-assistant", t("more_short"));
  // With the map switched off by an admin, no way to the map in Home Assistant either.
  onMap.hidden = ruleOff(ctx, "personMap");
  const foot = h("div", { class: "hp-sheet-actions hp-app-foot hp-pr-foot" }, onMap, more);
  sheet.body.append(hero, stats, upd, foot);

  // The map: a few tiles of one zoom level, only while the house setting is on and there is a position.
  let mapKey = "";
  let mapBroken = false;
  const drawMap = (info) => {
    const want = !!ctx.settings?.s?.personMap && !ruleOff(ctx, "personMap") && info.lat != null && !mapBroken;
    const w = hero.clientWidth;
    const hh = hero.clientHeight;
    if (!want || !w || !hh) {
      hero.classList.remove("mapped");
      if (!want) { map.replaceChildren(); mapKey = ""; }
      return;
    }
    const ax = w - Math.min(72, w * 0.14);
    const ay = hh / 2;
    const p = tileXY(info.lat, info.lon, MAP_ZOOM);
    const key = `${Math.round(p.x * TILE)},${Math.round(p.y * TILE)},${w},${hh}`;
    const mpp = metersPerPixel(info.lat, MAP_ZOOM);
    const r = info.acc ? Math.max(10, Math.min(70, info.acc / mpp)) : 0;
    loc.style.left = `${ax}px`;
    loc.style.top = `${ay}px`;
    loc.style.setProperty("--r", `${r}px`);
    if (key === mapKey) return;
    mapKey = key;
    let pending = 0;
    const imgs = mapTiles(info.lat, info.lon, MAP_ZOOM, w, hh, ax, ay).map((tl) => {
      pending++;
      // The tile policy wants a Referer from web pages; Home Assistant's own page may send none.
      const img = h("img", { alt: "", draggable: "false", referrerpolicy: "strict-origin-when-cross-origin", style: { left: `${tl.left}px`, top: `${tl.top}px` } });
      img.addEventListener("load", () => { if (--pending === 0 && !mapBroken) hero.classList.add("mapped"); });
      img.addEventListener("error", () => { mapBroken = true; hero.classList.remove("mapped"); map.replaceChildren(); });
      img.src = tileUrl(tl);
      return img;
    });
    map.replaceChildren(...imgs);
  };

  const update = (hs) => {
    const info = personInfo(hs, personId, reg);
    if (!info) return;
    const status = info.tone === "home" ? t("car_home") : info.tone === "zone" ? t("pe_zone") : t("car_away");
    sheet.head.querySelector(".hp-sheet-title").textContent = info.name;
    const sub = sheet.head.querySelector(".hp-sheet-sub");
    if (sub) sub.textContent = info.since ? `${status} · ${t("pe_since", { time: sinceText(hs, info.since) })}` : status;
    const letter = info.name.charAt(0).toUpperCase();
    for (const el of [avatar, face]) {
      el.textContent = info.picture ? "" : letter;
      el.style.backgroundImage = info.picture ? `url("${info.picture}")` : "";
      el.style.backgroundColor = info.picture ? "" : color;
    }
    hero.dataset.tone = info.tone;
    badge.hidden = !info.activity;
    badge.replaceChildren(...(info.activity ? [icon(ACTIVITY_ICON[info.activity])] : []));
    badge.title = info.activity ? t(`pe_a_${info.activity}`) : "";
    pill.textContent = status;
    zone.textContent = info.zone || info.street || (fmtState(hs, hs.states[personId]) ?? status);
    addr.textContent = info.address && info.address !== zone.textContent ? info.address : "";
    addr.hidden = !addr.textContent;
    const dp = distanceParts(info.distance);
    const dtext = dp ? `${fmt(hs, dp.v, dp.digits)} ${dp.unit}` : "";
    const showDist = dp && info.tone !== "home";
    dist.replaceChildren(...(showDist ? [icon("mdi:arrow-right"), h("span", {}, [`${dtext} ${t("pe_from_home")}`, info.distance.dir ? t(info.distance.dir === "towards" ? "pe_towards" : "pe_away_from") : null].filter(Boolean).join(" · "))] : []));
    dist.hidden = !showDist;
    loc.classList.toggle("house", info.tone === "home");

    const b = info.battery;
    sBatt.hidden = !b;
    if (b) {
      sBatt.set(`${Math.round(b.level)} %`);
      sBatt.querySelector("small").textContent = b.state ? `${t("pe_battery")} · ${t(BATT_STATE[b.state])}` : t("pe_battery");
      sBatt.dataset.tone = b.tone;
      sBatt.querySelector("ha-icon").setAttribute("icon", b.charging ? "mdi:battery-charging" : "mdi:cellphone");
      meter.style.width = `${Math.max(0, Math.min(100, b.level))}%`;
    }
    // At home the distance says nothing.
    sDist.hidden = !showDist;
    if (showDist) sDist.set(dtext);
    sWifi.hidden = info.wifi === undefined;
    if (info.wifi !== undefined) {
      sWifi.set(info.wifi || t("pe_mobile"));
      sWifi.querySelector("small").textContent = info.wifi ? t("pe_wifi") : t("pe_no_wifi");
      sWifi.querySelector("ha-icon").setAttribute("icon", info.wifi ? "mdi:wifi" : "mdi:signal-cellular-3");
    }
    sSteps.hidden = info.steps == null;
    if (info.steps != null) sSteps.set(fmt(hs, info.steps));
    sRing.hidden = !info.ringer;
    if (info.ringer) {
      sRing.set(t(RINGER[info.ringer][1]));
      sRing.querySelector("ha-icon").setAttribute("icon", RINGER[info.ringer][0]);
    }
    sAct.hidden = !info.activity;
    if (info.activity) {
      sAct.set(t(`pe_a_${info.activity}`));
      sAct.querySelector("ha-icon").setAttribute("icon", ACTIVITY_ICON[info.activity]);
    }
    // How long the way home takes, only while away (#126).
    const way = travelTime(hs, personId, ctx.settings?.s?.personTravel);
    sWay.hidden = !way;
    if (way) sWay.set(travelText(way.minutes));
    stats.hidden = [...stats.children].every((c) => c.hidden);
    upd.replaceChildren(...(info.tracker && info.updated ? [icon("mdi:clock-outline"), h("span", {}, t("pe_data_from", { device: info.deviceName || hs.states[info.tracker]?.attributes?.friendly_name || info.tracker, when: ago(hs, new Date(info.updated)) }))] : []));
    more.hidden = !info.tracker;
    more.onclick = () => { sheet.close(); openMoreInfo(ctx.root, info.tracker); };
    foot.style.gridTemplateColumns = info.tracker ? "" : "minmax(0, 1fr)";
    drawMap(info);
  };
  update(ctx.hass);
  sheet.updaters.push(update);
  // The sheet has its size only once it is on screen; the map needs it.
  requestAnimationFrame(() => update(ctx.hass));
  // Unique ids tell the app's sensors apart in any language (entity ids follow the language at setup).
  ctx.hass.callWS?.({ type: "config/entity_registry/get_entries", entity_ids: personRegIds(ctx.hass, personId) })
    .then((r) => { reg = Object.fromEntries(Object.entries(r || {}).filter(([, v]) => v)); update(ctx.hass); })
    .catch(() => {});
  return sheet;
}

// ---- the big map (#75): the person in the middle, zones as circles, the other people with their picture

/** Tile coordinates (with the fraction) → latitude/longitude at zoom z. */
export function tileToLatLon(x, y, z) {
  const n = 2 ** z;
  return { lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI, lon: (x / n) * 360 - 180 };
}

/** Where a point lands in a box of w × h whose middle shows the tile point (cx, cy) at zoom z, in pixels. */
export function pixelOf(lat, lon, cx, cy, z, w, hgt) {
  const p = tileXY(lat, lon, z);
  return { left: (p.x - cx) * TILE + w / 2, top: (p.y - cy) * TILE + hgt / 2 };
}

/** Zones as circles: { id, name, left, top, r } in pixels, the passive ones left out. */
export function zoneCircles(hass, cx, cy, z, w, hgt) {
  return Object.keys(hass.states).filter((id) => id.startsWith("zone.")).map((id) => {
    const a = hass.states[id].attributes || {};
    if (a.latitude == null || a.longitude == null || a.passive) return null;
    const pos = pixelOf(a.latitude, a.longitude, cx, cy, z, w, hgt);
    return { id, name: a.friendly_name || id, left: pos.left, top: pos.top, r: Math.max(6, (a.radius || 100) / metersPerPixel(a.latitude, z)) };
  }).filter(Boolean);
}

export const MAP_MIN_ZOOM = 3;
export const MAP_MAX_ZOOM = 18;

/** The big map in HausPanel: drag to move, + and − to zoom, OpenStreetMap's tiles only for what shows. */
export function openPersonMap(ctx, personId) {
  const hass = ctx.hass;
  const start = personInfo(hass, personId);
  if (!start || start.lat == null) return openMoreInfo(ctx.root, personId);
  const sheet = openSheet(ctx, { title: start.name, subtitle: t("pe_on_map"), cls: "tall person-map" });
  const tiles = h("div", { class: "hp-pm-tiles" });
  const zones = h("div", { class: "hp-pm-zones" });
  const people = h("div", { class: "hp-pm-people" });
  const plus = h("button", { class: "hp-round", "aria-label": "+" }, icon("mdi:plus"));
  const minus = h("button", { class: "hp-round", "aria-label": "−" }, icon("mdi:minus"));
  const mine = h("button", { class: "hp-round", "aria-label": start.name }, icon("mdi:crosshairs-gps"));
  const attr = h("a", { class: "hp-pm-attr", href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" }, "© OpenStreetMap contributors");
  const view = h("div", { class: "hp-pm-view" }, tiles, zones, people, h("div", { class: "hp-pm-ctl" }, plus, minus, mine), attr);
  sheet.body.append(view);
  let z = MAP_ZOOM;
  let c = tileXY(start.lat, start.lon, z);
  const cache = new Map();
  let frame = 0;
  const draw = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const w = view.clientWidth;
      const hh = view.clientHeight;
      if (!w || !hh) return;
      const ll = tileToLatLon(c.x, c.y, z);
      const want = mapTiles(ll.lat, ll.lon, z, w, hh, w / 2, hh / 2);
      const keep = new Set();
      for (const tl of want) {
        const key = `${tl.z}/${tl.x}/${tl.y}`;
        keep.add(key);
        let img = cache.get(key);
        if (!img) {
          img = h("img", { alt: "", draggable: "false", referrerpolicy: "strict-origin-when-cross-origin" });
          img.src = tileUrl(tl);
          cache.set(key, img);
        }
        img.style.left = `${tl.left}px`;
        img.style.top = `${tl.top}px`;
        if (img.parentNode !== tiles) tiles.append(img);
      }
      for (const [key, img] of cache) if (!keep.has(key)) { img.remove(); cache.delete(key); }
      zones.replaceChildren(...zoneCircles(ctx.hass, c.x, c.y, z, w, hh).map((zn) =>
        h("div", { class: "hp-pm-zone", title: zn.name, style: { left: `${zn.left}px`, top: `${zn.top}px`, width: `${zn.r * 2}px`, height: `${zn.r * 2}px` } }, h("span", {}, zn.name))));
      people.replaceChildren(...Object.keys(ctx.hass.states).filter((id) => id.startsWith("person.")).map((id) => {
        const p = personInfo(ctx.hass, id);
        if (!p || p.lat == null) return null;
        const pos = pixelOf(p.lat, p.lon, c.x, c.y, z, w, hh);
        return h("div", { class: `hp-pm-person ${id === personId ? "me" : ""}`, title: p.name, style: { left: `${pos.left}px`, top: `${pos.top}px`,
          backgroundImage: p.picture ? `url("${p.picture}")` : "" } }, p.picture ? "" : p.name.charAt(0).toUpperCase());
      }).filter(Boolean));
    });
  };
  const zoom = (d) => {
    const nz = Math.max(MAP_MIN_ZOOM, Math.min(MAP_MAX_ZOOM, z + d));
    if (nz === z) return;
    const f = 2 ** (nz - z);
    c = { x: c.x * f, y: c.y * f };
    z = nz;
    for (const img of cache.values()) img.remove();
    cache.clear();
    draw();
  };
  plus.addEventListener("click", () => zoom(1));
  minus.addEventListener("click", () => zoom(-1));
  mine.addEventListener("click", () => {
    const p = personInfo(ctx.hass, personId);
    if (p?.lat != null) { c = tileXY(p.lat, p.lon, z); draw(); }
  });
  // Drag to move.
  let drag = null;
  view.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, a")) return;
    drag = { x: e.clientX, y: e.clientY, c: { ...c } };
    try { view.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  view.addEventListener("pointermove", (e) => {
    if (!drag) return;
    c = { x: drag.c.x - (e.clientX - drag.x) / TILE, y: drag.c.y - (e.clientY - drag.y) / TILE };
    draw();
  });
  const end = () => { drag = null; };
  view.addEventListener("pointerup", end);
  view.addEventListener("pointercancel", end);
  view.addEventListener("wheel", (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  sheet.updaters.push(() => draw());
  requestAnimationFrame(draw);
  return sheet;
}
