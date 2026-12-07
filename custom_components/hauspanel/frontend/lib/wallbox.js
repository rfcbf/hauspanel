// Wallbox popup: power flowing from the wallbox into the car (green when the sun pays for it), this charge in kWh
// and euros, the car's battery and when it will be full, the charger's own charge mode and charge
// limit where it has them, and start/stop charging (two taps).
import { h, icon, formatTime } from "./util.js";
import { openMoreInfo, roundBtn } from "./domains.js";
import { openSheet } from "./dialogs.js";
import { watts, formatWatts } from "./usage.js";
import { carDevices, carName, carSlots, cableIn, carCharging } from "./car.js";
import { t } from "./i18n.js";
import { svgEl, num, live, slotsOf, stat, hint, btn, twoTap, fmt, chargeLeftMin } from "./popkit.js";
import { solarRates } from "./energy.js";

const SLOTS = [
  ["online", /^binary_sensor\..*_status$/],
  ["plug", /^binary_sensor\..*_plug$/],
  ["charging", /^binary_sensor\..*_charging_state$/],
  ["power", /^sensor\..*_charging_power$/],
  ["session", /^sensor\..*_session_energy$/],
  ["total", /^sensor\..*_total_energy$/],
  ["current", /^sensor\..*_max_current$/],
  ["target", /^sensor\..*_energy_target$/],
];
// A SolaX HAC over the solax_modbus integration names its sensors differently and has no plug or
// charging binary sensor at all; what the charger is doing comes from its Run Mode sensor instead.
// Its Charger Use Mode select is what decides whether it charges at all (Stop, Fast, ECO, Green).
// Only used for entities of that integration, so these names can't catch anyone else's sensors.
const SOLAX = "solax_modbus";
const SOLAX_SLOTS = [
  ["power", /^sensor\..*_charge_power_total$/],
  ["session", /^sensor\..*_charge_added$/],
  ["total", /^sensor\..*_charge_added_(cumulative|total)$/],
  ["runmode", /^sensor\..*_run_mode$/],
  ["usemode", /^select\..*_charger_use_mode$/],
];
// Run Mode values that say a car is sitting at the charger (the charger knows a lot more of them,
// like Faulted or Unavailable; those say nothing about a car, so they fall through to the sensors).
const PLUGGED_MODES = new Set(["preparing", "finishing", "suspended ev", "suspended evse", "charge paused", "stopping", "occupied"]);
// evcc over the ha-evcc integration gives every charge point its own device and names its entities
// after evcc's own values, so none of the names above fit; session energy happens to be the same.
// It also knows the car's charge level, range, charge limit and remaining time without a car
// integration, and which car is standing there: that is its vehicle select (checked against the
// source of marq24/ha-evcc, Tag LP_VEHICLENAME, json key vehicleName, so the id ends in
// "_vehicle_name"; it says "null" when evcc knows of no car, and carries the car's title in its
// "vehicle" attribute). Its charge mode select is the only select on a charge point whose name ends
// in "_mode" (the others are always_charge, phases_configured, min/max_current, vehicle_name and
// limit_soc; battery_mode sits on evcc's site device, which is never a wallbox). Same rule as
// above: this list only ever sees entities of that integration, so it can't catch anyone else's.
const EVCC = "evcc_intg";
const EVCC_SLOTS = [
  ["power", /^sensor\..*_charge_power$/],
  ["total", /^sensor\..*_charge_total_import$/],
  ["plug", /^binary_sensor\..*_connected$/],
  ["charging", /^binary_sensor\..*_charging$/],
  ["vsoc", /^sensor\..*_vehicle_soc$/],
  ["vrange", /^sensor\..*_vehicle_range$/],
  ["vlimit", /^number\..*_limit_soc$/],
  ["vleft", /^sensor\..*_charge_remaining_duration$/],
  ["vname", /^select\..*_vehicle_name$/],
  ["usemode", /^select\..*_mode$/],
];
// A Fronius Wattpilot over mk-maddin/wattpilot-HA (domain "wattpilot", checked against v0.4.1): its charging
// power is the usual "_charging_power", the charge since plugging in is "Connection Charged" and the meter
// "Totally Charged" (both Wh). The entity ids are the charger's name plus these names; the plug state
// sensor carConnected has no name of its own, so its id ends in "_carconnected" (no car, charging,
// ready, complete), the car state in "_carstate" (Idle, Charging, Wait Car, Complete …). Charging Mode
// (Default, Eco, Next Trip) is the charge mode, Max Charging Current the current per phase (6 to 16 or
// 32 A), and Start/Stop Charging press its force state (the "…_force" start is left out on purpose).
const WATTPILOT = "wattpilot";
const WATTPILOT_SLOTS = [
  ["session", /^sensor\..*_connection_charged$/],
  ["total", /^sensor\..*_totally_charged$/],
  ["carconn", /^sensor\..*_carconnected$/],
  ["carstate", /^sensor\..*_carstate$/],
  ["usemode", /^select\..*_charging_mode$/],
  ["amps", /^number\..*_max_charging_current$/],
  ["startbtn", /^button\..*_start_charging$/],
  ["stopbtn", /^button\..*_stop_charging$/],
];
/** Extra names an integration brings along, tried before the usual ones. */
const EXTRA_SLOTS = { [SOLAX]: SOLAX_SLOTS, [EVCC]: EVCC_SLOTS, [WATTPILOT]: WATTPILOT_SLOTS };
// What makes a charging power sensor, per integration.
const POWER_RE = { [SOLAX]: /^sensor\.(.*)_charge_power_total$/, [EVCC]: /^sensor\.(.*)_charge_power$/ };

