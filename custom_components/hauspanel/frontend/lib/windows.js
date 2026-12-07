// Windows that know they are tilted. Everywhere else a window was a binary sensor where on meant
// open, read in about ten places; a window tilted open counted as wide open. Zigbee2MQTT
// (`opening_state`) and Homematic (`CLOSED`/`TILTED`/`OPEN`) report the three states as one value,
// and a KNX house usually has two contacts per window plus a template sensor that does the same.
// This module is the one place that reads them, so every view counts the same thing (#95).
import { t } from "./i18n.js";

/** The three states such a sensor reports, lower case. */
export const WINDOW_WORDS = ["closed", "tilted", "open"];

/** The state word a sensor reports, lower-cased, or null when it says none of the three. */
function word(st) {
  const s = String(st && st.state != null ? st.state : "").toLowerCase();
  return WINDOW_WORDS.includes(s) ? s : null;
}

const deviceOf = (hass, id) => (hass && hass.entities && hass.entities[id] ? hass.entities[id].device_id : null) || null;

/** A plain window contact: a binary sensor of class window or opening, where on means open. */
export const isWindowContact = (hass, id) => typeof id === "string" && id.startsWith("binary_sensor.")
  && ["window", "opening"].includes(hass?.states?.[id]?.attributes?.device_class);

/**
 * An enum sensor whose options are exactly closed, tilted and open. That alone makes it a window:
 * no other kind of device offers that set of three.
 */
export function isWindowEnum(hass, id) {
  if (typeof id !== "string" || !id.startsWith("sensor.")) return false;
  const opts = hass?.states?.[id]?.attributes?.options;
  if (!Array.isArray(opts) || opts.length !== 3) return false;
  const low = opts.map((o) => String(o).toLowerCase());
  return WINDOW_WORDS.every((w) => low.includes(w));
}

/** The devices that have a window contact on them, worked out once for a whole list. */
export const contactDevices = (hass) => new Set(Object.keys(hass?.states || {})
  .filter((id) => isWindowContact(hass, id)).map((id) => deviceOf(hass, id)).filter(Boolean));

/**
 * Does this sensor speak a window's state? Either because its options say so, or because it reports
 * one of the three words and sits on the same device as a window contact. The value on its own is
 * never enough: a gate, a valve and a damper report open and closed too.
 */
export function isWindowSensor(hass, id, devs) {
  if (typeof id !== "string" || !id.startsWith("sensor.")) return false;
  if (!word(hass?.states?.[id])) return false;
  if (isWindowEnum(hass, id)) return true;
  const dev = deviceOf(hass, id);
  return !!dev && (devs || contactDevices(hass)).has(dev);
}

/**
 * What state this window is in: "open", "tilted", "closed", or null when the entity is no window or
 * has nothing to say right now. `devs` is the set from contactDevices, passed in for a whole list.
 * An unavailable sensor says nothing, and then the plain contacts of its device speak again.
 */
export function windowState(hass, id, devs) {
  const st = hass?.states?.[id];
  if (!st || st.state === "unavailable" || st.state === "unknown") return null;
  if (typeof id === "string" && id.startsWith("sensor.")) return isWindowSensor(hass, id, devs) ? word(st) : null;
  if (isWindowContact(hass, id)) return st.state === "on" ? "open" : "closed";
  return null;
}

/**
 * Every window in the house, one entry per window: { id, state, dev, speaks }. Where a sensor speaks
 * a window's state, the contacts of its device are in `speaks` and appear nowhere else, so a window
 * with two contacts and a state sensor stands there once instead of three times.
 *
 * `keep(id)` is the caller's own filter — its room, what Home Assistant hides, the car's own contacts.
 * A speaking sensor passes when either it or one of its contacts does, because the two are one window
 * and the sensor itself often sits in no room at all.
 */
export function windowsOf(hass, keep) {
  const ok = typeof keep === "function" ? keep : () => true;
  const ids = Object.keys(hass?.states || {});
  const devs = contactDevices(hass);
  const out = [];
  const spoken = new Set();
  for (const id of ids) {
    if (!id.startsWith("sensor.")) continue;
    const state = windowState(hass, id, devs);
    if (!state) continue;
    const dev = deviceOf(hass, id);
    const speaks = dev ? ids.filter((o) => isWindowContact(hass, o) && deviceOf(hass, o) === dev) : [];
    for (const o of speaks) spoken.add(o);
    if (ok(id) || speaks.some(ok)) out.push({ id, state, dev, speaks });
  }
  for (const id of ids) {
    if (spoken.has(id) || !isWindowContact(hass, id) || !ok(id)) continue;
    // A group of window contacts (Magic Areas, A214) only while none of its own contacts counts here.
    const members = hass.states[id].attributes?.entity_id;
    if (Array.isArray(members) && members.some((m) => m !== id && isWindowContact(hass, m) && ok(m))) continue;
    const state = windowState(hass, id, devs);
    if (state) out.push({ id, state, dev: deviceOf(hass, id), speaks: [] });
  }
  return out;
}

/**
 * Is this window letting air in? Airing, the "window open while heating" notice and the weather hint
 * ask this: for them a tilted window is an open one, because the heat goes out either way.
 */
export const windowAjar = (state) => state === "open" || state === "tilted";

/** How many windows are open and how many only tilted, for "2 open, 1 tilted". */
export function windowCounts(hass, keep) {
  const list = windowsOf(hass, keep);
  return {
    open: list.filter((w) => w.state === "open").length,
    tilted: list.filter((w) => w.state === "tilted").length,
    closed: list.filter((w) => w.state === "closed").length,
    list,
  };
}

/** A tilted window gets its own icon, so a glance tells it from a wide open one. */
export const windowIcon = (state) => (state === "tilted" ? "mdi:window-open"
  : state === "open" ? "mdi:window-open-variant" : "mdi:window-closed-variant");

/** The state in words, for a pill or a row. */
export const windowText = (state) => t(state === "tilted" ? "win_tilted" : state === "open" ? "win_open" : "win_closed");
