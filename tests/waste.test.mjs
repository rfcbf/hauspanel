// Waste collection: which calendars count, what kind of bin, and which pickups show.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { wasteSources, wasteKind, loadPickups, whenText, sensorWhat } = await import(LIB + "waste.js");

const NOW = new Date(2026, 10, 9, 10, 0); // Monday 9 Nov 2026, 10:00
const day = (d) => `2026-11-${String(d).padStart(2, "0")}`;

test("waste calendars and day-count sensors are found, other calendars not", () => {
  const hass = fakeHass({
    entities: { "calendar.home_wcs": { platform: "waste_collection_schedule" } },
    states: {
      "calendar.home_wcs": "off",
      "calendar.abfallkalender": "off",
      "calendar.family": "off",
      "sensor.muell_gelb": { state: "1", attributes: { daysTo: 1 } },
      "sensor.outside_temp": { state: "4", attributes: {} },
    },
  });
  const w = wasteSources(hass);
  assert.deepEqual(w.calendars.sort(), ["calendar.abfallkalender", "calendar.home_wcs"]);
  assert.deepEqual(w.sensors, ["sensor.muell_gelb"]);
});

test("the kind of bin from its name, in several languages", () => {
  assert.equal(wasteKind("Gelbe Tonne").kind, "yellow");
  assert.equal(wasteKind("Wertstoffe").kind, "yellow");
  assert.equal(wasteKind("Papiertonne").kind, "paper");
  assert.equal(wasteKind("Biomüll").kind, "bio");
  assert.equal(wasteKind("Restmüll").kind, "rest");
  assert.equal(wasteKind("General waste").kind, "rest");
  assert.equal(wasteKind("Glass").kind, "glass");
  assert.equal(wasteKind("Sperrmüll").kind, "bulky");
  assert.equal(wasteKind("GFT").kind, "bio");
  assert.equal(wasteKind("Something else").kind, "other");
});

test("pickups from calendars and sensors, sorted, without doubles and only the next two weeks", async () => {
  const hass = fakeHass({ states: {
    "calendar.abfall": "off",
    "sensor.waste_paper": { state: "3", attributes: { daysTo: 3, types: ["Papier"] } },
  } });
  const events = [
    { summary: "Gelbe Tonne", start: { date: day(10) } },
    { summary: "Gelbe Tonne", start: { date: day(10) } }, // twice in the calendar
    { summary: "Restmüll", start: { dateTime: `${day(9)}T06:00:00` } },
    { summary: "Biomüll", start: { date: day(30) } }, // too far
    { summary: "Glas", start: { date: day(2) } }, // in the past
  ];
  const list = await loadPickups(hass, async () => events, { now: NOW });
  assert.deepEqual(list.map((p) => [p.key, p.what, p.kind]), [
    [day(9), "Restmüll", "rest"],
    [day(10), "Gelbe Tonne", "yellow"],
    [day(12), "Papier", "paper"],
  ]);
});

test("a calendar that fails doesn't stop the others", async () => {
  const hass = fakeHass({ states: { "calendar.abfall_a": "off", "calendar.abfall_b": "off" } });
  const list = await loadPickups(hass, async (cal) => {
    if (cal === "calendar.abfall_a") throw new Error("offline");
    return [{ summary: "Papier", start: { date: day(11) } }];
  }, { now: NOW });
  assert.deepEqual(list.map((p) => p.what), ["Papier"]);
});

test("today and tomorrow are named, later days get a weekday", () => {
  const hass = fakeHass();
  assert.equal(whenText(hass, new Date(2026, 10, 9), NOW), "Today");
  assert.equal(whenText(hass, new Date(2026, 10, 10), NOW), "Tomorrow");
  assert.match(whenText(hass, new Date(2026, 10, 12), NOW), /Thursday/);
});

test("the same pickup from two calendars shows once", async () => {
  const hass = fakeHass({ states: { "calendar.abfall_a": "off", "calendar.abfall_b": "off" } });
  const list = await loadPickups(hass, async (cal) => cal === "calendar.abfall_a"
    ? [{ summary: "Biotonne", start: { date: day(16) } }, { summary: "Restmüll", start: { date: day(16) } }]
    : [{ summary: "Biotonne in Sometown", start: { date: day(16) } }, { summary: "Restmüll in Sometown", start: { date: day(16) } }], { now: NOW });
  assert.deepEqual(list.map((p) => p.what), ["Biotonne", "Restmüll"]);
});