/** What a Run Mode sensor says: "charging", "plugged", "ready", or null when we can't tell. */
export function runModeState(state) {
  const v = String(state ?? "").trim().toLowerCase().replace(/[_-]+/g, " ");
  if (v === "charging") return "charging";
  if (v === "available") return "ready";
  return PLUGGED_MODES.has(v) ? "plugged" : null;
}

/**
 * What a Wattpilot says about the car: "charging", "plugged", "ready" (no car) or null (no data). From
 * carConnected (no car, charging, ready, complete), else from the car state (Idle, Charging, Wait Car,
 * Complete; Unknown and Error say nothing about a car).
 */
export function wattpilotState(conn, car) {
  const v = String(conn ?? "").trim().toLowerCase().replace(/[_-]+/g, " ");
  if (v === "charging") return "charging";
  if (v === "ready" || v === "complete") return "plugged";
  if (v === "no car") return "ready";
  const c = String(car ?? "").trim().toLowerCase().replace(/[_-]+/g, " ");
  if (c === "charging") return "charging";
  if (c === "wait car" || c === "complete") return "plugged";
  if (c === "idle") return "ready";
  return null;
}

/** What the charger itself says (SolaX Run Mode, Wattpilot plug state): "charging", "plugged", "ready" or null. */
export function chargerState(hass, s) {
  return runModeState(hass.states[s.runmode]?.state) || wattpilotState(hass.states[s.carconn]?.state, hass.states[s.carstate]?.state);
}

/**
 * The wallbox's own start and stop buttons (Wattpilot), only when it has both: which one a tap presses,
 * by what it does now. null without them.
 */
export function startStop(hass, s) {
  if (!s.startbtn || !s.stopbtn) return null;
  const stop = chargerState(hass, s) === "charging";
  return { stop, id: stop ? s.stopbtn : s.startbtn };
}

/**
 * The charge modes a charger offers, the current one marked: [{ value, label, active }].
 * null when there is no such select, it reports nothing, or it offers nothing to pick from.
 */
export function useModes(hass, id) {
  const st = id ? hass.states[id] : null;
  if (!st || ["unavailable", "unknown"].includes(st.state)) return null;
  const list = st.attributes?.options;
  if (!Array.isArray(list) || !list.length) return null;
  // The label follows Home Assistant's own translation of the option when it has one.
  return list.map((value) => ({ value, label: hass.formatEntityState?.({ ...st, state: value }) || String(value), active: value === st.state }));
}

