// Thermostat popup: a big dial from cool blue to warm orange you can drag, the room now, humidity,
// open windows in the room, modes and the last 24 hours.
// Named climate.js, not thermostat.js: EasyPrivacy blocks /thermostat.js for every site, so ad
// blockers kept this file — and with it the whole panel — from loading. See modules.test.mjs.
import { h, icon, domainOf, climateCelsius } from "./util.js";
import { openMoreInfo } from "./domains.js";
import { openSheet } from "./dialogs.js";
import { t } from "./i18n.js";
import { ruleOff } from "./rules.js";
import { stepRow } from "./wallbox.js";
import { windowsOf, windowState, windowAjar } from "./windows.js";
import { svgEl, stat, hint, historyChart, moreButton, fmt, DIAL_START, DIAL_SWEEP, dialPt, dialArc, dialDeg, dialValue, pointerDeg } from "./popkit.js";

const START = DIAL_START; // degrees, dial runs 270° clockwise
const SWEEP = DIAL_SWEEP;
const R = 92;
const pt = (deg, r = R) => dialPt(deg, r);
const arc = (from, to, r = R) => dialArc(from, to, r);

const MODE_IC = { off: "mdi:power", heat: "mdi:fire", cool: "mdi:snowflake", auto: "mdi:calendar-sync", heat_cool: "mdi:sun-snowflake-variant", dry: "mdi:water-percent", fan_only: "mdi:fan" };

const PRESET_IC = { boost: "mdi:rocket-launch-outline", eco: "mdi:leaf", comfort: "mdi:sofa-outline", home: "mdi:home-outline", away: "mdi:home-export-outline",
  sleep: "mdi:power-sleep", activity: "mdi:motion-sensor" };

/** The presets a thermostat offers as chips: all of them except "none" (that is no preset at all). */
export const thermostatPresets = (attrs) => (attrs?.preset_modes || []).filter((p) => p && p !== "none");

/**
 * Which humidity belongs to a thermostat: the room's own sensor first — the very one the room popup
 * reads — then a humidity sensor on the thermostat's own device, and the thermostat's own number last.
 * A KNX thermostat measures the air right at the wall, so it read 77 % where the room sensor in the
 * middle of the room said 64 %, and the two popups disagreed about the same room (#106).
 *
 * Gives { value, id, from } with `from` one of "room", "device", "climate" or null, so the popup can
 * follow the sensor it ends up using.
 */
export function climateHumidity(hass, area, climateId) {
  const read = (id) => {
    const st = id ? hass?.states?.[id] : null;
    const v = Number(st?.state);
    // An empty state is no reading: Number("") is 0, which would pass as 0 % humidity.
    return st && st.state !== "" && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
  };
  const room = read(area?.humidity);
  if (room != null) return { value: room, id: area.humidity, from: "room" };
  const dev = hass?.entities?.[climateId]?.device_id;
  const mate = dev ? Object.keys(hass.states || {}).find((id) => id.startsWith("sensor.")
    && hass.states[id]?.attributes?.device_class === "humidity" && hass.entities?.[id]?.device_id === dev) : null;
  const near = read(mate);
  if (near != null) return { value: near, id: mate, from: "device" };
  const own = Number(hass?.states?.[climateId]?.attributes?.current_humidity);
  return Number.isFinite(own) ? { value: own, id: null, from: "climate" } : { value: null, id: null, from: null };
}

/**
 * Can this thermostat take a target temperature (A213, #146)? Only with TARGET_TEMPERATURE in its features and a
 * target to show. The leaving water of a Daikin Altherma with Onecta 6 can't: its offset is a number of its own.
 */
export const canSetTarget = (st) => !!(((st?.attributes?.supported_features || 0) & 1) && st?.attributes?.temperature != null);

/** A temperature offset on the thermostat's own device (A213): a number in °C, K or °F whose key or id ends in offset. */
export function offsetOf(hass, entityId) {
  const dev = hass?.entities?.[entityId]?.device_id;
  if (!dev) return null;
  for (const e of Object.values(hass.entities || {})) {
    if (e.device_id !== dev || !e.entity_id?.startsWith("number.") || e.disabled_by) continue;
    const st = hass.states?.[e.entity_id];
    if (!st || !["°C", "K", "°F"].includes(st.attributes?.unit_of_measurement)) continue;
    if (/offset$/i.test(e.translation_key || "") || /offset$/i.test(e.entity_id)) return e.entity_id;
  }
  return null;
}

