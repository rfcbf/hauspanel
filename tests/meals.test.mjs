// The meal plan card from Mealie (A206, #143).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { mealCalendars, mealWeek, MEAL_ORDER } = await import(LIB + "meals.js");

test("A206: Mealie's calendars by registry, in the order of a day; another calendar stays out", () => {
  const hass = fakeHass({
    states: { "calendar.mealie_dinner": "off", "calendar.mealie_breakfast": "off", "calendar.mealie_lunch": "off", "calendar.family": "off" },
    entities: {
      "calendar.mealie_dinner": { platform: "mealie", translation_key: "dinner" },
      "calendar.mealie_breakfast": { platform: "mealie", translation_key: "breakfast" },
      "calendar.mealie_lunch": { platform: "mealie", translation_key: "lunch", disabled_by: "user" },
      "calendar.family": { platform: "google" },
    },
  });
  assert.deepEqual(mealCalendars(hass), [{ id: "calendar.mealie_breakfast", kind: "breakfast" }, { id: "calendar.mealie_dinner", kind: "dinner" }]);
  assert.deepEqual(mealCalendars(fakeHass()), []);
  assert.deepEqual(MEAL_ORDER.slice(0, 3), ["breakfast", "lunch", "dinner"]);
});

test("A206: the week day by day, today first, meals in the order of a day, other days and weeks left out", () => {
  const from = new Date(2026, 11, 7, 18, 30); // Monday 7 Dec 2026, evening
  const events = [
    { kind: "dinner", summary: "Lasagne", start: "2026-12-07" },
    { kind: "breakfast", summary: "Porridge", start: { date: "2026-12-07" } },
    { kind: "dinner", summary: "Curry", start: "2026-12-09" },
    { kind: "side", summary: "Salad", start: "2026-12-09" },
    { kind: "dinner", summary: "Too late", start: "2026-12-14" },
    { kind: "dinner", summary: "Yesterday", start: "2026-12-06" },
  ];
  const week = mealWeek(events, from);
  assert.equal(week.length, 7);
  assert.equal(week[0].day, "2026-12-07");
  assert.equal(week[0].today, true);
  assert.deepEqual(week[0].meals, [{ kind: "breakfast", title: "Porridge" }, { kind: "dinner", title: "Lasagne" }]);
  assert.deepEqual(week[1].meals, []);
  assert.deepEqual(week[2].meals.map((m) => m.title), ["Curry", "Salad"]);
  assert.equal(week[6].day, "2026-12-13");
  assert.ok(!week.flatMap((d) => d.meals).some((m) => m.title === "Too late" || m.title === "Yesterday"));
  assert.deepEqual(mealWeek([], from).every((d) => !d.meals.length), true);
});
