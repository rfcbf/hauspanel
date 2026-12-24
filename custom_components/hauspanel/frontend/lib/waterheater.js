// Water heaters (A292, #205): water temperature, target with − and +, mode and on/off, for the room popup's own
// card, the big tile and the device popup.
import { h, icon, formatNumber, isUnavailable, supports } from "./util.js";
import { t } from "./i18n.js";

/** WaterHeaterEntityFeature in Home Assistant. */
const WATER = { TARGET: 1, MODE: 2, ON_OFF: 8 };

/** What a water heater can do and shows right now; pure, for the tests. */
export function waterInfo(st) {
  const a = st?.attributes || {};
  const n = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const gone = !st || isUnavailable(st);
  const target = supports(st, WATER.TARGET);
  const onOff = supports(st, WATER.ON_OFF);
  const all = Array.isArray(a.operation_list) ? a.operation_list : [];
  return {
    gone,
    on: !gone && st.state !== "off",
    now: n(a.current_temperature),
    target: target ? n(a.temperature) : null,
    canSet: target && !gone,
    min: n(a.min_temp) ?? 40,
    max: n(a.max_temp) ?? 60,
    step: n(a.target_temp_step) || 1,
    // With a power button of its own, "off" is no mode as well.
    modes: supports(st, WATER.MODE) ? all.filter((m) => !(onOff && m === "off")) : [],
    mode: a.operation_mode ?? st?.state ?? null,
    onOff,
  };
}

/** The target after one tap on − or +, on the step and within the limits. */
export function waterStep(info, from, dir) {
  const v = Math.round((from + dir * info.step) * 100) / 100;
  return Math.min(info.max, Math.max(info.min, v));
}

/** "52° → 55°", "Off · 48°" or the state in words. */
export function waterText(hass, st) {
  const i = waterInfo(st);
  if (i.gone) return t("unavailable");
  const deg = (v) => `${formatNumber(hass, v)}°`;
  if (!i.on) return [t("off"), i.now != null ? deg(i.now) : null].filter(Boolean).join(" · ");
  if (i.now != null) return i.target != null ? `${deg(i.now)} → ${deg(i.target)}` : deg(i.now);
  return i.target != null ? t("target_temp", { v: deg(i.target).slice(0, -1) }) : hass.formatEntityState ? hass.formatEntityState(st) : st.state;
}

/** − target + , the modes as chips and on/off. update(st) keeps it live. */
export function waterControls(ctx, id) {
  const call = (svc, data = {}) => ctx.hass.callService("water_heater", svc, { entity_id: id, ...data });
  const btn = (ic, label) => h("button", { class: "hp-round", "aria-label": label }, icon(ic));
  const minus = btn("mdi:minus", `${t("rp_target")} −`);
  const plus = btn("mdi:plus", `${t("rp_target")} +`);
  const val = h("b");
  const power = btn("mdi:power", t("toggle"));
  const setRow = h("div", { class: "hp-wh-set" }, minus, h("div", { class: "hp-wh-target" }, val, h("small", {}, t("rp_target"))), plus);
  const modes = h("div", { class: "hp-modes hp-pk-chips hp-wh-modes" });
  // Several taps in a row send one temperature; until Home Assistant has it, the number tapped stays.
  let want = null;
  let timer = null;
  let keep = null;
  const el = h("div", { class: "hp-wh-ctl" }, h("div", { class: "hp-wh-row" }, setRow, power), modes);
  const tap = (dir) => {
    const i = waterInfo(ctx.hass.states[id]);
    if (!i.canSet) return;
    want = waterStep(i, want ?? i.target ?? i.min, dir);
    el.update(ctx.hass.states[id]);
    clearTimeout(timer);
    clearTimeout(keep);
    timer = setTimeout(() => { call("set_temperature", { temperature: want }); }, 700);
    keep = setTimeout(() => { want = null; el.update(ctx.hass.states[id]); }, 6000);
  };
  minus.addEventListener("click", () => tap(-1));
  plus.addEventListener("click", () => tap(1));
  power.addEventListener("click", () => call(waterInfo(ctx.hass.states[id]).on ? "turn_off" : "turn_on"));
  let sig = "";
  el.update = (st) => {
    const i = waterInfo(st);
    if (want != null && i.target === want) want = null;
    const shown = want ?? i.target;
    setRow.hidden = !i.canSet;
    val.textContent = shown != null ? `${formatNumber(ctx.hass, shown, i.step % 1 ? 1 : 0)}°` : "–";
    minus.disabled = shown != null && shown <= i.min;
    plus.disabled = shown != null && shown >= i.max;
    power.hidden = !i.onOff || i.gone;
    power.classList.toggle("active", i.on);
    power.setAttribute("aria-pressed", String(i.on));
    modes.hidden = i.gone || !i.modes.length;
    const next = JSON.stringify([i.modes, i.mode]);
    if (next === sig) return;
    sig = next;
    modes.replaceChildren(...i.modes.map((m) => {
      const b = h("button", { class: `hp-chip ${m === i.mode ? "active" : ""}` }, ctx.hass.formatEntityState ? ctx.hass.formatEntityState(st, m) : m);
      b.addEventListener("click", () => call("set_operation_mode", { operation_mode: m }));
      return b;
    }));
  };
  el.update(ctx.hass.states[id]);
  return el;
}

/** The room popup's card: the water's temperature big, the controls below. */
export function waterCard(ctx, id, name) {
  const ic = icon("mdi:water-boiler");
  const big = h("b", { class: "hp-wh-now" });
  const sub = h("small");
  const ctl = waterControls(ctx, id);
  const head = h("button", { class: "hp-wh-head" }, h("span", { class: "ic" }, ic), h("span", { class: "tt" }, h("b", {}, name), sub), big);
  head.addEventListener("click", () => ctx.openDetails(id));
  const el = h("div", { class: "hp-wh-card" }, head, ctl);
  el.update = (hass) => {
    const st = hass.states[id];
    const i = waterInfo(st);
    el.classList.toggle("on", i.on);
    ic.icon = i.on ? "mdi:water-boiler" : "mdi:water-boiler-off";
    big.textContent = i.now != null && !i.gone ? `${formatNumber(hass, i.now)}°` : "";
    sub.textContent = i.gone ? t("unavailable") : !i.on ? t("off") : hass.formatEntityState ? hass.formatEntityState(st) : st.state;
    ctl.update(st);
  };
  el.update(ctx.hass);
  return el;
}
