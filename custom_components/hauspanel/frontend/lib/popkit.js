// Small parts the big popups share: progress ring, stat boxes, hints, level bars, a history chart and two-tap buttons.
import { h, icon, formatTime, formatDate } from "./util.js";
import { t } from "./i18n.js";

export const SVGNS = "http://www.w3.org/2000/svg";
export const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

/**
 * A 270° dial, opening at the bottom, as the thermostat draws it (and the light's brightness ring on an
 * iPhone Duo, A199). Angles in degrees, clockwise from 3 o'clock; the dial starts at 135° (bottom left).
 * Points on a 220 × 220 canvas around (110, 110) unless told otherwise.
 */
export const DIAL_START = 135;
export const DIAL_SWEEP = 270;
export function dialPt(deg, r, c = 110) {
  const a = (deg * Math.PI) / 180;
  return [c + r * Math.cos(a), c + r * Math.sin(a)];
}
export function dialArc(from, to, r, c = 110) {
  const [x1, y1] = dialPt(from, r, c);
  const [x2, y2] = dialPt(to, r, c);
  return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}
/** Where a value sits on the dial (clamped to min … max). */
export function dialDeg(v, min, max) {
  return DIAL_START + ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * DIAL_SWEEP;
}
/** The value under a pointer at angle deg (0 … 360). In the gap at the bottom it snaps to the nearer end. */
export function dialValue(deg, min, max) {
  let rel = deg - DIAL_START;
  if (rel < 0) rel += 360;
  if (rel > DIAL_SWEEP) rel = rel > DIAL_SWEEP + (360 - DIAL_SWEEP) / 2 ? 0 : DIAL_SWEEP;
  return min + (rel / DIAL_SWEEP) * (max - min);
}
/** The angle of a pointer event around the middle of an element, 0 … 360. */
export function pointerDeg(e, el) {
  const r = el.getBoundingClientRect();
  let deg = (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return deg;
}

export const num = (hass, id) => {
  if (!id) return null;
  const v = Number(hass.states[id]?.state);
  return Number.isFinite(v) ? v : null;
};
/** Minutes per unit a duration sensor may report in (none given: minutes). Anything else we don't read. */
const PER_MIN = { "": 1, s: 1 / 60, min: 1, h: 60 };
/** A duration sensor in minutes, by its unit (s, min, h; none given: minutes). null when it isn't a number or the unit is unknown. */
export function durationMin(hass, id) {
  const st = id && hass.states[id];
  const v = Number(st?.state);
  if (!st || st.state === "" || !Number.isFinite(v)) return null;
  const f = PER_MIN[String(st.attributes?.unit_of_measurement || "").trim().toLowerCase()];
  return f ? v * f : null;
}
/**
 * How long a charge still has to run, in minutes, for a car and a wallbox alike: a duration in a unit we
 * know, or the moment it will be done (a timestamp, as Stellantis sends it). null when there is no such
 * sensor or the value isn't a sane time: nothing left, more than a day, or a placeholder like
 * Volkswagen's 65535 or evcc's huge number.
 */
export function chargeLeftMin(hass, id) {
  const st = id && hass.states[id];
  if (!st || ["unavailable", "unknown", ""].includes(st.state)) return null;
  let m = null;
  const v = Number(st.state);
  if (Number.isFinite(v)) {
    const f = PER_MIN[String(st.attributes?.unit_of_measurement || "").trim().toLowerCase()];
    if (f) m = v * f;
  } else if (st.attributes?.device_class === "timestamp" || /^\d{4}-\d\d-\d\d[T ]\d/.test(st.state)) {
    const at = Date.parse(st.state);
    if (Number.isFinite(at)) m = (at - Date.now()) / 60000;
  }
  return m != null && m > 0 && m < 24 * 60 ? m : null;
}
export const live = (hass, id) => !!id && !!hass.states[id] && !["unavailable", "unknown"].includes(hass.states[id].state);
/** A time in the user's own format (24 h or 12 h, as set in their Home Assistant profile). */
export const clock = (hass, d) => formatTime(hass, d);
export const fmt = (hass, v, digits = 0) => (v == null ? "–" : Number(v).toLocaleString(hass.locale?.language || "de", { maximumFractionDigits: digits, minimumFractionDigits: digits }));

/** Since when, in words: "vor 5 min", "vor 3 Std.", "Mo 14:20". */
export function ago(hass, when) {
  const d = when instanceof Date ? when : new Date(when);
  const s = (Date.now() - d.getTime()) / 1000;
  if (!Number.isFinite(s)) return "";
  if (s < 90) return t("pk_just_now");
  if (s < 3600) return t("pk_min_ago", { n: Math.round(s / 60) });
  if (s < 86400 * 0.75) return t("pk_h_ago", { n: Math.round(s / 3600) });
  return formatDate(hass, d, { weekday: "short" }) + " " + clock(hass, d);
}

/** How long since, as a duration: "12 min", "3 Std.", "2 Tagen". */
export function since(when) {
  const s = (Date.now() - new Date(when).getTime()) / 1000;
  if (!Number.isFinite(s)) return "";
  if (s < 3600) return t("pk_dur_min", { n: Math.max(1, Math.round(s / 60)) });
  if (s < 86400 * 2) return t("pk_dur_h", { n: Math.round(s / 3600) });
  return t("pk_dur_d", { n: Math.round(s / 86400) });
}

/** Every entity of a device, as { slot: entity_id } for the first entity each pattern matches. */
export function slotsOf(hass, dev, slots) {
  const out = {};
  for (const e of Object.values(hass.entities || {})) {
    if (e.device_id !== dev) continue;
    for (const [slot, re] of slots) if (!out[slot] && re.test(e.entity_id)) out[slot] = e.entity_id;
  }
  return out;
}

/** A round progress ring (0–100, null spins). */
export function ring(cls = "hp-app-ring") {
  const svg = svgEl("svg", { viewBox: "0 0 120 120", class: cls });
  svg.append(svgEl("circle", { cx: 60, cy: 60, r: 55, pathLength: 100, class: "track" }));
  const bar = svgEl("circle", { cx: 60, cy: 60, r: 55, pathLength: 100, class: "bar" });
  svg.append(bar);
  return { svg, set(p) {
    svg.classList.toggle("spin", p == null);
    bar.style.strokeDasharray = `${p == null ? 18 : Math.max(0.5, Math.min(100, p))} 100`;
  } };
}

export function stat(ic, label) {
  const v = h("b");
  const el = h("div", { class: "hp-app-stat" }, icon(ic), h("div", {}, v, h("small", {}, label)));
  el.v = v;
  el.set = (txt) => { v.textContent = txt ?? "–"; };
  return el;
}

export function hint(ic, txt, bad = false, cls = "") {
  return h("div", { class: `hp-app-hint ${bad ? "bad" : ""} ${cls}` }, icon(ic), h("span", {}, txt));
}

/** A labelled level bar (filter life, pH …). */
export function level(label, ic) {
  const fill = h("i");
  const val = h("b");
  const el = h("div", { class: "hp-pk-level" }, h("div", { class: "hp-pk-level-head" }, h("span", {}, icon(ic), label), val), h("div", { class: "hp-pk-level-bar" }, fill));
  el.set = (pct, text, tone = "") => {
    fill.style.width = `${Math.max(0, Math.min(100, pct ?? 0))}%`;
    val.textContent = text;
    el.dataset.tone = tone;
  };
  return el;
}

/** A button that asks once ("Tap again …") before it runs; with `needed` only while that says so, else one tap runs it. */
export function twoTap(btn, run, armedText = t("pk_tap_again"), needed = () => true) {
  let timer = null;
  const label = () => btn.querySelector("span") || btn;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!btn.classList.contains("armed")) {
      if (!needed()) { run(); return; }
      btn.dataset.text = label().textContent;
      btn.classList.add("armed");
      label().textContent = armedText;
      clearTimeout(timer);
      timer = setTimeout(() => { btn.classList.remove("armed"); label().textContent = btn.dataset.text; }, 4000);
      return;
    }
    clearTimeout(timer);
    btn.classList.remove("armed");
    label().textContent = btn.dataset.text;
    run();
  });
  return btn;
}

