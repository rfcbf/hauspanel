// The appliance popup: washer, dryer and dishwasher with a moving drum, progress ring, time left,
// when it is done, live power, maintenance hints and the last runs (WashData and Home Connect).
import { h, icon, formatTime, formatDate } from "./util.js";
import { openMoreInfo } from "./domains.js";
import { openSheet, plugPickDialog } from "./dialogs.js";
import { watts, formatWatts, usageBlock, plugEntityFor, applianceSlots, applianceState, applianceLeft, houseAppliances, applianceHide } from "./usage.js";
import { btn, twoTap } from "./popkit.js";
import { leftText } from "./timers.js";
import { t } from "./i18n.js";

const RUN = new Set(["running", "run", "starting", "ending", "läuft", "active", "washing", "drying", "spinning", "rinsing", "in_use"]);
const PAUSE = new Set(["paused", "user_paused", "pause", "interrupted", "program_interrupted", "rinse_hold"]);
const DONE = new Set(["finished", "clean", "anti_wrinkle", "program_ended"]);
const LATER = new Set(["delay_wait", "delayedstart", "delayed_start", "waiting_to_start", "programmed"]);
const NONE = new Set(["", "none", "off", "unknown", "unavailable", "detecting...", "auto_detect", "no_program", "not_running"]);

/** Washer, dryer or dishwasher, from the device's name and model. */
export function applianceKind(text) {
  return /dry|trock/i.test(text) ? "dryer" : /dish|spül|spul|geschirr/i.test(text) ? "dish" : "washer";
}

/** Every entity that tells something about the appliance: its own device and a twin of the same name in the room. */
export function sensorsOf(hass, dev) {
  const d = hass.devices?.[dev];
  const name = (d?.name_by_user || d?.name || "").toLowerCase();
  const devs = new Set([dev]);
  if (d?.area_id && name) {
    for (const o of Object.values(hass.devices || {})) {
      if (o.area_id === d.area_id && (o.name_by_user || o.name || "").toLowerCase() === name) devs.add(o.id);
    }
  }
  // The device that ran the cycle first, so its sensors win over the twin's.
  return applianceSlots(hass, [dev, ...[...devs].filter((x) => x !== dev)]);
}

const num = (hass, id) => {
  const v = Number(hass.states[id]?.state);
  return id && Number.isFinite(v) ? v : null;
};
const minutes = (hass, id) => {
  const v = num(hass, id);
  if (v == null) return null;
  const u = hass.states[id].attributes.unit_of_measurement;
  return u === "s" ? v / 60 : u === "h" ? v * 60 : v;
};
const pretty = (s) => {
  // "dishcare_dishwasher_program_eco_50" → "Eco 50"
  const x = String(s).replace(/^.*program_/, "").replace(/_/g, " ").trim();
  return x.charAt(0).toUpperCase() + x.slice(1);
};
const clock = (hass, d) => formatTime(hass, d);
const MAINT = { lint_filter: "maint_lint", condenser_clean: "maint_condenser", descale: "maint_descale", drum_clean: "maint_drum", filter_clean: "maint_filter" };

export function readAppliance(hass, s) {
  const raw = applianceState(hass.states[s.state]);
  const phase = raw === "running" || raw === "run" || RUN.has(raw) ? "run" : PAUSE.has(raw) ? "pause" : DONE.has(raw) ? "done" : LATER.has(raw) ? "later" : "off";
  const prog = hass.states[s.program]?.state;
  const program = prog === "detecting..." ? t("app_detecting") : NONE.has(String(prog || "").toLowerCase()) ? null : pretty(prog);
  const ph = hass.states[s.phase]?.state;
  const step = NONE.has(String(ph || "").toLowerCase()) ? null : pretty(ph);
  const left = applianceLeft(hass, s);
  const elapsed = minutes(hass, s.elapsed);
  const total = minutes(hass, s.total);
  let progress = num(hass, s.progress);
  if (!(progress > 0) && elapsed && total) progress = Math.min(99, (elapsed / total) * 100);
  if (!(progress > 0) && elapsed && left) progress = (elapsed / (elapsed + left)) * 100;
  const active = phase === "run" || phase === "pause";
  return {
    raw, phase, active, program, step,
    left: active && left > 0 ? left : null,
    elapsed: active && elapsed > 0 ? elapsed : null,
    progress: active && progress > 0 ? Math.min(100, progress) : null,
    power: watts(hass, s.power),
    count: num(hass, s.count),
  };
}