/** How long a charge still has to run, in minutes (see chargeLeftMin), or null. */
export const chargeMinutes = (hass, id) => chargeLeftMin(hass, id);

/**
 * Where minus (-1) or plus (1) takes a number entity, within its own min, max and step.
 * null when it can't move: at the end of its range, not reachable, or not a number at all.
 * `from` is the value a tap before this one has already picked but not sent yet.
 */
export function limitStep(hass, id, dir, from = null) {
  const st = id ? hass.states[id] : null;
  if (!st || ["unavailable", "unknown"].includes(st.state)) return null;
  const a = st.attributes || {};
  const step = Number(a.step) > 0 ? Number(a.step) : 1;
  const min = Number.isFinite(Number(a.min)) ? Number(a.min) : 0;
  const max = Number.isFinite(Number(a.max)) ? Number(a.max) : 100;
  const base = from ?? Number(st.state);
  if (!Number.isFinite(base) || min > max) return null;
  const want = Math.min(max, Math.max(min, base + dir * step));
  // Stay on the steps the entity offers, counted from its minimum.
  const v = Math.round((min + Math.round((want - min) / step) * step) * 1000) / 1000;
  const next = Math.min(max, Math.max(min, v));
  return next === base ? null : next;
}
// Only the charging switch is looked up here; everything the ring shows comes from the car itself
// (carSlots), so a car whose entity names we don't know — a Volkswagen, say — fills it too.
const CAR = [["sw", /^switch\..*_(laden|charging)$/]];

/** The same car, whatever the spelling: evcc slugifies its own names, Home Assistant does not. */
const slug = (s) => String(s || "").toLowerCase().replace(/[\s_-]+/g, "");
const sameCar = (a, b) => !!slug(a) && slug(a) === slug(b);

/**
 * The car evcc reports at this charge point, by the title it carries, or null when it reports none.
 * evcc puts "null" into its vehicle select while it knows of no car at the charge point.
 */
export function evccVehicle(hass, id) {
  const st = id ? hass.states[id] : null;
  if (!st) return null;
  const v = String(st.state ?? "").trim();
  if (!v || ["null", "none", "unavailable", "unknown"].includes(v.toLowerCase())) return null;
  const title = String(st.attributes?.vehicle?.name || "").trim();
  return title || hass.formatEntityState?.(st) || v;
}

/**
 * Is a car plugged in at this wallbox: the charger says so, or the car's charging state or its own plug
 * sensor does (`c` from carRing).
 */
export function ringPlugged(hs, s, c) {
  const rm = chargerState(hs, s);
  const cs = hs.states[c.cstate]?.state || "";
  return hs.states[s.plug]?.state === "on" || rm === "plugged" || /connect|plug/i.test(cs) && !/connect_cable/i.test(cs) || cableIn(hs, c.ccable) === true;
}

/** What the ring needs, under the names used here. */
const carRing = (hass, dev) => {
  const c = carSlots(hass, dev);
  return {
    ...slotsOf(hass, dev, CAR),
    battery: c.battery,
    range: c.range,
    erange: c.erange,
    left: c.chargeLeft,
    limit: c.chargeLimit,
    cstate: c.chargeState,
    cpower: c.chargePower,
    ccharging: c.charging,
    ccable: c.cable,
  };
};

/**
 * Which car the ring in the wallbox popup is about.
 * With evcc, the car evcc itself reports at this charge point counts, because evcc is the one that
 * knows which car is plugged in: its charge level, range, charge limit and remaining time. A car
 * device from Home Assistant only comes along when it is clearly that same car (same name), so a
 * second car in the house no longer fills the ring. Without evcc, the one car that is at home and itself
 * reports a plugged in cable or charging (pluggedCar); none or more than one leaves the ring empty (#49).
 * Gives back the entities the popup reads, plus that device and the name to show.
 */