export const btn = (ic, text, cls = "ghost") => h("button", { class: `hp-btn ${cls}` }, icon(ic), h("span", {}, text));

/** The history point closest to a moment, or null. The points come in order. */
export function nearestPoint(pts, ts) {
  let best = null;
  for (const p of pts || []) if (!best || Math.abs(p.t - ts) <= Math.abs(best.t - ts)) best = p;
  return best;
}

/**
 * The stretches something was on, from its history rows: [{ from, to, open, cut }] in ms. `cut` is one that was on
 * before the window began, `open` one that is still on. Unavailable in between ends a stretch.
 */
export function onRuns(rows, from, to) {
  const out = [];
  let run = null;
  for (const x of rows || []) {
    const raw = ((x.lu ?? x.lc) || Date.parse(x.last_updated) / 1000) * 1000;
    const ts = Math.max(from, raw);
    const on = (x.s ?? x.state) === "on";
    if (on && !run) run = { from: ts, cut: raw <= from };
    else if (!on && run) {
      if (ts > run.from) out.push({ from: run.from, to: ts, open: false, cut: run.cut });
      run = null;
    }
  }
  if (run) out.push({ from: run.from, to, open: true, cut: run.cut });
  return out;
}

/** A band with the times a switch was on over the last hours, and its last run in words. Returns an element with load(hass). */
export function runBand(ctx, id, hours = 24) {
  const text = h("small", {});
  const bar = h("div", { class: "hp-runband-bar" });
  const box = h("div", { class: "hp-runband", hidden: true }, bar, text);
  box.load = async (hass) => {
    const to = Date.now();
    const from = to - hours * 3600e3;
    let rows;
    try {
      rows = (await hass.callWS({ type: "history/history_during_period", start_time: new Date(from).toISOString(), entity_ids: [id], minimal_response: true, no_attributes: true }))?.[id];
    } catch { rows = null; }
    if (!rows?.length) { box.hidden = true; return; }
    box.hidden = false;
    const runs = onRuns(rows, from, to);
    bar.replaceChildren(...runs.map((r) => h("i", { style: { left: `${((r.from - from) / (to - from)) * 100}%`, width: `${((r.to - r.from) / (to - from)) * 100}%` } })));
    const last = runs[runs.length - 1];
    if (!last) { text.textContent = t("run_none"); return; }
    // Still on: since when it says itself, also when that was before the window.
    const begin = last.open && last.cut ? Date.parse(hass.states[id]?.last_changed) || last.from : last.from;
    const at = (ms) => clock(hass, new Date(ms));
    const mins = Math.max(1, Math.round((last.to - begin) / 60000));
    const len = mins < 60 ? t("timer_min", { n: mins }) : mins % 60 ? t("timer_h_min", { h: Math.floor(mins / 60), m: mins % 60 }) : t("timer_h", { h: mins / 60 });
    text.textContent = last.open ? t("run_since", { a: to - begin > 86400e3 ? ago(hass, begin) : at(begin), d: len })
      : last.cut ? t("run_until", { b: at(last.to) }) : t("run_last", { a: at(last.from), b: at(last.to), d: len });
  };
  return box;
}