// Waste Collection Schedule (#64): one device "Waste Collection Schedule", a sensor per kind of bin
// (no `types` unless the details format is "generic") and a calendar whose events are the kinds.
const wcs = (extraStates = {}, extraEntities = {}) => fakeHass({
  devices: { wcsdev: { id: "wcsdev", name: "Waste Collection Schedule" } },
  entities: {
    "calendar.wcs": { platform: "waste_collection_schedule", device_id: "wcsdev" },
    "sensor.wcs_bio": { platform: "waste_collection_schedule", device_id: "wcsdev" },
    "sensor.wcs_gelb": { platform: "waste_collection_schedule", device_id: "wcsdev" },
    ...extraEntities,
  },
  states: {
    "calendar.wcs": { state: "off", attributes: { friendly_name: "Waste Collection Schedule" } },
    "sensor.wcs_bio": { state: "Biomüll in 2 days", attributes: { friendly_name: "Waste Collection Schedule Biomüll", daysTo: 2 } },
    "sensor.wcs_gelb": { state: "Gelber Sack in 2 days", attributes: { friendly_name: "Waste Collection Schedule Gelber Sack", daysTo: 2 } },
    ...extraStates,
  },
});
const wcsEvents = async () => [{ summary: "Biomüll", start: { date: day(11) } }, { summary: "Gelber Sack", start: { date: day(11) } }];

test("a pickup from the sensor and the calendar of Waste Collection Schedule shows once, without the device name", async () => {
  const list = await loadPickups(wcs(), wcsEvents, { now: NOW });
  assert.deepEqual(list.map((p) => [p.key, p.what]), [[day(11), "Biomüll"], [day(11), "Gelber Sack"]]);
  // Only the sensors: the name without the device name in front, not "Collection Schedule Biomüll".
  const onlySensors = await loadPickups(wcs(), wcsEvents, { now: NOW, hide: { entities: ["calendar.wcs"] } });
  assert.deepEqual(onlySensors.map((p) => p.what), ["Biomüll", "Gelber Sack"]);
});

test("the sensor's name loses filler words in front, a name with waste in the word stays whole", () => {
  const hass = fakeHass({ states: {
    "sensor.a": { state: "1", attributes: { friendly_name: "Collection Schedule Papier", daysTo: 1 } },
    "sensor.b": { state: "1", attributes: { friendly_name: "Müll Gelbe Tonne", daysTo: 1 } },
    "sensor.c": { state: "1", attributes: { friendly_name: "Restmüll", daysTo: 1 } },
    "sensor.d": { state: "1", attributes: { friendly_name: "Waste Collection Schedule", daysTo: 1 } },
  } });
  assert.equal(sensorWhat(hass, "sensor.a"), "Papier");
  assert.equal(sensorWhat(hass, "sensor.b"), "Gelbe Tonne");
  assert.equal(sensorWhat(hass, "sensor.c"), "Restmüll");
  assert.equal(sensorWhat(hass, "sensor.d"), "Waste Collection Schedule");
});

test("a waste calendar hidden in HausPanel (entity, integration, pattern) or in Home Assistant is not read", async () => {
  const read = [];
  const fetch = async (cal) => { read.push(cal); return []; };
  const cases = [
    { hide: { entities: ["calendar.wcs"] } },
    { hide: { platforms: ["waste_collection_schedule"] } },
    { hide: { patterns: ["Waste Collection*"] } },
  ];
  for (const { hide } of cases) {
    read.length = 0;
    assert.deepEqual(wasteSources(wcs(), hide).calendars, [], JSON.stringify(hide));
    await loadPickups(wcs(), fetch, { now: NOW, hide });
    assert.deepEqual(read, [], JSON.stringify(hide));
  }
  const hiddenInHa = wcs({}, { "calendar.wcs": { platform: "waste_collection_schedule", device_id: "wcsdev", hidden: true } });
  assert.deepEqual(wasteSources(hiddenInHa).calendars, []);
  // The whole integration hidden: nothing is left, so the chip goes away.
  const w = wasteSources(wcs(), { platforms: ["waste_collection_schedule"] });
  assert.equal(w.calendars.length + w.sensors.length, 0);
});