export function stateLabel(r) {
  if (r.phase === "run") return r.raw === "starting" ? t("app_starting") : r.raw === "ending" ? t("app_ending") : t("running");
  if (r.phase === "pause") return r.raw === "interrupted" || r.raw === "program_interrupted" ? t("app_interrupted") : t("paused");
  if (r.phase === "done") return r.raw === "anti_wrinkle" ? t("app_anti_wrinkle") : r.raw === "clean" ? t("app_clean") : t("app_finished");
  if (r.phase === "later") return t("starts_later");
  return r.raw === "ready" || r.raw === "idle" ? t("app_ready") : t("off");
}

/**
 * What the chip for the household machines says, and whether Home shows it at all. `list` is
 * [{ name, phase }], the phases readAppliance gives, so the wording is testable without a page.
 *
 * A machine that is done but still full is the whole point of the chip, so it is named before one that
 * merely runs: nobody needs reminding that the washer is washing, but a full dryer is forgotten (#102).
 */
export function applianceChip(list, always = false) {
  const all = Array.isArray(list) ? list : [];
  const done = all.filter((a) => a.phase === "done");
  const run = all.filter((a) => a.phase === "run" || a.phase === "pause");
  if (done.length === 1) return { text: t("app_chip_done", { name: done[0].name }), show: true, alert: true };
  if (done.length > 1) return { text: t("app_chip_n_done", { n: done.length }), show: true, alert: true };
  if (run.length === 1) return { text: t("app_chip_running", { name: run[0].name }), show: true, active: true };
  if (run.length > 1) return { text: t("app_chip_n_running", { n: run.length }), show: true, active: true };
  // Set to stay (A209): on Home with "Nothing running", but not highlighted.
  return { text: all.length ? t("app_chip_idle") : "–", show: !!always && all.length > 0 };
}

// ---- delayed start (Home Connect NG, #41)

/** "01:30:00" (a time entity's state) → seconds, else null. */
export function hmsSeconds(v) {
  const m = /^(\d{1,2}):(\d\d)(?::(\d\d))?$/.exec(String(v ?? "").trim());
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0) : null;
}

/** Seconds → "HH:MM:SS" for time.set_value; a clock holds at most a second short of a day. */
export function hms(sec) {
  const v = Math.max(0, Math.min(Math.round(sec), 24 * 3600 - 1));
  const p = (n) => String(n).padStart(2, "0");
  return `${p(Math.floor(v / 3600))}:${p(Math.floor((v % 3600) / 60))}:${p(v % 60)}`;
}

export const DELAY_STEP = 30;
export const DELAY_MAX = 24 * 60;

/** The program's whole length in minutes: the estimated total, else the time left it shows while ready or waiting, else the finish-in clock. */
export function programMinutes(hass, s) {
  const tot = minutes(hass, s.progtime);
  if (tot > 0) return tot;
  const rem = minutes(hass, s.remaining);
  if (rem > 0) return rem;
  const fin = s.finishin && hmsSeconds(hass.states[s.finishin]?.state);
  return fin > 0 ? fin / 60 : null;
}

/**
 * Can the appliance be started later from here? "start" (a dishwasher's start-in clock), "finish" (a washer's
 * finish-in clock) or null. Only when it is ready, the start button is there and not unavailable (a button
 * never pressed is "unknown", that is fine) and remote start is not off (a washer's stays unavailable and
 * starts anyway).
 */
export function delayKind(hass, s) {
  const kind = s.startin ? "start" : s.finishin ? "finish" : null;
  if (!kind || !s.startbtn || applianceState(hass.states[s.state]) !== "ready") return null;
  const b = hass.states[s.startbtn];
  if (!b || b.state === "unavailable" || !hass.states[kind === "start" ? s.startin : s.finishin]) return null;
  if (s.remote && hass.states[s.remote]?.state === "off") return null;
  if (kind === "finish" && !(delayMax(kind, programMinutes(hass, s)) >= DELAY_STEP)) return null;
  return kind;
}

