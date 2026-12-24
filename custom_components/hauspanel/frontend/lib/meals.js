// The meal plan card (A206, #143): Home Assistant's Mealie integration makes one calendar per kind of meal
// (homeassistant/components/mealie/calendar.py, translation_key = the kind: breakfast, lunch, dinner, side,
// and since Mealie 3.7 also snack, drink, dessert; aiomealie's MealplanEntryType). Each meal is an all-day
// event titled with the recipe. The card shows the coming seven days, one line per day, today on top.
import { h, icon, formatDate } from "./util.js";
import { t } from "./i18n.js";
import { getWhenReady } from "./conn.js";

export const MEALS_KEY = "card:meals";
/** The kinds in the order of a day. */
export const MEAL_ORDER = ["breakfast", "lunch", "dinner", "side", "snack", "drink", "dessert"];

/** Mealie's calendars, in the order of a day: [{ id, kind }]. */
export function mealCalendars(hass) {
  const out = [];
  for (const e of Object.values(hass?.entities || {})) {
    if (e.platform !== "mealie" || !e.entity_id?.startsWith("calendar.") || e.disabled_by || !hass.states?.[e.entity_id]) continue;
    out.push({ id: e.entity_id, kind: e.translation_key || "" });
  }
  const rank = (k) => (MEAL_ORDER.includes(k) ? MEAL_ORDER.indexOf(k) : MEAL_ORDER.length);
  return out.sort((a, b) => rank(a.kind) - rank(b.kind) || a.id.localeCompare(b.id));
}

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** The local day an event starts on: an all-day "YYYY-MM-DD" as it is, a time in the screen's clock. */
const startDay = (s) => {
  const v = s?.date || s?.dateTime || s;
  if (typeof v !== "string") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : dayKey(d);
};

/**
 * The week from `from` on: [{ day: "YYYY-MM-DD", date, today, meals: [{ kind, title }] }] for `days` days, the meals of a
 * day in the order of MEAL_ORDER. events: [{ kind, summary, start }] from all Mealie calendars.
 */
export function mealWeek(events, from = new Date(), days = 7) {
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const rank = (k) => (MEAL_ORDER.includes(k) ? MEAL_ORDER.indexOf(k) : MEAL_ORDER.length);
  const out = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const day = dayKey(date);
    const meals = (events || []).filter((e) => startDay(e.start) === day && e.summary)
      .map((e) => ({ kind: e.kind || "", title: String(e.summary) }))
      .sort((a, b) => rank(a.kind) - rank(b.kind));
    out.push({ day, date, today: i === 0, meals });
  }
  return out;
}

/** The label of a kind of meal; an unknown kind has none. */
export const mealLabel = (kind) => (MEAL_ORDER.includes(kind) ? t(`meal_${kind}`) : "");

const REFRESH = 30 * 60 * 1000;

/** The events of the coming week from every Mealie calendar, shared by every meal card, fetched at most every half hour. */
function load(ctx, done) {
  const c = (ctx._meals ||= { events: null, at: 0, busy: false, wait: new Set() });
  c.wait.add(done);
  if (c.busy || (c.events && Date.now() - c.at < REFRESH)) { if (c.events) done(); return; }
  c.busy = true;
  const cals = mealCalendars(ctx.hass);
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7);
  Promise.all(cals.map((cal) => getWhenReady(() => ctx.hass, `calendars/${cal.id}?start=${encodeURIComponent(from.toISOString())}&end=${encodeURIComponent(to.toISOString())}`)
    .then((list) => (list || []).map((e) => ({ kind: cal.kind, summary: e.summary, start: e.start }))).catch(() => [])))
    .then((lists) => { c.events = lists.flat(); c.at = Date.now(); })
    .finally(() => { c.busy = false; for (const fn of [...c.wait]) fn(); });
}

/** The card itself. */
export function mealsCard(ctx, { container, minus } = {}) {
  const el = h("div", { class: "hp-card hp-sumcard hp-todocard hp-mealcard", dataset: { key: MEALS_KEY } });
  const list = h("div", { class: "hp-meal-list" });
  el.append(h("div", { class: "hp-label hp-todo-head" }, icon("mdi:silverware-fork-knife"), h("span", {}, t("meal_plan"))), list);
  if (minus) el.append(minus);
  let shown = false;
  const draw = () => {
    if (el.isConnected) shown = true;
    else if (shown) { ctx._meals?.wait.delete(draw); return; }
    const events = ctx._meals?.events;
    if (!events) { list.replaceChildren(h("div", { class: "hp-muted small" }, t("loading"))); return; }
    const week = mealWeek(events);
    if (!week.some((d) => d.meals.length)) { list.replaceChildren(h("div", { class: "hp-muted small" }, t("meal_none"))); return; }
    list.replaceChildren(...week.map((d) => h("div", { class: `hp-meal-day ${d.today ? "today" : ""} ${d.meals.length ? "" : "empty"}` },
      h("b", {}, d.today ? t("today") : formatDate(ctx.hass, d.date, { weekday: "short", day: "numeric" })),
      h("div", { class: "hp-meal-items" }, ...(d.meals.length ? d.meals.map((m) => h("span", {}, mealLabel(m.kind) ? h("small", {}, mealLabel(m.kind)) : null, m.title))
        : [h("span", { class: "hp-muted" }, "–")])))));
  };
  load(ctx, draw);
  draw();
  el.update = () => { const c = ctx._meals; if (!c || (!c.busy && Date.now() - c.at >= REFRESH)) load(ctx, draw); };
  return el;
}
