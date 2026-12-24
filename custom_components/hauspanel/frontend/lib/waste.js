// Waste collection: the next pickups from a waste calendar (Waste Collection Schedule, an ICS calendar
// named Abfall/Müll/Waste …) or sensors that count the days. A chip on Home the day before and on the day,
// a popup with the next two weeks.
import { h, icon, startOfDay, addDays, entityName, formatDate } from "./util.js";
import { hideMatcher } from "./model.js";
import { openSheet } from "./dialogs.js";
import { t } from "./i18n.js";

const WASTE = /abfall|m(ü|ue)ll|waste|trash|garbage|recycl|tonne|\bbin\b|bins|afval|d(é|e)chet|poubelle|basura|residuos|rifiuti|odpad|sopor|avfall|lixo|coleta|recicl/i; // lixo, coleta, recicl: fork da casa

/**
 * The calendars and day-count sensors that tell about pickups. `hide` are HausPanel's hide rules
 * (Settings → Hide): what they hide, or what is hidden in Home Assistant, doesn't count.
 */
export function wasteSources(hass, hide) {
  const name = (id) => `${id} ${hass.states[id]?.attributes.friendly_name || ""}`;
  const plat = (id) => hass.entities?.[id]?.platform;
  const hidden = hideMatcher(hass, hide);
  const shown = (id) => !hass.entities?.[id]?.hidden && !hidden(id);
  const calendars = Object.keys(hass.states).filter((id) => id.startsWith("calendar.") && (plat(id) === "waste_collection_schedule" || WASTE.test(name(id))) && shown(id));
  const sensors = Object.keys(hass.states).filter((id) => id.startsWith("sensor.") && hass.states[id].attributes.daysTo != null
    && (plat(id) === "waste_collection_schedule" || WASTE.test(name(id))) && shown(id));
  return { calendars, sensors };
}

// Words in front of a sensor's name that only say "waste" ("Waste Collection Schedule Biomüll", "Müll Papier").
// "Nächste"/"Next" too (A243, #168): "Nächste Gelbe Tonne" is the yellow bin.
const FILLER_WORDS = "(waste )?collection schedule|abfall(kalender)?|m(ü|ue)ll(abfuhr)?|waste|trash|garbage|afval|n(ä|ae)chste[rsn]?|next";
const FILLER = new RegExp(`^(${FILLER_WORDS})\\b[\\s:·-]+`, "i");
const ONLY_FILLER = new RegExp(`^(${FILLER_WORDS})$`, "i");

/** What a day-count sensor is about: its name without the device name and without filler words in front. */
export function sensorWhat(hass, id) {
  const name = entityName(hass, id) || "";
  let rest = name;
  // Filler can come twice ("Müll Nächste Restmülltonne").
  for (let i = 0; i < 3 && FILLER.test(rest); i++) rest = rest.replace(FILLER, "").trim();
  return rest && !ONLY_FILLER.test(rest) ? rest.charAt(0).toUpperCase() + rest.slice(1) : name;
}

/** A sensor's kinds for its next pickup: `types` (only for the format "generic") narrowed down by `upcoming`. */
function sensorTypes(hass, id, nextDay) {
  const a = hass.states[id].attributes;
  if (!Array.isArray(a.types) || !a.types.length) return [sensorWhat(hass, id)];
  if (Array.isArray(a.upcoming)) {
    const that = a.upcoming.filter((c) => c?.date === dayKey(nextDay) && c.type).map((c) => c.type);
    if (that.length) return [...new Set(that)];
  }
  return a.types;
}

/** Colour and icon by kind of bin, from the words in the event (German and English, a few others). */
export function wasteKind(text) {
  const s = String(text || "").toLowerCase();
  if (/gelb|yellow|plastic|plastik|verpack|packag|wertstoff|pmd|lvp/.test(s)) return { kind: "yellow", color: "#f6c945" };
  if (/papier|paper|pappe|cardboard|karton|blau|blue/.test(s)) return { kind: "paper", color: "#4ea5f5" };
  if (/bio|organic|garden|gr(ü|ue)n|braun|brown|kompost|compost|food|gft/.test(s)) return { kind: "bio", color: "#a2763f" };
  if (/glas|glass/.test(s)) return { kind: "glass", color: "#5cc879" };
  if (/sperr|bulky|grobvuil|encombrant/.test(s)) return { kind: "bulky", color: "#a985f5" };
  if (/rest|residual|grau|grey|gray|schwarz|black|general|household|haus/.test(s)) return { kind: "rest", color: "#8f9bab" };
  return { kind: "other", color: "#6cc7b2" };
}

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** All-day events give a date ("2026-11-10"), others a date and time; both as a local day. */
function eventDay(ev) {
  const s = ev.start?.date || ev.start?.dateTime || ev.start;
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : startOfDay(d);
}

