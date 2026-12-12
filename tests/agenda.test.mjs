// The first day of the week (A247, #174): Home Assistant's setting first_weekday is a weekday or "language".
// Started by the local model (Qwen4), finished by Claude: the browser's weekInfo is passed in, so every case is testable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { firstWeekday } = await import(LIB + "util.js");
const { periodStart } = await import(LIB + "water.js");
const H = (locale) => ({ locale });
// weekInfo().firstDay counts 1 = Monday … 7 = Sunday, like the browsers.
const browser = (map) => (tag) => map[tag] ?? null;

test("A247: language with weekInfo: en-US starts on Sunday, de on Monday; a named day always wins", () => {
  const wi = browser({ "en-US": 7, de: 1, "ar-EG": 6 });
  assert.equal(firstWeekday(H({ language: "en-US", first_weekday: "language" }), wi), 0);
  assert.equal(firstWeekday(H({ language: "de", first_weekday: "language" }), wi), 1);
  assert.equal(firstWeekday(H({ language: "ar-EG", first_weekday: "language" }), wi), 6, "Saturday");
  assert.equal(firstWeekday(H({ language: "en-US", first_weekday: "monday" }), wi), 1);
  assert.equal(firstWeekday(H({ language: "de", first_weekday: "sunday" }), wi), 0);
  assert.equal(firstWeekday(H({ language: "de", first_weekday: "saturday" }), wi), 6);
  ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
    .forEach((d, i) => assert.equal(firstWeekday(H({ language: "de", first_weekday: d }), wi), i, d));
});

test("A247: without weekInfo (Safari 15) a short list: Sunday for en-US, en-CA, ja, he; Monday for the rest and for nothing", () => {
  const none = () => null;
  for (const l of ["en-US", "en-CA", "ja", "he", "pt-BR"]) assert.equal(firstWeekday(H({ language: l, first_weekday: "language" }), none), 0, l);
  for (const l of ["de", "en-GB", "en", "sv", "pt"]) assert.equal(firstWeekday(H({ language: l, first_weekday: "language" }), none), 1, l);
  assert.equal(firstWeekday(H({ language: "de" }), none), 1, "no setting: the language");
  assert.equal(firstWeekday({}, none), 1);
  assert.equal(firstWeekday(undefined, none), 1);
});

test("A247: a week on the water and energy pages starts on that day", () => {
  const thu = new Date(2026, 11, 10, 15); // Thursday 10 Dec 2026
  assert.equal(periodStart("week", thu, 1).getDate(), 7, "Monday 7 Dec");
  assert.equal(periodStart("week", thu, 0).getDate(), 6, "Sunday 6 Dec");
  assert.equal(periodStart("week", thu, 6).getDate(), 5, "Saturday 5 Dec");
  assert.equal(periodStart("week", thu).getDate(), 7, "as before without a day");
});
