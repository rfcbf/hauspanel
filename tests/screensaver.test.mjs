// Screensaver: when it comes up, when it is night, and which of today's events it shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { saverDue, isNight, saverEvents, saverLayout } = await import(LIB + "screensaver.js");

test("comes up after the chosen minutes without a touch, only on wall layouts", () => {
  const base = { minutes: 5, idleSec: 300, layout: "grid" };
  assert.equal(saverDue(base), true);
  assert.equal(saverDue({ ...base, idleSec: 299 }), false, "not before the time");
  assert.equal(saverDue({ ...base, minutes: 0, idleSec: 99999 }), false, "off");
  for (const layout of ["grid", "sidebar", "list"]) assert.equal(saverLayout(layout), true, layout);
  assert.equal(saverDue({ ...base, layout: "phone" }), false, "phones have their own");
  assert.equal(saverDue({ ...base, layout: "security" }), false, "the security screen has its own");
});

test("stays away while a popup is open, in edit mode and in a hidden tab", () => {
  const base = { minutes: 2, idleSec: 600, layout: "grid" };
  assert.equal(saverDue({ ...base, sheets: 1 }), false, "a camera or the doorbell is open");
  assert.equal(saverDue({ ...base, editing: true }), false);
  assert.equal(saverDue({ ...base, hidden: true }), false);
});

test("night follows the sun, without sun.sun from 22 to 6", () => {
  const noon = new Date(2026, 10, 14, 12, 0);
  const late = new Date(2026, 10, 14, 23, 0);
  const early = new Date(2026, 10, 14, 5, 59);
  const morning = new Date(2026, 10, 14, 6, 0);
  assert.equal(isNight(fakeHass({ states: { "sun.sun": "below_horizon" } }), noon), true);
  assert.equal(isNight(fakeHass({ states: { "sun.sun": "above_horizon" } }), late), false);
  const none = fakeHass();
  assert.equal(isNight(none, noon), false);
  assert.equal(isNight(none, late), true);
  assert.equal(isNight(none, early), true);
  assert.equal(isNight(none, morning), false);
  assert.equal(isNight(fakeHass({ states: { "sun.sun": "unavailable" } }), late), true, "unknown sun: by the clock");
});

test("today's events: what is over drops out, all-day first, at most three", () => {
  const now = new Date(2026, 10, 14, 12, 0);
  const at = (h, m = 0) => new Date(2026, 10, 14, h, m);
  const ev = (summary, start, end, allDay = false) => ({ summary, start, end, allDay });
  const list = saverEvents([
    ev("Dentist", at(9), at(10)),
    ev("Football", at(17), at(19)),
    ev("Lunch", at(12, 30), at(13, 30)),
    ev("Birthday Anna", at(0), new Date(2026, 10, 15), true),
    ev("Running now", at(11), at(13)),
    ev("Late film", at(21), at(23)),
  ], now);
  assert.deepEqual(list.map((e) => e.summary), ["Birthday Anna", "Running now", "Lunch"]);
  assert.deepEqual(saverEvents(undefined, now), []);
});

// Photos in the screensaver (A83, #54): which items of a media folder count, their order, the next one, and night.
const { isPhoto, photoList, photoOrder, nextPhoto, photoEvery } = await import(LIB + "photos.js");
const { saverPhotosOn } = await import(LIB + "screensaver.js");

const item = (title, type, extra = {}) => ({ title, media_class: type.startsWith("image/") ? "image" : "video", media_content_type: type,
  media_content_id: `media-source://media_source/local/frame/${title}`, can_play: true, can_expand: false, ...extra });

test("photos: only images, no folders, videos or HEIC/HEIF (except from Immich, which renders them)", () => {
  const kids = [
    item("IMG_20261101.jpg", "image/jpeg"),
    item("portrait.png", "image/png"),
    item("IMG_0042.HEIC", "image/heic"),
    item("live.heif", "image/heif"),
    item("named-wrong.heic", "image/jpeg"),
    item("clip.mp4", "video/mp4"),
    { title: "Holiday", media_class: "directory", media_content_type: "", media_content_id: "media-source://media_source/local/frame/Holiday", can_expand: true },
    // Immich puts the type into the id; the title can be anything.
    { title: "Beach", media_class: "image", media_content_type: "image/heic", media_content_id: "media-source://immich/u|albums|a|b|IMG.HEIC|image/heic", can_expand: false },
    { title: "Lake", media_class: "image", media_content_type: "image/jpeg", media_content_id: "media-source://immich/u|albums|a|c|IMG.JPG|image/jpeg", can_expand: false },
  ];
  assert.deepEqual(photoList(kids).map((p) => p.title), ["IMG_20261101.jpg", "portrait.png", "Beach", "Lake"]);
  assert.equal(isPhoto(null), false);
  assert.deepEqual(photoList(undefined), []);
  // An Immich folder or video stays out, and a HEIC from another source too.
  assert.equal(isPhoto({ title: "Trip", media_class: "directory", media_content_type: "", media_content_id: "media-source://immich/u|albums|a", can_expand: true }), false);
  assert.equal(isPhoto({ title: "Clip", media_class: "video", media_content_type: "video/quicktime", media_content_id: "media-source://immich/u|albums|a|d|MOV.MOV|video/quicktime", can_expand: false }), false);
  assert.equal(isPhoto(item("IMG_1234.HEIC", "image/heic", { media_content_id: "media-source://media_source/local/IMG_1234.HEIC|image/heic" })), false);
});