export function openThermostat(ctx, entityId) {
  const hass = ctx.hass;
  const st0 = hass.states[entityId];
  if (!st0) return;
  const a0 = st0.attributes;
  const min = a0.min_temp ?? 7;
  const max = a0.max_temp ?? 30;
  const step = a0.target_temp_step || (a0.temperature_unit === "°F" ? 1 : 0.5);
  const areaId = ctx.model.areaOf[entityId];
  const areaName = ctx.model.areaById.get(areaId)?.name;
  const toDeg = (v) => dialDeg(v, min, max);

  // Dial
  const svg = svgEl("svg", { viewBox: "0 0 220 220", class: "hp-th-svg" });
  const defs = svgEl("defs");
  const grad = svgEl("linearGradient", { id: "hpThGrad", x1: "0", y1: "1", x2: "1", y2: "0" });
  for (const [o, c] of [["0", "#5fb4ff"], ["0.45", "#9be7c4"], ["0.7", "#ffc069"], ["1", "#ff7a45"]]) grad.append(svgEl("stop", { offset: o, "stop-color": c }));
  defs.append(grad);
  const track = svgEl("path", { d: arc(START, START + SWEEP), class: "track" });
  const fill = svgEl("path", { class: "fill" });
  const ticks = svgEl("g", { class: "ticks" });
  for (let i = 0; i <= 54; i++) {
    const d = START + (i / 54) * SWEEP;
    const [x1, y1] = pt(d, R - 16);
    const [x2, y2] = pt(d, R - (i % 6 ? 20 : 24));
    ticks.append(svgEl("line", { x1, y1, x2, y2 }));
  }
  const curDot = svgEl("circle", { r: 5, class: "cur" });
  const knob = svgEl("circle", { r: 13, class: "knob" });
  svg.append(defs, track, fill, ticks, curDot, knob);
  const big = h("b");
  const sub = h("small");
  const action = h("span", { class: "hp-th-action" });
  const center = h("div", { class: "hp-th-center" }, action, big, sub);
  const minus = h("button", { class: "hp-round hp-th-step", "aria-label": "−" }, icon("mdi:minus"));
  const plus = h("button", { class: "hp-round hp-th-step", "aria-label": "+" }, icon("mdi:plus"));
  const dial = h("div", { class: "hp-th-dial" }, svg, center);
  const hero = h("div", { class: "hp-th-hero" }, minus, dial, plus);
  // Without a target (A213): no knob, no plus and minus, nothing sent; the dial shows the temperature now.
  const fixed = () => !canSetTarget(ctx.hass.states[entityId]);
  const offsetId = offsetOf(hass, entityId);
  const offset = offsetId ? stepRow(ctx, offsetId, t("th_offset"), "°") : null;

  // Modes and presets
  const modes = h("div", { class: "hp-modes hp-pk-chips hp-th-modes" });
  const modeBtns = (a0.hvac_modes || []).map((m) => {
    const b = h("button", { class: "hp-chip" }, icon(MODE_IC[m] || "mdi:thermostat"), t(`th_mode_${m}`) !== `th_mode_${m}` ? t(`th_mode_${m}`) : m);
    b.dataset.mode = m;
    b.addEventListener("click", () => ctx.hass.callService("climate", "set_hvac_mode", { entity_id: entityId, hvac_mode: m }));
    modes.append(b);
    return b;
  });
  // Every preset (comfort, eco, sleep, boost …) as a chip, labelled the way Home Assistant names it (#70).
  const presetBtns = thermostatPresets(a0).map((p) => {
    const label = ctx.hass.formatEntityAttributeValue?.(st0, "preset_mode", p) || (p === "boost" ? t("th_boost") : p);
    const b = h("button", { class: "hp-chip" }, icon(PRESET_IC[p] || "mdi:tune-variant"), label);
    b.dataset.preset = p;
    b.addEventListener("click", () => {
      const cur = ctx.hass.states[entityId].attributes.preset_mode;
      // Boost again goes back to the first other preset, as before; any other chip just picks itself.
      const to = p === "boost" && cur === "boost" ? (a0.preset_modes.find((x) => x !== "boost") || "none") : p;
      ctx.hass.callService("climate", "set_preset_mode", { entity_id: entityId, preset_mode: to });
    });
    modes.append(b);
    return b;
  });

  // Room facts: humidity, windows
  // Through windowState, so a window that reports closed, tilted or open is counted too, and once (#95).
  const windows = windowsOf(hass, (id) => !!areaId && ctx.model.areaOf[id] === areaId).map((w) => w.id);
  // The humidity comes from climateHumidity, so this popup and the room popup read the same sensor (#106).
  const area = areaId ? ctx.model.areaById?.get(areaId) : null;
  const sNow = stat("mdi:thermometer", t("th_now"));
  const sHum = stat("mdi:water-percent", t("th_humidity"));
  const sWin = stat("mdi:window-closed-variant", t("th_windows"));
  const stats = h("div", { class: "hp-app-stats" }, sNow, sHum, ...(windows.length ? [sWin] : []));
  const hints = h("div", { class: "hp-app-hints" });
  const chart = historyChart(ctx, {
    label: t("th_24h"), hours: 24, unit: "°", digits: 1, minSpan: 2,
    series: [{ id: entityId, attr: "temperature", cls: "target", step: true }, { id: entityId, attr: "current_temperature", cls: "now", area: true }],
  });

  const sheet = openSheet(ctx, { title: areaName || st0.attributes.friendly_name, subtitle: areaName ? st0.attributes.friendly_name : "", cls: "appliance thermostat" });
  // Switched off under Settings → Access (#70): the values stay, the controls are greyed out.
  const ruled = ruleOff(ctx, "climate");
  if (ruled) {
    hero.classList.add("hp-ruled");
    modes.classList.add("hp-ruled");
  }
  sheet.body.append(hero, ...(offset ? [offset.label, offset.row] : []), modes, ...(ruled ? [h("p", { class: "hp-muted small hp-ruled-note" }, icon("mdi:lock-outline"), " ", t("rules_by_admin"))] : []),
    stats, hints, chart, h("div", { class: "hp-sheet-actions hp-app-foot" }, ...(ruled ? [] : [moreButton(ctx, sheet, entityId, openMoreInfo)])));

  // Setting the target: drag on the dial or +/−; sent once the finger rests.
  let target = null;
  let sendTimer = null;
  let holdUntil = 0;
  const show = (v) => {
    const deg = toDeg(v);
    fill.setAttribute("d", arc(START, Math.max(START + 0.5, deg)));
    const [x, y] = pt(deg);
    knob.setAttribute("cx", x);
    knob.setAttribute("cy", y);
    big.textContent = `${fmt(ctx.hass, v, step < 1 ? 1 : 0)}°`;
  };
  const setTarget = (v) => {
    if (fixed()) return;
    v = Math.round(Math.min(max, Math.max(min, v)) / step) * step;
    target = v;
    holdUntil = Date.now() + 4000;
    show(v);
    clearTimeout(sendTimer);
    sendTimer = setTimeout(() => ctx.hass.callService("climate", "set_temperature", { entity_id: entityId, temperature: v }), 700);
  };
  const cur = () => target ?? ctx.hass.states[entityId]?.attributes.temperature ?? min;
  minus.addEventListener("click", () => setTarget(cur() - step));
  plus.addEventListener("click", () => setTarget(cur() + step));
  const fromPointer = (e) => setTarget(dialValue(pointerDeg(e, svg), min, max));
  let dragging = false;
  svg.addEventListener("pointerdown", (e) => {
    if (ctx.hass.states[entityId]?.state === "off" || fixed()) return;
    dragging = true;
    svg.setPointerCapture(e.pointerId);
    fromPointer(e);
  });
  svg.addEventListener("pointermove", (e) => dragging && fromPointer(e));
  svg.addEventListener("pointerup", () => { dragging = false; });
  svg.addEventListener("pointercancel", () => { dragging = false; });

  const update = (hs) => {
    const st = hs.states[entityId];
    if (!st) return;
    const a = st.attributes;
    const off = st.state === "off";
    hero.classList.toggle("off", off);
    dial.classList.toggle("off", off);
    const act = a.hvac_action;
    hero.dataset.action = act === "heating" || act === "preheating" ? "heat" : act === "cooling" ? "cool" : "";
    action.textContent = off ? t("off") : act === "heating" || act === "preheating" ? t("heating_now") : act === "cooling" ? t("cooling_now") : act === "idle" ? t("th_idle") : "";
    if (Date.now() > holdUntil) target = null;
    const noTarget = fixed();
    for (const el of [minus, plus]) el.hidden = noTarget;
    knob.style.display = noTarget ? "none" : "";
    hero.classList.toggle("no-target", noTarget);
    const tv = noTarget ? null : target ?? a.temperature ?? a.target_temp_low;
    if (tv != null) show(tv);
    else if (noTarget && a.current_temperature != null) { show(a.current_temperature); big.textContent = `${fmt(hs, a.current_temperature, 1)}°`; }
    else big.textContent = "–";
    offset?.paint(hs);
    if (off) big.textContent = t("off");
    const now = a.current_temperature;
    const nowC = climateCelsius(hs, now);
    const okNow = nowC != null && nowC > -30 && nowC < 60;
    sub.textContent = okNow && !noTarget ? t("th_now_is", { v: fmt(hs, now, 1) }) : "";
    if (okNow) {
      const [x, y] = pt(toDeg(now));
      curDot.setAttribute("cx", x);
      curDot.setAttribute("cy", y);
    }
    curDot.style.display = okNow ? "" : "none";
    sNow.set(okNow ? `${fmt(hs, now, 1)}°` : "–");
    const hum = climateHumidity(hs, area, entityId).value;
    sHum.set(hum != null ? `${Math.round(hum)} %` : "–");
    sHum.hidden = hum == null;
    // Tilted counts as open for the heating: the warmth goes out either way (#95).
    const open = windows.filter((id) => windowAjar(windowState(hs, id)));
    sWin.set(open.length ? t("th_n_open", { n: open.length }) : t("th_closed"));
    sWin.classList.toggle("warn", open.length > 0);
    const list = [];
    if (open.length && !off) list.push(hint("mdi:window-open-variant", t("th_window_hint"), false));
    hints.replaceChildren(...list);
    hints.hidden = !list.length;
    modeBtns.forEach((b) => b.classList.toggle("active", b.dataset.mode === st.state));
    presetBtns.forEach((b) => b.classList.toggle("active", b.dataset.preset === a.preset_mode));
  };
  update(hass);
  sheet.updaters.push(update);
  chart.load(hass);
}