/** The most a delay can be: a day for the start-in clock; for finish-in, a day minus the program, in whole steps. */
export function delayMax(kind, dur) {
  if (kind === "start") return DELAY_MAX;
  if (!(dur > 0)) return 0;
  return Math.floor((DELAY_MAX - dur) / DELAY_STEP) * DELAY_STEP;
}

/** The next delay in 30-minute steps (like customStep in timers.js), between one step and `max`. */
export function delayStep(min, dir, max = DELAY_MAX) {
  const q = dir > 0 ? Math.floor(min / DELAY_STEP) + 1 : Math.ceil(min / DELAY_STEP) - 1;
  return Math.min(max, Math.max(DELAY_STEP, q * DELAY_STEP));
}

/**
 * A delay of `d` minutes: what the clock is set to and when the machine starts and is done. The start-in
 * clock takes the delay, the finish-in clock the delay plus the program (never less than the program).
 */
export function delayPlan(kind, d, dur, now = Date.now()) {
  const startAt = new Date(now + d * 60000);
  const doneAt = dur > 0 ? new Date(startAt.getTime() + dur * 60000) : null;
  const value = hms((kind === "finish" ? d + (dur || 0) : d) * 60);
  return { value, startAt, doneAt };
}

/**
 * While it waits: when it starts and when it is done (Dates, null when not known). Both clocks count down
 * once a minute, so the moment of their last update plus their value stays the same. Home Connect's own
 * end time ignores the wait and is not used.
 */
export function delayedTimes(hass, s) {
  const read = (id) => {
    const st = id && hass.states[id];
    const v = hmsSeconds(st?.state);
    const at = Date.parse(st?.last_updated || st?.last_changed);
    return v > 0 && Number.isFinite(at) ? at + v * 1000 : null;
  };
  const dur = programMinutes(hass, s);
  const start = read(s.startin);
  if (start) return { startAt: new Date(start), doneAt: dur > 0 ? new Date(start + dur * 60000) : null };
  const done = read(s.finishin);
  if (done) {
    const tot = minutes(hass, s.progtime);
    return { startAt: tot > 0 ? new Date(done - tot * 60000) : null, doneAt: new Date(done) };
  }
  return { startAt: null, doneAt: null };
}

/** An open door: a binary_sensor that is on, or a sensor saying open. */
export function doorOpen(hass, id) {
  const st = id && hass.states[id];
  if (!st) return false;
  return id.startsWith("binary_sensor.") ? st.state === "on" : /open|offen/i.test(st.state || "");
}

/** The drum: porthole and water for the washer, tumbling laundry for the dryer, rising bubbles for the dishwasher. */
function drum(kind) {
  const inner = kind === "dish"
    ? [h("i", { class: "hp-app-rack" }), ...[0, 1, 2, 3, 4, 5].map((i) => h("b", { class: "hp-app-bubble", style: { "--i": i } }))]
    : kind === "dryer"
      ? [h("i", { class: "hp-app-tumble" }, h("b"), h("b"), h("b")), h("i", { class: "hp-app-heat" })]
      : [h("i", { class: "hp-app-water" }), h("i", { class: "hp-app-water two" }), h("i", { class: "hp-app-tumble" }, h("b"), h("b"))];
  return h("div", { class: `hp-app-drum ${kind}` }, ...inner, h("i", { class: "hp-app-glass" }));
}

const SVGNS = "http://www.w3.org/2000/svg";
function ring() {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 120 120");
  svg.setAttribute("class", "hp-app-ring");
  const mk = (cls) => {
    const c = document.createElementNS(SVGNS, "circle");
    c.setAttribute("cx", "60");
    c.setAttribute("cy", "60");
    c.setAttribute("r", "55");
    c.setAttribute("pathLength", "100");
    c.setAttribute("class", cls);
    svg.append(c);
    return c;
  };
  mk("track");
  const bar = mk("bar");
  return { svg, set(p) {
    svg.classList.toggle("spin", p == null);
    bar.style.strokeDasharray = `${p == null ? 18 : Math.max(0.5, p)} 100`;
  } };
}