test("a waste sensor hidden in HausPanel or in Home Assistant doesn't count", async () => {
  const hide = { entities: ["sensor.wcs_gelb", "calendar.wcs"] };
  assert.deepEqual(wasteSources(wcs(), hide).sensors, ["sensor.wcs_bio"]);
  const list = await loadPickups(wcs(), wcsEvents, { now: NOW, hide });
  assert.deepEqual(list.map((p) => p.what), ["Biomüll"]);
  const hiddenInHa = wcs({}, { "sensor.wcs_bio": { platform: "waste_collection_schedule", device_id: "wcsdev", hidden: true } });
  assert.deepEqual(wasteSources(hiddenInHa).sensors, ["sensor.wcs_gelb"]);
});

test("two different kinds of bin on the same day stay two, also when one name is part of another word", async () => {
  const hass = fakeHass({ states: { "calendar.abfall": "off" } });
  const list = await loadPickups(hass, async () => [
    { summary: "Papier", start: { date: day(12) } },
    { summary: "Altpapier", start: { date: day(12) } },
    { summary: "Restmüll", start: { date: day(12) } },
  ], { now: NOW });
  assert.deepEqual(list.map((p) => p.what), ["Altpapier", "Papier", "Restmüll"]);
});

test("a generic sensor with several kinds shows only the kinds of its next pickup", async () => {
  const hass = fakeHass({ states: {
    "sensor.waste_all": { state: "1", attributes: { daysTo: 1, types: ["Bio", "Papier", "Rest"],
      upcoming: [{ date: day(10), type: "Papier" }, { date: day(17), type: "Bio" }] } },
  } });
  const list = await loadPickups(hass, async () => [], { now: NOW });
  assert.deepEqual(list.map((p) => [p.key, p.what]), [[day(10), "Papier"]]);
});


// --- A150 (#99): today's pickup is done after a set time ----------------------------------------
test("A150: after the set time the chip moves on to tomorrow's pickup (#99)", async () => {
  const { chipPickups } = await import(LIB + "waste.js");
  const day = (d) => new Date(2026, 11, d);
  // A waste calendar entry is all-day, so the date alone never says the lorry has been.
  const list = [{ day: day(2), key: "bio", what: "Bio" }, { day: day(3), key: "paper", what: "Paper" }, { day: day(9), key: "bio", what: "Bio" }];
  const morning = new Date(2026, 11, 2, 9, 0);
  const evening = new Date(2026, 11, 2, 19, 0);

  // Off: today and tomorrow, exactly as before.
  assert.deepEqual(chipPickups(list, null, morning).map((p) => p.what), ["Bio", "Paper"]);
  assert.deepEqual(chipPickups(list, null, evening).map((p) => p.what), ["Bio", "Paper"]);
  assert.deepEqual(chipPickups(list, undefined, evening).map((p) => p.what), ["Bio", "Paper"]);

  // With a time: before it nothing changes, from it today's is gone and tomorrow's stays.
  assert.deepEqual(chipPickups(list, "18:00", morning).map((p) => p.what), ["Bio", "Paper"]);
  assert.deepEqual(chipPickups(list, "18:00", evening).map((p) => p.what), ["Paper"]);
  // Exactly on the minute counts as done, a minute later does not.
  assert.deepEqual(chipPickups(list, "19:00", evening).map((p) => p.what), ["Paper"]);
  assert.deepEqual(chipPickups(list, "19:01", evening).map((p) => p.what), ["Bio", "Paper"]);
  // A leading zero is the same time.
  assert.deepEqual(chipPickups(list, "09:00", evening).map((p) => p.what), ["Paper"]);

  // Only today's pickup: the chip has nothing left to show.
  assert.deepEqual(chipPickups([list[0]], "18:00", evening), []);
  // Pickups further out were never on the chip in the first place.
  assert.ok(!chipPickups(list, null, morning).some((p) => p.day.getDate() === 9));
  // Nonsense in the setting is ignored rather than hiding a pickup.
  for (const bad of ["", "later", "25:00", "7", "12:3", 18, {}]) {
    assert.deepEqual(chipPickups(list, bad, evening).map((p) => p.what), ["Bio", "Paper"], String(bad));
  }
  assert.deepEqual(chipPickups(null, "18:00", evening), []);
});