/**
 * Pickups in the next `days` days: [{ day: Date, key: "YYYY-MM-DD", what: "Gelbe Tonne", kind, color }], by day.
 * `fetchEvents(calendarId, start, end)` is the calendar API (Home Assistant's REST call in the panel).
 */
export async function loadPickups(hass, fetchEvents, { days = 14, now = new Date(), hide } = {}) {
  const { calendars, sensors } = wasteSources(hass, hide);
  const start = startOfDay(now);
  const end = addDays(start, days);
  const out = [];
  const seen = new Set();
  const add = (day, what, src) => {
    if (!day || day < start || day >= end) return;
    const key = dayKey(day);
    const label = String(what || "").trim() || t("waste");
    if (seen.has(`${key}|${label.toLowerCase()}`)) return;
    seen.add(`${key}|${label.toLowerCase()}`);
    out.push({ day, key, what: label, src, ...wasteKind(label) });
  };
  for (const cal of calendars) {
    try {
      const evs = await fetchEvents(cal, start, end);
      for (const ev of evs || []) add(eventDay(ev), ev.summary || ev.message, "cal");
    } catch { /* that calendar can't be read: skip it */ }
  }
  for (const id of sensors) {
    const a = hass.states[id].attributes;
    const n = Number(a.daysTo);
    if (!Number.isFinite(n)) continue;
    const day = addDays(start, n);
    for (const what of sensorTypes(hass, id, day)) add(day, what, "sensor");
  }
  return samePickups(out);
}

/**
 * One pickup once (A243, #168). The same pickup often comes twice, a little differently: from two calendars
 * for the same town ("Biotonne" and "Biotonne in Townname"), or from a sensor and the calendar ("Collection
 * Schedule Biomüll" and "Biomüll"). On one day, an entry that contains another one as whole words is that one;
 * and a sensor's entry goes when the calendar has the same kind of bin that day ("Gelber Sack" for "Gelbe
 * Tonne"): the calendar's name wins. Sorted by day, then name.
 */