/** Power since the cycle began (at most 4 hours) as a soft area chart. */
function powerChart(ctx, s) {
  const box = h("div", { class: "hp-app-chart" });
  const head = h("div", { class: "hp-app-chart-head" }, h("small", {}, t("power_curve")), h("small", { class: "max" }));
  const plot = h("div", { class: "hp-app-plot" });
  box.append(head, plot);
  let pts = [];
  let from = Date.now() - 3600e3;
  const draw = () => {
    if (pts.length < 2) {
      plot.replaceChildren(h("div", { class: "hp-muted small center" }, t("no_data")));
      return;
    }
    const t0 = from;
    const t1 = Date.now();
    const max = Math.max(...pts.map((p) => p.v), 10);
    const X = (tm) => ((tm - t0) / Math.max(1, t1 - t0)) * 300;
    const Y = (v) => 70 - (v / max) * 64;
    let d = `M0 70 L${X(pts[0].t).toFixed(1)} ${Y(pts[0].v).toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) d += ` H${X(pts[i].t).toFixed(1)} V${Y(pts[i].v).toFixed(1)}`;
    d += ` H300`;
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("viewBox", "0 0 300 72");
    svg.setAttribute("preserveAspectRatio", "none");
    const area = document.createElementNS(SVGNS, "path");
    area.setAttribute("d", `${d} V72 H0 Z`);
    area.setAttribute("class", "area");
    const line = document.createElementNS(SVGNS, "path");
    line.setAttribute("d", d);
    line.setAttribute("class", "line");
    svg.append(area, line);
    plot.replaceChildren(svg);
    head.querySelector(".max").textContent = `max ${formatWatts(ctx.hass, max)}`;
  };
  box.load = async (hass, startedMin) => {
    if (!s.power) {
      box.hidden = true;
      return;
    }
    from = Date.now() - Math.min(240, Math.max(30, (startedMin || 60) + 5)) * 60000;
    try {
      const r = await hass.callWS({ type: "history/history_during_period", start_time: new Date(from).toISOString(), entity_ids: [s.power], minimal_response: true, no_attributes: true });
      pts = (r[s.power] || []).map((x) => ({ t: Math.max(from, (x.lu ?? x.lc) * 1000), v: Number(x.s) })).filter((p) => Number.isFinite(p.v));
    } catch { pts = []; }
    draw();
  };
  box.push = (hass) => {
    const v = watts(hass, s.power);
    if (v == null) return;
    const last = pts[pts.length - 1];
    if (!last || last.v !== v) pts.push({ t: Date.now(), v });
    draw();
  };
  return box;
}

/** The last runs WashData remembers (admins only; quietly empty otherwise). */
async function lastRuns(ctx, dev) {
  const d = ctx.hass.devices?.[dev];
  for (const entry of d?.config_entries || []) {
    try {
      const r = await ctx.hass.connection.sendMessagePromise({ type: "ha_washdata/get_device_cycles", entry_id: entry, limit: 6, offset: 0, imported_offset: 0 });
      const list = (r.cycles || []).filter((c) => c.status === "completed" || c.status === "interrupted").slice(0, 4);
      if (list.length) return list;
    } catch { /* not WashData, or no rights */ }
  }
  return [];
}

export function openAppliance(ctx, dev, { plug } = {}) {
  const hass = ctx.hass;
  const d = hass.devices?.[dev];
  const s = sensorsOf(hass, dev);
  if (!s.state) return;
  const name = d?.name_by_user || d?.name || "";
  const kind = applianceKind(`${name} ${d?.model || ""} ${s.state}`);
  const area = d?.area_id && ctx.model.areaById.get(d.area_id)?.name;

  const rg = ring();
  const big = h("b");
  const unit = h("small");
  const center = h("div", { class: "hp-app-center" }, big, unit);
  const dial = h("div", { class: "hp-app-dial" }, rg.svg, drum(kind), center);
  const status = h("span", { class: "hp-app-status" });
  const prog = h("div", { class: "hp-app-prog" });
  const eta = h("div", { class: "hp-app-eta" });
  const hero = h("div", { class: `hp-app-hero ${kind}` }, dial, h("div", { class: "hp-app-info" }, status, prog, eta));

  const stat = (ic, label) => {
    const v = h("b");
    const el = h("div", { class: "hp-app-stat" }, icon(ic), h("div", {}, v, h("small", {}, label)));
    el.v = v;
    return el;
  };
  const sPow = stat("mdi:flash", t("power_now"));
  const sTime = stat("mdi:timer-outline", t("app_running_for"));
  const sCount = stat("mdi:counter", t("app_cycles"));
  const stats = h("div", { class: "hp-app-stats" }, sPow, sTime, sCount);
  const chart = powerChart(ctx, s);
  const hints = h("div", { class: "hp-app-hints" });
  const runs = h("div", { class: "hp-app-runs" });

  const actions = h("div", { class: "hp-sheet-actions hp-app-foot" });
  const unloadBtn = s.unload ? h("button", { class: "hp-btn primary" }, icon("mdi:check-circle-outline"), t("app_unloaded")) : null;
  unloadBtn?.addEventListener("click", () => {
    ctx.hass.callService("button", "press", { entity_id: s.unload });
    unloadBtn.disabled = true;
  });
  const more = h("button", { class: "hp-btn ghost" }, icon("mdi:home-assistant"), t("more_short"));
  // Opened from its socket: the socket's own usage popup is one tap away.
  plug ||= plugEntityFor(hass, dev, ctx.settings.s.plugPick);
  const usage = plug && !["unavailable", "unknown"].includes(hass.states[plug]?.state) ? usageBlock(ctx, plug) : null;
  const plugBtn = plug && plug.startsWith("switch.") ? h("button", { class: "hp-btn ghost" }, icon("mdi:power-socket-de"), t("app_socket")) : null;
  actions.append(...[unloadBtn, plugBtn, more].filter(Boolean));
  // Another socket (one outlet of a power strip) by hand.
  // Start later (Home Connect NG): pick when, then two taps set the clock and press start.
  let delay = 2 * DELAY_STEP;
  const dLess = h("button", { class: "hp-round small", "aria-label": t("timer_less") }, icon("mdi:minus"));
  const dMore = h("button", { class: "hp-round small", "aria-label": t("timer_more") }, icon("mdi:plus"));
  const dLabel = h("small");
  const dVal = h("b", { "aria-live": "polite" });
  const dSub = h("small");
  const dGo = twoTap(btn("mdi:clock-start", t("app_start_later"), "primary"), async () => {
    const kind = delayKind(ctx.hass, s);
    if (!kind) return;
    const plan = delayPlan(kind, delay, programMinutes(ctx.hass, s));
    dGo.disabled = true;
    try {
      await ctx.hass.callService("time", "set_value", { entity_id: kind === "start" ? s.startin : s.finishin, time: plan.value });
      await ctx.hass.callService("button", "press", { entity_id: s.startbtn });
    } catch { /* Home Connect says why in its own log; the popup shows what the machine does */ }
    dGo.disabled = false;
  });
  const delayBox = h("div", { class: "hp-app-delay" },
    h("div", { class: "hp-app-delay-pick" }, dLess, h("div", { class: "hp-app-delay-val" }, dLabel, dVal, dSub), dMore), dGo);
  delayBox.hidden = true;
  const drawDelay = (hs) => {
    const kind = delayKind(hs, s);
    delayBox.hidden = !kind;
    if (!kind) return;
    const dur = programMinutes(hs, s);
    const max = delayMax(kind, dur);
    delay = Math.min(max, Math.max(DELAY_STEP, delay));
    const plan = delayPlan(kind, delay, dur);
    dLess.disabled = delay <= DELAY_STEP;
    dMore.disabled = delay >= max;
    dLabel.textContent = t(kind === "start" ? "app_start_at" : "app_finish_at");
    dVal.textContent = clock(hs, kind === "start" ? plan.startAt : plan.doneAt);
    dSub.textContent = [kind === "start" ? t("app_in_left", { left: leftText(delay) }) : null,
      kind === "start" && plan.doneAt ? t("app_done_at", { time: clock(hs, plan.doneAt) }) : null,
      kind === "finish" ? t("app_starts_at", { time: clock(hs, plan.startAt) }) : null].filter(Boolean).join(" · ");
  };
  dLess.addEventListener("click", () => { delay = delayStep(delay, -1, delayMax(delayKind(ctx.hass, s), programMinutes(ctx.hass, s))); drawDelay(ctx.hass); });
  dMore.addEventListener("click", () => { delay = delayStep(delay, 1, delayMax(delayKind(ctx.hass, s), programMinutes(ctx.hass, s))); drawDelay(ctx.hass); });

  const pickBtn = h("button", { class: "hp-chip small" }, icon("mdi:power-plug-outline"), t("app_socket_pick"));
  const pickRow = h("div", { class: "hp-plug-pick" }, pickBtn);

  const sheet = openSheet(ctx, { title: name, subtitle: area, cls: "appliance machine" });
  more.addEventListener("click", () => {
    sheet.close();
    openMoreInfo(ctx.root, s.state);
  });
  plugBtn?.addEventListener("click", () => {
    sheet.close();
    ctx.openDetailsPlain?.(plug);
  });
  pickBtn.addEventListener("click", () => {
    sheet.close();
    plugPickDialog(ctx, dev, plug?.startsWith("switch.") ? plug : null, () => openAppliance(ctx, dev));
  });
  sheet.body.append(...[hero, delayBox, stats, chart, usage, hints, runs, actions, pickRow].filter(Boolean));
  if (usage) sheet.updaters.push((hs) => usage.update(hs));

  let wasActive = null;
  const update = (hs) => {
    const r = readAppliance(hs, s);
    hero.classList.toggle("active", r.active);
    hero.classList.toggle("paused", r.phase === "pause");
    hero.classList.toggle("done", r.phase === "done");
    rg.set(r.active ? r.progress : r.phase === "done" ? 100 : 0);
    rg.svg.classList.toggle("idle", !r.active && r.phase !== "done");
    if (r.active && r.left != null) {
      big.textContent = r.left >= 60 ? `${Math.floor(r.left / 60)}:${String(Math.round(r.left % 60)).padStart(2, "0")}` : String(Math.max(1, Math.round(r.left)));
      unit.textContent = r.left >= 60 ? t("app_h_left") : t("app_min_left");
    } else if (r.active && r.progress != null) {
      big.textContent = `${Math.round(r.progress)}`;
      unit.textContent = "%";
    } else if (r.active && r.elapsed != null) {
      big.textContent = String(Math.round(r.elapsed));
      unit.textContent = t("app_min_running");
    } else {
      big.textContent = "";
      unit.textContent = "";
    }
    center.classList.toggle("empty", !big.textContent);
    status.textContent = stateLabel(r);
    status.dataset.phase = r.phase;
    prog.replaceChildren(...[r.program, r.step].filter(Boolean).map((x, i) => h("span", { class: i ? "step" : "" }, x)));
    prog.hidden = !prog.childElementCount;
    const wait = r.phase === "later" ? delayedTimes(hs, s) : null;
    eta.textContent = r.active && r.left != null ? t("app_done_at", { time: clock(hs, new Date(Date.now() + r.left * 60000)) })
      : r.phase === "done" ? t("app_take_out") : r.active ? t("app_no_eta")
        : wait ? [wait.startAt && t("app_starts_at", { time: clock(hs, wait.startAt) }), wait.doneAt && t("app_done_at", { time: clock(hs, wait.doneAt) })].filter(Boolean).join(" · ") : "";
    eta.hidden = !eta.textContent;
    drawDelay(hs);
    sPow.v.textContent = r.power != null ? formatWatts(hs, r.power) : "–";
    sPow.hidden = !s.power || !!usage;
    sTime.v.textContent = r.elapsed != null ? `${Math.round(r.elapsed)} min` : "–";
    sTime.hidden = !s.elapsed;
    sCount.v.textContent = r.count != null ? String(Math.round(r.count)) : "–";
    sCount.hidden = !s.count;
    stats.hidden = ![sPow, sTime, sCount].some((x) => !x.hidden);
    // Hints: maintenance, salt and rinse aid, an open door.
    const list = [];
    const due = hs.states[s.state]?.attributes.maintenance_due;
    for (const m of Array.isArray(due) ? due : []) list.push(["mdi:wrench-outline", MAINT[m] ? t(MAINT[m]) : pretty(m)]);
    const low = (id) => id && !["off", "unavailable", "unknown", "false"].includes(String(hs.states[id]?.state).toLowerCase());
    if (low(s.salt)) list.push(["mdi:shaker-outline", t("app_salt")]);
    if (low(s.rinse)) list.push(["mdi:water-outline", t("app_rinse")]);
    if (doorOpen(hs, s.door)) list.push(["mdi:door-open", t("app_door_open")]);
    hints.replaceChildren(...list.map(([ic, txt]) => h("div", { class: "hp-app-hint" }, icon(ic), h("span", {}, txt))));
    hints.hidden = !list.length;
    if (unloadBtn) unloadBtn.hidden = ["unavailable", "unknown"].includes(hs.states[s.unload]?.state) || r.active;
    if (wasActive !== r.active) {
      wasActive = r.active;
      chart.load(hs, r.elapsed);
    } else chart.push(hs);
  };
  update(hass);
  sheet.updaters.push(update);

  lastRuns(ctx, dev).then((list) => {
    if (!list.length) return;
    runs.append(h("div", { class: "hp-label" }, t("app_last_runs")),
      ...list.map((c) => {
        const st = new Date(c.start_time);
        const when = formatDate(hass, st, { weekday: "short" }) + " " + clock(hass, st);
        return h("div", { class: "hp-app-run" },
          h("span", { class: "when" }, when),
          h("span", { class: "what" }, c.profile_name || t("app_unknown_program")),
          h("span", { class: "dur" }, `${Math.round((c.duration || 0) / 60)} min`));
      }));
  });
}

/**
 * All household machines in one sheet: state and time left, newest news on top. A tap on a row opens
 * that machine's own popup, where it can be started later or emptied (#102).
 */
export function openAppliances(ctx) {
  const list = () => houseAppliances(ctx.hass, undefined, applianceHide(ctx));
  const sheet = openSheet(ctx, { title: t("appliances"), subtitle: t("n_devices", { n: list().length }), cls: "spill-list" });
  const box = h("div", { class: "hp-sec-rows" });
  const draw = (hs) => {
    const machines = list();
    // Done first (something to do), then running, then the quiet ones.
    const rank = (r) => (r.phase === "done" ? 0 : r.active ? 1 : 2);
    const rows = machines.map((a) => ({ a, r: readAppliance(hs, sensorsOf(hs, a.dev)) }))
      .sort((x, y) => rank(x.r) - rank(y.r) || x.a.name.localeCompare(y.a.name));
    box.replaceChildren(...rows.map(({ a, r }) => {
      const sub = [stateLabel(r), r.left != null ? t("min_left", { n: Math.max(1, Math.round(r.left)) }) : null,
        r.progress != null ? `${Math.round(r.progress)} %` : null].filter(Boolean).join(" · ");
      const el = h("div", { class: `hp-sec-row ${r.phase === "done" ? "alert" : ""}`, role: "button", tabindex: "0" },
        h("div", { class: "hp-sec-ic" }, icon(r.phase === "done" ? "mdi:check-circle-outline" : r.active ? "mdi:washing-machine" : "mdi:washing-machine-off")),
        h("div", { class: "hp-sec-text" }, h("b", {}, a.name), h("small", {}, sub)),
        icon("mdi:chevron-right"));
      el.addEventListener("click", () => { sheet.close(); openAppliance(ctx, a.dev); });
      return el;
    }));
    if (!rows.length) box.replaceChildren(h("p", { class: "hp-muted" }, t("app_chip_none")));
  };
  draw(ctx.hass);
  sheet.body.append(box);
  sheet.updaters.push(draw);
  return sheet;
}