/**
 * A soft line/area chart from history: series = [{ id, attr?, cls }]. Hours back, optional dashed target series.
 * A finger or the mouse on the curve reads it: the value and the time in the head, a line at that point (#200).
 * Returns an element with load(hass).
 */
export function historyChart(ctx, { label, hours = 24, series, unit = "", digits = 1, minSpan = 1 }) {
  const box = h("div", { class: "hp-app-chart hp-pk-chart" });
  const range = h("small", { class: "max" });
  const plot = h("div", { class: "hp-app-plot" });
  box.append(h("div", { class: "hp-app-chart-head" }, h("small", {}, label), range), plot);
  let read = null; // what a finger on the curve reads: { lines, from, to, all }
  const cursor = h("i", { class: "hp-app-cursor", hidden: true });
  const show = (e) => {
    if (!read) return;
    const r = plot.getBoundingClientRect();
    const x = r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0;
    const ts = read.from + x * (read.to - read.from);
    const main = nearestPoint(read.lines[0].pts, ts);
    if (!main) return;
    // The other curves at that same moment.
    const vals = [main, ...read.lines.slice(1).map((l) => nearestPoint(l.pts, main.t))].filter(Boolean);
    range.textContent = `${vals.map((p) => fmt(read.hass, p.v, digits)).join(" / ")}${unit} · ${clock(read.hass, new Date(main.t))}`;
    cursor.style.left = `${((main.t - read.from) / (read.to - read.from)) * 100}%`;
    cursor.hidden = false;
    plot.append(cursor);
  };
  const rest = () => { cursor.hidden = true; if (read) range.textContent = read.all; };
  plot.addEventListener("pointerdown", show);
  plot.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" || e.buttons) show(e); });
  // The mouse leaves and it is gone; after a tap it stays to be read.
  plot.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") rest(); });
  // One question at a time, and a fresh answer still counts: opening a popup again right away draws
  // the same history without asking Home Assistant for it a second time (#47).
  let flight = null;
  let kept = null;
  box.load = async (hass) => {
    const from = Date.now() - hours * 3600e3;
    const ids = [...new Set(series.map((s) => s.id))];
    const key = `${hours}|${ids.join(",")}`;
    let res = {};
    if (flight?.key === key) res = await flight.ask;
    else if (kept?.key === key && Date.now() - kept.at < 20000) res = kept.res;
    else {
      const needAttr = series.some((s) => s.attr);
      const ask = hass.callWS({ type: "history/history_during_period", start_time: new Date(from).toISOString(), entity_ids: ids, minimal_response: !needAttr, no_attributes: !needAttr, significant_changes_only: false })
        .catch(() => ({}));
      flight = { key, ask };
      res = (await ask) || {};
      if (flight?.ask === ask) flight = null;
      kept = { key, at: Date.now(), res };
    }
    const lines = series.map((s) => {
      const pts = (res[s.id] || []).map((x) => {
        const v = s.attr ? Number((x.a || x.attributes || {})[s.attr]) : Number(x.s ?? x.state);
        return { t: Math.max(from, ((x.lu ?? x.lc) || Date.parse(x.last_updated) / 1000) * 1000), v };
      }).filter((p) => Number.isFinite(p.v));
      // attributes are only sent when they change; carry the last value forward
      return { ...s, pts };
    }).filter((s) => s.pts.length);
    if (!lines.length) {
      read = null;
      plot.replaceChildren(h("div", { class: "hp-muted small center" }, t("no_data")));
      return;
    }
    const all = lines.flatMap((l) => l.pts.map((p) => p.v));
    let lo = Math.min(...all);
    let hi = Math.max(...all);
    if (hi - lo < minSpan) { const m = (hi + lo) / 2; lo = m - minSpan / 2; hi = m + minSpan / 2; }
    const t1 = Date.now();
    const X = (tm) => ((tm - from) / (t1 - from)) * 300;
    const Y = (v) => 66 - ((v - lo) / (hi - lo)) * 60;
    const svg = svgEl("svg", { viewBox: "0 0 300 72", preserveAspectRatio: "none" });
    for (const l of lines) {
      let d = `M${X(l.pts[0].t).toFixed(1)} ${Y(l.pts[0].v).toFixed(1)}`;
      for (const p of l.pts.slice(1)) d += l.step ? ` H${X(p.t).toFixed(1)} V${Y(p.v).toFixed(1)}` : ` L${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`;
      d += ` H300`;
      if (l.area) svg.append(svgEl("path", { d: `${d} V72 H${X(l.pts[0].t).toFixed(1)} Z`, class: `area ${l.cls || ""}` }));
      svg.append(svgEl("path", { d, class: `line ${l.cls || ""}` }));
    }
    plot.replaceChildren(svg);
    read = { hass, lines, from, to: t1, all: `${fmt(hass, lo, digits)}–${fmt(hass, hi, digits)}${unit}` };
    cursor.hidden = true;
    range.textContent = read.all;
  };
  return box;
}

/** "Mehr" → Home Assistant's own dialog. */
export function moreButton(ctx, sheet, entityId, openMoreInfo) {
  const b = btn("mdi:home-assistant", t("more_short"));
  b.addEventListener("click", () => { sheet.close(); openMoreInfo(ctx.root, entityId); });
  return b;
}