export function pluggedCar(hass) {
  const found = carDevices(hass).filter((d) => {
    const c = carSlots(hass, d);
    // At home, or without a tracker (then the place can't be told).
    const home = !c.tracker || hass.states[c.tracker]?.state === "home";
    return home && (cableIn(hass, c.cable) === true || carCharging(hass, c));
  });
  return found.length === 1 ? found[0] : null;
}

/** The wallbox's icon: the one set on its power entity in Home Assistant, otherwise a charging station. */
export const wallboxIcon = (hass, s) => hass.entities?.[s.power]?.icon || hass.entities?.[s.session]?.icon || "mdi:ev-station";

export function wallboxCar(hass, s) {
  const evcc = !!(s.vsoc || s.vrange);
  const name = evcc ? evccVehicle(hass, s.vname) : null;
  const dev = (evcc
    ? (name ? carDevices(hass).find((d) => sameCar(carName(hass, d), name)) : null)
    : pluggedCar(hass)) || null;
  const c = dev ? carRing(hass, dev) : {};
  if (!evcc) return { ...c, dev, evcc, name: dev ? carName(hass, dev) : null };
  // evcc's own numbers first; the car's own sensors fill in only what evcc does not know.
  return {
    ...c,
    dev,
    evcc,
    name: name || (dev ? carName(hass, dev) : null),
    battery: s.vsoc || c.battery || null,
    range: s.vrange || c.range || null,
    limit: s.vlimit || c.limit || null,
    left: s.vleft || c.left || null,
  };
}

/**
 * Wallboxes: a device with a charging power and a session energy sensor. Integrations without devices (KEBA)
 * are found by name instead; their key is "pfx:<entity prefix>".
 */
export function wallboxes(hass) {
  const out = new Set();
  const cars = new Set(carDevices(hass));
  for (const id of Object.keys(hass.states)) {
    const ent = hass.entities?.[id];
    const mm = /^sensor\.(.*)_charging_power$/.exec(id) || POWER_RE[ent?.platform]?.exec(id);
    if (!mm) continue;
    const dev = ent?.device_id;
    if (dev && cars.has(dev)) continue;
    const key = dev || `pfx:${mm[1]}`;
    const s = wbSlots(hass, key);
    if (s.session || s.total) out.add(key);
  }
  return [...out];
}
/** The wallbox's entities, by device or by name prefix. */
export function wbSlots(hass, key) {
  if (!key.startsWith("pfx:")) {
    const out = {};
    for (const e of Object.values(hass.entities || {})) {
      if (e.device_id !== key) continue;
      const list = EXTRA_SLOTS[e.platform];
      for (const [slot, re] of list ? list.concat(SLOTS) : SLOTS) if (!out[slot] && re.test(e.entity_id)) out[slot] = e.entity_id;
    }
    return out;
  }
  const pre = key.slice(4);
  const out = {};
  for (const id of Object.keys(hass.states)) {
    if (!id.split(".")[1].startsWith(`${pre}_`)) continue;
    for (const [slot, re] of SLOTS) if (!out[slot] && re.test(id)) out[slot] = id;
  }
  return out;
}
export const wallboxOf = (hass, id) => {
  const dev = hass.entities?.[id]?.device_id;
  return wallboxes(hass).find((k) => k === dev || (k.startsWith("pfx:") && id.split(".")[1]?.startsWith(`${k.slice(4)}_`))) || null;
};

/** What to call this wallbox: its device name, the entity prefix for the ones without a device. */
export const wallboxName = (hass, key) => {
  const d = hass.devices?.[key];
  return d?.name_by_user || d?.name || (key.startsWith("pfx:") ? key.slice(4).replace(/_/g, " ").toUpperCase() : t("wb_title"));
};

/** The label on tiles and buttons: just "Wallbox" with one, the device's name with several. */
export const wallboxLabel = (hass, key) => (wallboxes(hass).length > 1 ? wallboxName(hass, key) : t("wb_title"));