// --- A151 (#101): the mark on the chip ----------------------------------------------------------
test("A151: the chip is marked red on the day and orange the day before (#101)", async () => {
  const { wasteMarkKind, WASTE_MARKS, chipPickups } = await import(LIB + "waste.js");
  const day = (d) => new Date(2026, 11, d);
  const now = new Date(2026, 11, 2, 9, 0);

  assert.equal(wasteMarkKind([{ day: day(2) }], now), "today");
  assert.equal(wasteMarkKind([{ day: day(3) }], now), "tomorrow");
  assert.equal(wasteMarkKind([{ day: day(4) }], now), "");
  // A pickup that is already past stays "today" rather than quietly dropping the mark.
  assert.equal(wasteMarkKind([{ day: day(1) }], now), "today");
  assert.equal(wasteMarkKind([], now), "");
  assert.equal(wasteMarkKind(null, now), "");

  // It reads the pickups the chip counts, so the done time from #99 moves the mark along with it.
  const list = [{ day: day(2), key: "bio" }, { day: day(3), key: "paper" }];
  const evening = new Date(2026, 11, 2, 19, 0);
  assert.equal(wasteMarkKind(chipPickups(list, null, evening), evening), "today");
  assert.equal(wasteMarkKind(chipPickups(list, "18:00", evening), evening), "tomorrow", "today is done, so the mark is tomorrow's");

  // Off is the default and is one of the three choices.
  assert.deepEqual(WASTE_MARKS, ["off", "edge", "blink"]);
});

// --- A160 (#108): the chip can stay on Home ------------------------------------------------------
test("A160: set to stay, the chip names the next pickup however far off (#108)", async () => {
  const { nextPickups, chipPickups, pickupDone } = await import(LIB + "waste.js");
  const day = (d) => new Date(2026, 11, d);
  const list = [{ day: day(2), key: "bio", what: "Bio" }, { day: day(3), key: "paper", what: "Paper" }, { day: day(9), key: "bio", what: "Bio" }];
  const morning = new Date(2026, 11, 2, 9, 0);
  const evening = new Date(2026, 11, 2, 19, 0);

  // Always: everything still to come, nearest first, so the chip has something to show any day.
  assert.deepEqual(nextPickups(list, null, morning).map((p) => p.what), ["Bio", "Paper", "Bio"]);
  // A pickup a week away counts here but not for the highlight: chipPickups stays the day before and of.
  assert.deepEqual(chipPickups([list[2]], null, morning), [], "nothing near");
  assert.deepEqual(nextPickups([list[2]], null, morning).map((p) => p.what), ["Bio"]);

  // The done time from #99 works the same way here: after it, today's is gone.
  assert.deepEqual(nextPickups(list, "18:00", evening).map((p) => p.what), ["Paper", "Bio"]);
  assert.deepEqual(nextPickups(list, "18:00", morning).map((p) => p.what), ["Bio", "Paper", "Bio"]);
  // Yesterday's pickup is past and never shows.
  assert.deepEqual(nextPickups([{ day: day(1), key: "bio", what: "Bio" }], null, morning), []);
  assert.deepEqual(nextPickups(null, null, morning), []);
  assert.deepEqual(nextPickups([], null, morning), []);

  // The done-time test on its own, which both now share.
  assert.equal(pickupDone("18:00", evening), true);
  assert.equal(pickupDone("18:00", morning), false);
  assert.equal(pickupDone("19:00", evening), true, "on the minute counts");
  assert.equal(pickupDone(null, evening), false);
  for (const bad of ["", "later", "25:00", "7", "12:3", 18, {}]) assert.equal(pickupDone(bad, evening), false, String(bad));
});