export function samePickups(out) {
  const words = (p) => ` ${p.what.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;
  const kept = out.filter((p) => !out.some((o) => o !== p && o.key === p.key && words(o).length < words(p).length && words(p).includes(words(o))))
    .filter((p, _, all) => !(p.src === "sensor" && p.kind !== "other" && all.some((o) => o.src === "cal" && o.key === p.key && o.kind === p.kind)));
  return kept.sort((x, y) => x.day - y.day || x.what.localeCompare(y.what));
}

/** "Today", "Tomorrow" or the weekday with date. */
/**
 * The pickups the chip still counts: today's and tomorrow's, but today's only until the time set
 * under Settings -> Home -> Status chips. Waste calendars are nearly always all-day entries, so the
 * date alone never says whether the lorry has already been; after that time the chip moves on to
 * tomorrow's pickup, while the popup goes on listing today's (#99).
 */
/**
 * Is today's pickup over and done with, going by the time set in the settings? Nonsense in the setting
 * (empty, "25:00", a number) means no time is set, so nothing is ever hidden by mistake (#99).
 */
export function pickupDone(done, now = new Date()) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(done ?? ""));
  if (!m) return false;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  if (!(mins >= 0 && mins <= 24 * 60)) return false;
  return now.getHours() * 60 + now.getMinutes() >= mins;
}

export function chipPickups(list, done, now = new Date()) {
  const today = new Date(new Date(now).toDateString());
  const days = (p) => Math.round((p.day - today) / 86400e3);
  const soon = (list || []).filter((p) => days(p) <= 1);
  return pickupDone(done, now) ? soon.filter((p) => days(p) > 0) : soon;
}

/**
 * What the chip shows when it is set to stay on Home: the next pickup, however far off, with today's
 * dropped once the done time has passed. `chipPickups` keeps its own meaning — the day before and the
 * day of — so the highlight and the edge still only come when it is nearly time (#108).
 */
export function nextPickups(list, done, now = new Date()) {
  const today = new Date(new Date(now).toDateString());
  const days = (p) => Math.round((p.day - today) / 86400e3);
  const ahead = (list || []).filter((p) => days(p) >= 0);
  return pickupDone(done, now) ? ahead.filter((p) => days(p) > 0) : ahead;
}

/**
 * Bins marked as taken out by hand (house setting wasteCleared: ["2026-12-16|biotonne", …]). A tap on a bin
 * in the popup, today's or tomorrow's, marks it; the chip leaves it out from then on, like the done time does
 * for the whole day. Only that one pickup: the next one of the same bin counts again.
 */
export const pickupId = (p) => `${p.key}|${String(p.what || "").trim().toLowerCase()}`;
/**
 * A kind of bin can be linked to an entity of the house (house setting wasteLinks: { yellow: { entity, on } }),
 * a helper that automations set or a contact on the bin. `on` says what "on" means: "out" (default) the bin
 * stands outside, "due" it still has to go out. Either way only a change from the day before the pickup on
 * counts, so a helper nobody reset since last time doesn't stand for this pickup. Linked kinds follow
 * their entity everywhere, on every panel; the others keep the tap in the popup.
 */
export const WASTE_KINDS = ["rest", "bio", "paper", "yellow", "glass", "bulky", "other"];
export const LINK_DOMAINS = ["input_boolean", "switch", "binary_sensor"];
export const wasteLink = (links, p) => {
  const l = links?.[p?.kind];
  return l && typeof l.entity === "string" && LINK_DOMAINS.includes(l.entity.split(".")[0]) ? { entity: l.entity, on: l.on === "due" ? "due" : "out" } : null;
};
/** Whether the linked entity says this pickup's bin is out: true, false, or null when no entity speaks for it. */
export function linkedOut(hass, links, p) {
  const l = wasteLink(links, p);
  const st = l && hass?.states?.[l.entity];
  if (!st || (st.state !== "on" && st.state !== "off")) return null;
  if ((st.state === "on") !== (l.on === "out")) return false;
  const since = new Date(st.last_changed || 0);
  return since >= addDays(startOfDay(p.day), -1);
}
/** Whether a pickup's bin is out: its linked entity if it has one, else the tap in the popup. */
export function pickupOut(hass, links, cleared, p) {
  const linked = linkedOut(hass, links, p);
  if (linked !== null) return linked;
  return (cleared || []).includes(pickupId(p));
}
/** The pickups whose bin is not out yet. */
export function openPickups(list, cleared, hass = null, links = null) {
  if (!cleared?.length && !(links && Object.keys(links).length)) return list || [];
  return (list || []).filter((p) => !pickupOut(hass, links, cleared, p));
}
/** The action that marks a linked bin as out (or, with `out` false, as not out); null for a sensor, which can't be set. */
export function linkCall(link, out) {
  const dom = link?.entity?.split(".")[0];
  if (dom !== "input_boolean" && dom !== "switch") return null;
  const on = link.on === "due" ? !out : out;
  return [dom, on ? "turn_on" : "turn_off", { entity_id: link.entity }];
}
/** The marks still worth keeping: today's and later ones, so the setting never grows. */
export function keepCleared(cleared, now = new Date()) {
  const today = dayKey(startOfDay(now));
  return (cleared || []).filter((id) => typeof id === "string" && id.slice(0, id.indexOf("|")) >= today);
}
/** The marks with one pickup switched: marked if it wasn't, unmarked if it was. */
export function toggleCleared(cleared, p, now = new Date()) {
  const id = pickupId(p);
  const kept = keepCleared(cleared, now);
  return kept.includes(id) ? kept.filter((x) => x !== id) : [...kept, id];
}

/** What the chip says for one day's pickups (A243): their names, or from three on just how many; the popup lists them all. */
export const chipWhat = (same) => ((same || []).length >= 3 ? t("waste_n", { n: same.length }) : (same || []).map((p) => p.what).join(", "));

/** The three ways the waste chip can be marked (#101). Off is the default. */
export const WASTE_MARKS = ["off", "edge", "blink"];

/**
 * How the chip is marked: "today", "tomorrow" or "" for nothing. It reads the pickups the chip
 * already counts, so a pickup the done time has retired (#99) is no longer "today" here either.
 */
export function wasteMarkKind(pickups, now = new Date()) {
  const first = (pickups || [])[0];
  if (!first) return "";
  const days = Math.round((first.day - new Date(new Date(now).toDateString())) / 86400e3);
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : "";
}

export function whenText(hass, day, now = new Date()) {
  const d = Math.round((startOfDay(day) - startOfDay(now)) / 86400e3);
  if (d === 0) return t("today");
  if (d === 1) return t("tomorrow");
  return formatDate(hass, day, { weekday: "long", day: "numeric", month: "short" });
}

/** The popup: the next two weeks, one line per day with a coloured bin for each kind. */
export function openWaste(ctx, pickups) {
  const sheet = openSheet(ctx, { title: t("waste"), subtitle: t("waste_sub"), cls: "qsheet waste" });
  if (!pickups.length) {
    sheet.body.append(h("div", { class: "hp-qempty" }, t("waste_none")));
    return;
  }
  const byDay = new Map();
  for (const p of pickups) (byDay.get(p.key) || byDay.set(p.key, []).get(p.key)).push(p);
  const list = h("div", { class: "hp-qlist hp-waste-list" });
  const links = () => ctx.settings?.s?.wasteLinks || null;
  // A tap shows at once; the entity's own state follows a moment later.
  const pending = new Map();
  const isOut = (p) => (pending.has(pickupId(p)) ? pending.get(pickupId(p)) : pickupOut(ctx.hass, links(), ctx.settings?.s?.wasteCleared, p));
  let soonRows = 0;
  for (const [, items] of byDay) {
    const soon = Math.round((startOfDay(items[0].day) - startOfDay(new Date())) / 86400e3) <= 1;
    if (soon) soonRows++;
    // Today's and tomorrow's bins are buttons: a tap marks the bin as taken out, the chip lets it go.
    const bins = items.map((p) => {
      if (!soon || !ctx.settings?.update) return h("span", { class: "bin", style: `--bin:${p.color}` }, icon("mdi:delete-variant"));
      const link = wasteLink(links(), p);
      const call = link ? linkCall(link, true) : null;
      // A bin that a sensor reports can't be ticked here: it shows what the sensor says.
      const b = h("button", { class: "bin tap", style: `--bin:${p.color}`, "aria-label": `${p.what}: ${t("waste_out")}` });
      if (link && !call) b.disabled = true;
      const paint = () => {
        const done = isOut(p);
        b.classList.toggle("done", done);
        b.setAttribute("aria-pressed", String(done));
        b.title = link && !call ? t("waste_link_sensor") : done ? t("waste_out_undo") : t("waste_out");
        b.replaceChildren(icon(done ? "mdi:check-bold" : "mdi:delete-variant"));
      };
      paint();
      b.addEventListener("click", () => {
        const done = !isOut(p);
        if (link) {
          pending.set(pickupId(p), done);
          ctx.hass.callService(...linkCall(link, done)).catch(() => { pending.delete(pickupId(p)); paint(); });
          setTimeout(() => { pending.delete(pickupId(p)); paint(); }, 4000);
        } else ctx.settings.update((x) => { x.wasteCleared = toggleCleared(x.wasteCleared, p); });
        paint();
        ctx.rerender?.();
      });
      return b;
    });
    list.append(h("div", { class: `hp-qrow hp-waste-row ${soon ? "soon" : ""}` },
      h("div", { class: "hp-waste-bins" }, ...bins),
      h("div", { class: "hp-qrow-text" }, h("b", {}, items.map((p) => p.what).join(" · ")), h("small", {}, whenText(ctx.hass, items[0].day)))));
  }
  sheet.body.append(list);
  if (soonRows && ctx.settings?.update) sheet.body.append(h("div", { class: "hp-qhint hp-waste-hint" }, icon("mdi:gesture-tap"), t("waste_out_hint")));
}