const kw = (hass, id) => {
  const v = num(hass, id);
  if (v == null) return null;
  const u = hass.states[id].attributes.unit_of_measurement;
  return u === "W" ? v / 1000 : v;
};

/** Energy in kWh, also from a sensor that counts in Wh (the Wattpilot does). */
const kwhOf = (hass, id) => {
  const v = num(hass, id);
  if (v == null) return null;
  const u = hass.states[id].attributes.unit_of_measurement;
  return u === "Wh" ? v / 1000 : u === "MWh" ? v * 1000 : v;
};

export function wallboxText(hass, dev) {
  const s = wbSlots(hass, dev);
  const p = kw(hass, s.power);
  const rm = chargerState(hass, s);
  if (hass.states[s.charging]?.state === "on" || rm === "charging" || p > 0.1) return p != null ? `${t("car_charging")} · ${fmt(hass, p, 1)} kW` : t("car_charging");
  if (hass.states[s.plug]?.state === "on" || rm === "plugged") return t("car_plugged");
  if (!live(hass, s.power) && !live(hass, s.session) && !live(hass, s.runmode) && !live(hass, s.carconn)) return t("wb_no_data");
  return t("wb_ready");
}

export function openWallbox(ctx, dev) {
  const hass = ctx.hass;
  const s = wbSlots(hass, dev);
  const c = wallboxCar(hass, s);
  const prefs = ctx.energyPrefs || {};
  const sunRates = solarRates(prefs);
  const priceId = (prefs.energy_sources || []).find((x) => x.type === "grid")?.entity_energy_price;
  const d = hass.devices?.[dev];
  const area = ctx.model.areaById.get(d?.area_id || hass.devices?.[c.dev]?.area_id)?.name;

  // Flow: wallbox → cable → car battery ring
  const svg = svgEl("svg", { viewBox: "0 0 320 130", class: "hp-wb-svg" });
  const cable = svgEl("path", { d: "M78 70 C130 70 150 100 200 100 S 240 70 250 70", class: "cable" });
  const flow = svgEl("path", { d: "M78 70 C130 70 150 100 200 100 S 240 70 250 70", class: "flow" });
  svg.append(cable, flow);
  const box = h("div", { class: "hp-wb-box" }, icon(wallboxIcon(hass, s)), h("small", {}, wallboxName(hass, dev)));
  const ringC = 2 * Math.PI * 34;
  const ringSvg = svgEl("svg", { viewBox: "0 0 80 80", class: "hp-wb-ring" });
  ringSvg.append(svgEl("circle", { cx: 40, cy: 40, r: 34, class: "track" }));
  const bar = svgEl("circle", { cx: 40, cy: 40, r: 34, class: "bar", "stroke-dasharray": `0 ${ringC}` });
  ringSvg.append(bar);
  const pct = h("b");
  const carLbl = h("small", {}, c.name || t("car_battery"));
  const carBox = h("div", { class: "hp-wb-car" }, ringSvg, h("div", { class: "mid" }, pct, carLbl));
  const stage = h("div", { class: "hp-wb-stage" }, svg, box, carBox);
  const status = h("span", { class: "hp-app-status" });
  const line = h("div", { class: "hp-wb-line" });

  const sPow = stat("mdi:flash", t("power_now"));
  const sSess = stat("mdi:battery-charging-medium", t("wb_session"));
  const sRange = stat("mdi:map-marker-distance", t("wb_range"));
  const sFull = stat("mdi:clock-check-outline", t("wb_full"));
  const stats = h("div", { class: "hp-app-stats hp-pr-stats" }, sPow, sSess, sRange, sFull);
  const hints = h("div", { class: "hp-app-hints" });

  // The charger's own charge mode (SolaX: Stop, Fast, ECO, Green). Two taps, so nobody starts a
  // fast charge by brushing past a wall tablet.
  const modeLabel = h("div", { class: "hp-group-label" }, t("wb_mode"));
  const modeBox = h("div", { class: "hp-modes hp-pk-chips hp-wb-modes" });
  let modeSig = null;
  const paintModes = (hs) => {
    const list = useModes(hs, s.usemode);
    if (list) {
      const sig = list.map((o) => o.value).join("|");
      if (sig !== modeSig) {
        modeSig = sig;
        modeBox.replaceChildren(...list.map((o) => twoTap(
          h("button", { class: "hp-chip", dataset: { mode: o.value }, title: o.label }, h("span", {}, o.label)),
          () => ctx.hass.callService("select", "select_option", { entity_id: s.usemode, option: o.value }))));
      }
      const on = new Set(list.filter((o) => o.active).map((o) => o.value));
      for (const b of modeBox.children) b.classList.toggle("active", on.has(b.dataset.mode));
    }
    // Not reachable: the modes stay visible but can't be picked.
    for (const b of modeBox.children) b.disabled = !list;
    modeBox.hidden = !modeBox.children.length;
    modeLabel.hidden = modeBox.hidden;
  };

  // The charge limit for the car at this charge point (evcc), the charging current (Wattpilot). One tap
  // per step is enough here: a limit a few per cent or an ampere off does no harm, and the taps are
  // gathered before anything goes out.
  const limit = s.vlimit ? stepRow(ctx, s.vlimit, t("wb_limit"), "%") : null;
  const amps = s.amps ? stepRow(ctx, s.amps, t("wb_current"), "A") : null;

  const sheet = openSheet(ctx, { title: t("wb_title"), subtitle: area, cls: "appliance wallbox" });
  // Start and stop: the wallbox's own buttons (Wattpilot) when it has both, else the car's charging switch.
  const own = !!startStop(hass, s);
  const chargeB = own || c.sw ? twoTap(btn("mdi:power", t("wb_start"), "primary"), () => {
    const ss = startStop(ctx.hass, s);
    if (ss) return ctx.hass.callService("button", "press", { entity_id: ss.id });
    const on = ctx.hass.states[c.sw]?.state === "on";
    ctx.hass.callService("switch", on ? "turn_off" : "turn_on", { entity_id: c.sw });
  }) : null;
  const more = btn("mdi:home-assistant", t("more_short"));
  more.addEventListener("click", () => { sheet.close(); openMoreInfo(ctx.root, s.power || s.session); });
  sheet.body.append(stage, h("div", { class: "hp-wb-head" }, status, line), stats, hints,
    ...(s.usemode ? [modeLabel, modeBox] : []),
    ...(limit ? [limit.label, limit.row] : []),
    ...(amps ? [amps.label, amps.row] : []),
    h("div", { class: "hp-sheet-actions hp-app-foot" }, ...(chargeB ? [chargeB] : []), more));

  const update = (hs) => {
    const p = kw(hs, s.power) ?? kw(hs, c.cpower);
    const rm = chargerState(hs, s);
    const charging = hs.states[s.charging]?.state === "on" || rm === "charging" || p > 0.1 || /^charging$/i.test(hs.states[c.cstate]?.state || "") || hs.states[c.ccharging]?.state === "on";
    const plugged = ringPlugged(hs, s, c);
    const offline = !live(hs, s.power) && !live(hs, s.session) && !live(hs, s.plug) && !live(hs, s.runmode) && !live(hs, s.carconn);
    // Sun that could pay for the charge: all inverters together.
    const sun = sunRates.reduce((a, id) => a + Math.max(0, watts(hs, id) ?? 0), 0) / 1000;
    const green = charging && p > 0 && sun >= p * 0.8;
    stage.classList.toggle("on", charging);
    stage.classList.toggle("green", green);
    // evcc's charge level and range belong to the car it last saw, so with nothing standing here
    // they are about no car at all and we show none. The name follows the car evcc reports.
    const noCar = c.evcc && !plugged && !charging;
    carLbl.textContent = (c.evcc ? evccVehicle(hs, s.vname) : c.name) || t("car_battery");
    const b = noCar ? null : num(hs, c.battery);
    bar.setAttribute("stroke-dasharray", `${((b ?? 0) / 100) * ringC} ${ringC}`);
    pct.textContent = b != null ? `${Math.round(b)}%` : "–";
    status.textContent = offline ? t("wb_no_data") : charging ? t("car_charging") : plugged ? t("car_plugged") : t("wb_ready");
    status.dataset.phase = charging ? "run" : offline ? "fail" : "";
    line.textContent = charging ? (green ? t("wb_with_sun") : t("wb_from_grid")) : plugged ? t("wb_waiting") : t("car_not_plugged");
    sPow.set(p != null ? `${fmt(hs, p, 1)} kW` : "–");
    const e = kwhOf(hs, s.session);
    const price = Number(hs.states[priceId]?.state);
    sSess.set(e != null ? `${fmt(hs, e, 1)} kWh${Number.isFinite(price) ? ` · ${fmt(hs, e * price, 2)} €` : ""}` : "–");
    const er = noCar ? null : num(hs, c.erange);
    const r = noCar ? null : num(hs, c.range);
    sRange.set(er != null ? `${fmt(hs, er)} km` : r != null ? `${fmt(hs, r)} km` : "–");
    sRange.querySelector("small").textContent = er != null ? `${t("wb_range")} · ${t("wb_electric")}` : t("wb_range");
    const left = chargeMinutes(hs, c.left);
    const lim = num(hs, c.limit);
    sFull.set(charging && left ? formatTime(hs, new Date(Date.now() + left * 60000)) : lim != null ? t("wb_to", { n: lim }) : "–");
    const list = [];
    if (offline) list.push(hint("mdi:lan-disconnect", t("wb_offline_hint"), true));
    hints.replaceChildren(...list);
    hints.hidden = !list.length;
    if (s.usemode) paintModes(hs);
    limit?.paint(hs);
    amps?.paint(hs);
    if (chargeB) {
      const ss = own ? startStop(hs, s) : null;
      const on = ss ? ss.stop : hs.states[c.sw]?.state === "on";
      chargeB.querySelector("span").textContent = on ? t("wb_stop") : t("wb_start");
      chargeB.classList.toggle("primary", !on);
    }
  };
  update(hass);
  sheet.updaters.push(update);
}