test("A243: a sensor's pickup goes when the calendar has the same bin that day; Next is filler; three or more make a compact chip", async () => {
  const { chipWhat } = await import(LIB + "waste.js");
  const hass = fakeHass({ states: {
    "calendar.abfall": "off",
    "sensor.naechste_gelbe_tonne": { state: "1", attributes: { friendly_name: "Nächste Gelbe Tonne", daysTo: 1 } },
    "sensor.naechste_restmuell_tonne": { state: "1", attributes: { friendly_name: "Nächste Restmüll Tonne", daysTo: 1 } },
    "sensor.muell_next_papier": { state: "1", attributes: { friendly_name: "Müll Next Papier", daysTo: 1 } },
    "sensor.muell_glas": { state: "1", attributes: { friendly_name: "Müll Glas", daysTo: 1 } },
  } });
  const events = [
    { summary: "Gelber Sack", start: { date: day(10) } },
    { summary: "Hausmüll", start: { date: day(10) } },
  ];
  const list = await loadPickups(hass, async () => events, { now: NOW });
  assert.deepEqual(list.map((p) => [p.key, p.what]), [
    [day(10), "Gelber Sack"], [day(10), "Glas"], [day(10), "Hausmüll"], [day(10), "Papier"],
  ], "the calendar's names win, a sensor without a counterpart stays");
  assert.equal(sensorWhat(hass, "sensor.naechste_gelbe_tonne"), "Gelbe Tonne");
  assert.equal(chipWhat(list.slice(0, 2)), "Gelber Sack, Glas");
  assert.equal(chipWhat(list), "4 pickups");
  assert.equal(chipWhat([]), "");
});

