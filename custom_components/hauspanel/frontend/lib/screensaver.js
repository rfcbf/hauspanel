// Screensaver for wall tablets: after a while without a touch, a calm screen with the time, the weather
// and what is left of today. A tap (or the doorbell) brings HausPanel back. Dimmed at night.
import { h, icon, formatTime, formatDate, formatNumber } from "./util.js";
import { WEATHER_ICONS } from "./domains.js";
import { t } from "./i18n.js";
import { photoFrame } from "./photos.js";

/** Minutes to choose from in Settings → This screen (0 = off). */
export const SAVER_MINUTES = [0, 2, 5, 15, 30];

/** "HH:MM" as minutes after midnight, or null. */
const toMin = (v) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v ?? "").trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Whether it is night by one choice (A103, A211): `when` "sun" (sun.sun below the horizon, without it 22:00 to
 * 6:00), "time" (between `from` and `to`, also across midnight) or "entity" (while that switch is on; unavailable
 * or missing counts as day). The night view and the screensaver each keep their own choice.
 */
export function nightWindow({ when, entity, from, to } = {}, hass, now = new Date()) {
  if (when === "entity") return hass?.states?.[entity]?.state === "on";
  if ((when || "sun") === "time") {
    const f = toMin(from ?? "22:00");
    const e = toMin(to ?? "06:00");
    if (f == null || e == null || f === e) return false;
    const m = now.getHours() * 60 + now.getMinutes();
    return f < e ? m >= f && m < e : m >= f || m < e;
  }
  const s = hass?.states?.["sun.sun"]?.state;
  if (s === "below_horizon") return true;
  if (s === "above_horizon") return false;
  const hr = now.getHours();
  return hr >= 22 || hr < 6;
}

/** Night by the sun: sun.sun below the horizon, or without it 22:00 to 6:00. */
export const isNight = (hass, now = new Date()) => nightWindow({}, hass, now);

/** Night for the screensaver of this screen (A211): by the sun, two times or a switch, like the night view. */
export const saverNight = (dev, hass, now = new Date()) =>
  nightWindow({ when: dev?.saverDimWhen, entity: dev?.saverDimEntity, from: dev?.saverDimFrom, to: dev?.saverDimTo }, hass, now);

/** What the screensaver shows at night: "clock" (dimmed, as before), "black" (a black screen, a tap wakes it) or "" by day or undimmed. */
export const saverNightLook = (dev, night) => (night && dev?.saverDim !== false ? (dev?.saverDimLook === "black" ? "black" : "clock") : "");

/** Layouts that get a screensaver: the wall layouts, not the phone and not the security screen (it has its own). */
export const saverLayout = (layout) => !["phone", "security"].includes(layout);

/** Photos only when a folder is picked, and not at night while the screensaver is dimmed (then just the dark clock). */
export const saverPhotosOn = (dev, night) => !!dev?.saverPhotos && !(night && dev.saverDim !== false);

/** Whether the screensaver should come up now. */
export function saverDue({ minutes, idleSec, layout, sheets = 0, editing = false, hidden = false }) {
  return minutes > 0 && saverLayout(layout) && !editing && !sheets && !hidden && idleSec >= minutes * 60;
}

/** What is left of today, at most `max`: all-day events first, then by start. */
export function saverEvents(events, now = new Date(), max = 3) {
  return (events || [])
    .filter((e) => e.allDay || e.end > now)
    .sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start))
    .slice(0, max);
}

/**
 * The screensaver of one panel. Call tick() every second and activity() on each touch.
 * The panel element is its ctx (hass, settings.device, layout, sheets, editing, weather, agenda).
 */