test("photos: newest first by name, random shows each once", () => {
  const list = ["IMG_20260102.jpg", "IMG_20261130.jpg", "IMG_20250720.jpg", "PXL_9.jpg", "PXL_10.jpg"].map((title) => ({ id: title, title }));
  assert.deepEqual(photoOrder(list, "newest").map((p) => p.title), ["PXL_10.jpg", "PXL_9.jpg", "IMG_20261130.jpg", "IMG_20260102.jpg", "IMG_20250720.jpg"]);
  let n = 0;
  const rand = () => [0.9, 0.1, 0.5, 0.3][n++ % 4];
  const mixed = photoOrder(list, "random", rand);
  assert.equal(mixed.length, list.length);
  assert.deepEqual([...mixed].map((p) => p.id).sort(), list.map((p) => p.id).sort(), "every photo exactly once");
  assert.notDeepEqual(mixed.map((p) => p.id), list.map((p) => p.id));
  assert.equal(list[0].title, "IMG_20260102.jpg", "the list itself stays as it was");
});

test("photos: the next one starts over at the end; seconds per photo", () => {
  assert.equal(nextPhoto(3, -1), 0);
  assert.equal(nextPhoto(3, null), 0);
  assert.equal(nextPhoto(3, 0), 1);
  assert.equal(nextPhoto(3, 2), 0);
  assert.equal(nextPhoto(0, 0), null);
  assert.equal(photoEvery({ saverPhotoEvery: 30 }), 30);
  assert.equal(photoEvery({ saverPhotoEvery: 300 }), 300);
  assert.equal(photoEvery({ saverPhotoEvery: 7 }), 60);
  assert.equal(photoEvery({}), 60);
});

test("photos: shown only with a folder, and not at night while the screensaver is dimmed", () => {
  const dev = { saver: 5, saverPhotos: "media-source://media_source/local/frame" };
  assert.equal(saverPhotosOn(dev, false), true);
  assert.equal(saverPhotosOn(dev, true), false, "dimmed at night: just the dark clock");
  assert.equal(saverPhotosOn({ ...dev, saverDim: false }, true), true, "not dimmed: photos at night too");
  assert.equal(saverPhotosOn({ saver: 5 }, false), false);
});

test("photo pairs: two portrait photos on a landscape screen, two landscape ones on a portrait screen (#54)", async () => {
  const { pairPartner, photoPairsOn, PAIR_LOOKAHEAD } = await import(LIB + "photos.js");
  const P = 0.75;
  const L = 1.5;
  // Landscape screen: a portrait photo takes the next portrait one.
  assert.equal(pairPartner([P, P], true), 1);
  // Mixed: the landscape one in between is passed over.
  assert.equal(pairPartner([P, L, L, P], true), 3);
  // A landscape photo fills a landscape screen alone.
  assert.equal(pairPartner([L, P, P], true), -1);
  // No partner among the next few: alone.
  assert.equal(pairPartner([P, L, L], true), -1);
  assert.equal(pairPartner([P, ...Array(PAIR_LOOKAHEAD).fill(L), P], true), -1);
  // Portrait screen: landscape photos pair, one above the other.
  assert.equal(pairPartner([L, P, L], false), 2);
  assert.equal(pairPartner([P, P], false), -1);
  // A square-ish photo or one that did not load (0) never counts as across.
  assert.equal(pairPartner([1, P], true), -1);
  assert.equal(pairPartner([P, 0, P], true), 2);
  // Switched off.
  assert.equal(pairPartner([P, P], true, false), -1);
  assert.equal(photoPairsOn({}), true);
  assert.equal(photoPairsOn({ saverPhotoPairs: false }), false);
});