/**
 * A number of the charger with minus and plus (evcc's charge limit, the Wattpilot's charging current):
 * { label, row, paint(hass) }. Taps are gathered for a moment before the value goes out, and the value
 * picked here shows until the charger has answered (ten seconds at the latest).
 */
export function stepRow(ctx, id, text, unit) {
  const label = h("div", { class: "hp-group-label" }, text);
  const val = h("b");
  let want = null; // picked here, not confirmed by the charger yet
  let sendTimer = null;
  let letGo = null;
  const paint = (hs) => {
    const st = hs.states[id];
    const dead = !st || ["unavailable", "unknown"].includes(st.state);
    const real = num(hs, id);
    if (want != null && !sendTimer && real === want) { want = null; clearTimeout(letGo); }
    const v = want ?? real;
    val.textContent = v == null ? "–" : `${fmt(hs, v)} ${st?.attributes?.unit_of_measurement || unit}`;
    for (const b of [minusB, plusB]) b.disabled = dead;
  };
  const bump = (dir) => {
    const next = limitStep(ctx.hass, id, dir, want);
    if (next == null) return; // at the end of its range, or not reachable
    want = next;
    paint(ctx.hass);
    clearTimeout(sendTimer);
    sendTimer = setTimeout(() => {
      sendTimer = null;
      ctx.hass.callService("number", "set_value", { entity_id: id, value: want });
      clearTimeout(letGo);
      letGo = setTimeout(() => { want = null; paint(ctx.hass); }, 10000);
    }, 700);
  };
  const minusB = roundBtn("mdi:minus", "−", () => bump(-1));
  const plusB = roundBtn("mdi:plus", "+", () => bump(1));
  const row = h("div", { class: "hp-wb-limit" }, minusB, val, plusB);
  return { label, row, paint };
}