export function screensaver(ctx, root) {
  let idle = 0;
  let el = null;
  let lastMin = -1;
  let forced = false; // shown from the settings: stays until a touch, even with the settings open
  const time = h("div", { class: "hp-saver-time" });
  const date = h("div", { class: "hp-saver-date" });
  const weather = h("div", { class: "hp-saver-weather" });
  const events = h("div", { class: "hp-saver-events" });
  const box = h("div", { class: "hp-saver-box" }, time, date, weather, events);
  const photos = photoFrame(ctx);

  const minutes = () => Number(ctx.settings.device.saver) || 0;

  const fill = () => {
    const hass = ctx.hass;
    const now = new Date();
    time.textContent = formatTime(hass, now);
    date.textContent = formatDate(hass, now, { weekday: "long", month: "long", day: "numeric" });

    const c = ctx.weather?.current();
    weather.hidden = !c;
    if (c) {
      // High and low only when they say something (late in the day the forecast often has both the same).
      const hi = c.high != null ? formatNumber(hass, c.high, 0) : null;
      const lo = c.low != null ? formatNumber(hass, c.low, 0) : null;
      const hiLo = hi != null && lo != null && hi !== lo ? `${hi}° / ${lo}°` : "";
      weather.replaceChildren(icon(WEATHER_ICONS[c.condition] || "mdi:weather-partly-cloudy"),
        h("b", {}, c.temperature != null ? `${formatNumber(hass, c.temperature, 0)}°` : ""),
        h("span", {}, [c.label, hiLo].filter(Boolean).join(" · ")));
    }

    const list = saverEvents(ctx.agenda?.todayEvents(), now);
    events.hidden = !list.length;
    events.replaceChildren(...list.map((e) => h("div", { class: "hp-saver-ev" },
      h("span", {}, e.allDay ? t("all_day") : formatTime(hass, e.start)), h("b", {}, e.summary))));

    const dev = ctx.settings.device;
    const night = saverNight(ctx.settings.device, hass, now);
    const withPhotos = saverPhotosOn(dev, night);
    if (el && withPhotos !== el.classList.contains("photos")) {
      el.classList.toggle("photos", withPhotos);
      if (withPhotos) photos.start();
      else photos.stop();
    }
    // Moves a little every minute so nothing burns into the screen (over photos only a little, in its corner).
    const [mx, my] = withPhotos ? [4, 3] : [24, 20];
    box.style.transform = `translate(${Math.round((Math.random() - 0.5) * mx)}vw, ${Math.round((Math.random() - 0.5) * my)}vh)`;
    const look = saverNightLook(dev, night);
    el?.classList.toggle("night", !!look);
    el?.classList.toggle("black", look === "black");
  };

  const show = (force = false) => {
    forced = force;
    if (el) return;
    el = h("div", { class: "hp-saver", role: "button", "aria-label": t("saver_wake") }, photos.el, box);
    // The tap that wakes the screen only wakes it: it doesn't reach the tile underneath.
    const wake = (e) => { e.preventDefault(); e.stopPropagation(); hide(); };
    el.addEventListener("pointerdown", wake);
    el.addEventListener("click", (e) => e.stopPropagation());
    lastMin = -1;
    fill();
    root.append(el);
    requestAnimationFrame(() => el?.classList.add("on"));
  };

  const hide = () => {
    idle = 0;
    if (!el) return;
    const old = el;
    el = null;
    photos.stop();
    old.remove();
  };

  return {
    get shown() { return !!el; },
    /** Every second from the panel's clock. */
    tick() {
      if (el) {
        // A popup opening on its own (the doorbell) wakes the screen.
        if (!forced && (ctx.sheets.size || !saverLayout(ctx.layout) || !minutes() || ctx._night?.blocksSaver())) return hide();
        const m = new Date().getMinutes();
        if (m !== lastMin) { lastMin = m; fill(); }
        photos.tick();
        return;
      }
      idle++;
      // At night the night view can take the screensaver's place (Settings → This screen).
      if (ctx._night?.blocksSaver()) return;
      if (saverDue({ minutes: minutes(), idleSec: idle, layout: ctx.layout, sheets: ctx.sheets.size, editing: ctx.editing, hidden: document.hidden })) show();
    },
    /** A touch, a key or the mouse wheel anywhere in the panel. */
    activity() {
      if (!el) idle = 0;
    },
    /** "Show now" in the settings. */
    tryNow: () => show(true),
    hide,
  };
}