// --- A146 + A147 (#54): the frame must not hang, and a partner may sit further away --------------

test("A147: a partner is found among the known shapes of the whole round, not only the next few", async () => {
  const { partnerFrom, PAIR_LOOKAHEAD } = await import(LIB + "photos.js");
  const P = 0.75, L = 1.5;
  // Landscape screen: a portrait photo looks for another portrait one.
  assert.equal(partnerFrom([P, L, L, L, L, L, L, L, L, L, P], 0, true), 10, "far beyond the lookahead");
  assert.equal(partnerFrom([P, L, P, L], 0, true), 2, "the nearest one wins");
  // Only what comes after it: already shown photos are not shown again.
  assert.equal(partnerFrom([P, P, L], 1, true), -1);
  // Unknown shapes are skipped, not guessed.
  assert.equal(partnerFrom([P, null, P], 0, true), 2);
  assert.equal(partnerFrom([P, null, null], 0, true), -1);
  // Portrait screen: the other way round.
  assert.equal(partnerFrom([L, P, L], 0, false), 2);
  assert.equal(partnerFrom([L, L], 0, false), 1);
  // Nothing to go on.
  assert.equal(partnerFrom([], 0, true), -1);
  assert.equal(partnerFrom(undefined, 0, true), -1);
  // And the look-ahead itself reaches further than it did.
  assert.ok(PAIR_LOOKAHEAD >= 8, "looks further ahead than the old four");
});

test("A146: the frame gives up an attempt that hangs well past the interval", async () => {
  const { photoStalled, PHOTO_PREPARE_TIMEOUT_MS } = await import(LIB + "photos.js");
  // A minute between photos: still waiting at 90 s means something is stuck.
  assert.equal(photoStalled(60, 60), false);
  assert.equal(photoStalled(89, 60), false);
  assert.equal(photoStalled(90, 60), true);
  // A 30 s change: half of it on top, so 45 s.
  assert.equal(photoStalled(44, 30), false);
  assert.equal(photoStalled(45, 30), true);
  // The floor of 10 s only bites below a 20 s interval, which the settings do not offer.
  assert.equal(photoStalled(19, 10), false);
  assert.equal(photoStalled(20, 10), true);
  // Five minutes between photos: proportionally longer.
  assert.equal(photoStalled(449, 300), false);
  assert.equal(photoStalled(450, 300), true);
  // One attempt is dropped long before the watchdog would notice.
  assert.ok(PHOTO_PREPARE_TIMEOUT_MS > 0 && PHOTO_PREPARE_TIMEOUT_MS <= 15000);
});

test("A211: darker at night by the sun, two times or a switch, and plain black on request", async () => {
  const { saverNight, saverNightLook } = await import(LIB + "screensaver.js");
  const { nightNow } = await import(LIB + "nightview.js");
  const evening = new Date(2026, 11, 7, 17, 30);
  const late = new Date(2026, 11, 7, 23, 0);
  const sunUp = { states: { "sun.sun": { state: "above_horizon" } } };
  const sunDown = { states: { "sun.sun": { state: "below_horizon" } } };
  assert.equal(saverNight({}, sunDown, evening), true, "by the sun, as before");
  assert.equal(saverNight({}, sunUp, evening), false);
  const time = { saverDimWhen: "time", saverDimFrom: "22:00", saverDimTo: "06:00" };
  assert.equal(saverNight(time, sunDown, evening), false, "17:30 in winter: photos keep running");
  assert.equal(saverNight(time, sunUp, late), true);
  const sw = { saverDimWhen: "entity", saverDimEntity: "input_boolean.night" };
  assert.equal(saverNight(sw, { states: { "input_boolean.night": { state: "on" } } }, evening), true);
  assert.equal(saverNight(sw, { states: { "input_boolean.night": { state: "off" } } }, late), false);
  assert.equal(saverNight(sw, { states: { "input_boolean.night": { state: "unavailable" } } }, late), false);
  assert.equal(saverNightLook({}, true), "clock");
  assert.equal(saverNightLook({ saverDimLook: "black" }, true), "black");
  assert.equal(saverNightLook({ saverDimLook: "black" }, false), "");
  assert.equal(saverNightLook({ saverDim: false, saverDimLook: "black" }, true), "", "not darker at night: nothing");
  // The night view keeps its own choice.
  assert.equal(nightNow({ nightWhen: "time", nightFrom: "17:00", nightTo: "18:00" }, sunUp, evening), true);
  assert.equal(nightNow(time, sunUp, late), false, "the screensaver's keys don't steer the night view");
});