// --- Bins marked as taken out by hand (wasteCleared) ----------------------------------------------
test("a bin tapped as taken out leaves the chip; the other bin of that day and the next pickup stay", async () => {
  const { pickupId, openPickups, toggleCleared, keepCleared, chipPickups } = await import(LIB + "waste.js");
  const now = new Date(2026, 11, 16, 19, 0);
  const day = (n) => new Date(2026, 11, 16 + n);
  const key = (n) => { const d = day(n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const p = (n, what) => ({ day: day(n), key: key(n), what, kind: "x", color: "#000" });
  const list = [p(1, "Biotonne"), p(1, "Gelber Sack"), p(15, "Biotonne")];

  assert.equal(pickupId(list[0]), `${key(1)}|biotonne`);
  let cleared = toggleCleared([], list[0], now);
  assert.deepEqual(cleared, [`${key(1)}|biotonne`]);
  assert.deepEqual(openPickups(list, cleared).map((x) => x.what), ["Gelber Sack", "Biotonne"], "only tomorrow's Biotonne goes");
  assert.deepEqual(chipPickups(openPickups(list, cleared), null, now).map((x) => x.what), ["Gelber Sack"]);

  cleared = toggleCleared(cleared, list[1], now);
  assert.deepEqual(chipPickups(openPickups(list, cleared), null, now), [], "both out: the chip has nothing left for tomorrow");

  // A second tap takes it back.
  assert.deepEqual(toggleCleared(cleared, list[1], now), [`${key(1)}|biotonne`]);
  // Nothing marked: the list as it is.
  assert.equal(openPickups(list, undefined), list);
  // Old marks are dropped, so the setting never grows; nonsense goes too.
  assert.deepEqual(keepCleared([`${key(-1)}|biotonne`, `${key(0)}|papier`, `${key(1)}|biotonne`, 42, null], now), [`${key(0)}|papier`, `${key(1)}|biotonne`]);
});

test("the mark is the bin's name in any case, with the calendar's spaces", async () => {
  const { pickupId } = await import(LIB + "waste.js");
  assert.equal(pickupId({ key: "2026-12-17", what: " Gelber Sack " }), "2026-12-17|gelber sack");
});

test("wasteCleared belongs to the house, like the done time", async () => {
  const { HOUSE_KEYS } = await import(LIB + "store.js");
  assert.ok(HOUSE_KEYS.includes("wasteCleared"));
});

// --- Bins linked to entities (wasteLinks) ---------------------------------------------------------
const linkCase = async () => {
  const w = await import(LIB + "waste.js");
  const day = (n) => new Date(2026, 11, 16 + n);
  const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const p = (n, what) => ({ day: day(n), key: key(day(n)), what, ...w.wasteKind(what) });
  const st = (state, changed) => ({ state, attributes: {}, last_changed: changed.toISOString() });
  return { w, day, p, st };
};

test("a bin linked with 'on = still to go out' is out once its helper went off from the day before", async () => {
  const { w, day, p, st } = await linkCase();
  const gelb = p(1, "Gelbe Tonne");
  const links = { yellow: { entity: "input_boolean.mulltonne_gelbe_tonne", on: "due" } };
  const at = (state, changed) => fakeHass({ states: { "input_boolean.mulltonne_gelbe_tonne": st(state, changed) } });
  // The morning check switched it on: still to go out.
  assert.equal(w.linkedOut(at("on", new Date(2026, 11, 16, 6)), links, gelb), false);
  // Off since last week: that was the last pickup, not this one.
  assert.equal(w.linkedOut(at("off", new Date(2026, 11, 9, 19)), links, gelb), false);
  // Switched off this evening (Done in the notification, KNX): out.
  assert.equal(w.linkedOut(at("off", new Date(2026, 11, 16, 19, 30)), links, gelb), true);
  // The chip lets it go, the other bin of that day stays.
  const rest = p(1, "Restabfall (bis 240l)");
  const hass = at("off", new Date(2026, 11, 16, 19, 30));
  assert.deepEqual(w.openPickups([gelb, rest], [], hass, links).map((x) => x.what), ["Restabfall (bis 240l)"]);
});

test("a bin linked with 'on = out' (default) is out while its entity is on, from the day before", async () => {
  const { w, p, st } = await linkCase();
  const bio = p(1, "Bioabfall");
  const links = { bio: { entity: "binary_sensor.biotonne_draussen" } };
  const at = (state, changed) => fakeHass({ states: { "binary_sensor.biotonne_draussen": st(state, changed) } });
  assert.equal(w.linkedOut(at("on", new Date(2026, 11, 16, 18)), links, bio), true);
  assert.equal(w.linkedOut(at("off", new Date(2026, 11, 16, 18)), links, bio), false);
  assert.equal(w.linkedOut(at("on", new Date(2026, 11, 2, 18)), links, bio), false, "left on since two weeks ago");
  // Unavailable or missing: the entity says nothing, the tap in the popup counts.
  assert.equal(w.linkedOut(at("unavailable", new Date()), links, bio), null);
  assert.equal(w.pickupOut(fakeHass({}), links, [w.pickupId(bio)], bio), true);
});

test("linked bins follow their entity even when ticked by hand; unlinked bins keep the tick", async () => {
  const { w, p, st } = await linkCase();
  const papier = p(1, "Altpapier");
  const rest = p(1, "Restabfall");
  const links = { paper: { entity: "input_boolean.papier", on: "due" } };
  const hass = fakeHass({ states: { "input_boolean.papier": st("on", new Date(2026, 11, 16, 6)) } });
  const cleared = [w.pickupId(papier), w.pickupId(rest)];
  assert.deepEqual(w.openPickups([papier, rest], cleared, hass, links).map((x) => x.what), ["Altpapier"]);
});

test("the tap in the popup switches a linked helper the right way round; a sensor can't be switched", async () => {
  const { w } = await linkCase();
  assert.deepEqual(w.linkCall({ entity: "input_boolean.gelb", on: "due" }, true), ["input_boolean", "turn_off", { entity_id: "input_boolean.gelb" }]);
  assert.deepEqual(w.linkCall({ entity: "input_boolean.gelb", on: "due" }, false), ["input_boolean", "turn_on", { entity_id: "input_boolean.gelb" }]);
  assert.deepEqual(w.linkCall({ entity: "switch.tonne", on: "out" }, true), ["switch", "turn_on", { entity_id: "switch.tonne" }]);
  assert.equal(w.linkCall({ entity: "binary_sensor.tonne", on: "out" }, true), null);
  // Anything but a helper, switch or binary sensor is no link.
  assert.equal(w.wasteLink({ yellow: { entity: "light.x" } }, { kind: "yellow" }), null);
  assert.deepEqual(w.wasteLink({ yellow: { entity: "switch.x", on: "nonsense" } }, { kind: "yellow" }), { entity: "switch.x", on: "out" });
});

test("wasteLinks belongs to the house", async () => {
  const { HOUSE_KEYS } = await import(LIB + "store.js");
  assert.ok(HOUSE_KEYS.includes("wasteLinks"));
});
