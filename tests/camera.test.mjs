// The shape a camera picture reports. It decides how big cameras are fitted
// in the night view and on the Security tablet, so a 4:3 camera is not cut off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LIB } from "./fake.mjs";

const { mediaAspect, mediaHasAudio, stallWait, STALL_MS } = await import(LIB + "camera.js");

test("a video reports its own shape, a picture its natural size", () => {
  assert.equal(mediaAspect({ videoWidth: 1920, videoHeight: 1080 }), 1.7778);
  assert.equal(mediaAspect({ naturalWidth: 1024, naturalHeight: 768 }), 1.3333, "4:3");
  assert.equal(mediaAspect({ naturalWidth: 720, naturalHeight: 1280 }), 0.5625, "upright");
  assert.equal(mediaAspect({ naturalWidth: 900, naturalHeight: 900 }), 1, "square");
  assert.equal(mediaAspect({ naturalWidth: 1920, naturalHeight: 816 }), 2.3529, "wide");
});

test("nothing measurable yet gives null, so the default shape stays", () => {
  assert.equal(mediaAspect(null), null);
  assert.equal(mediaAspect(undefined), null);
  assert.equal(mediaAspect({}), null);
  assert.equal(mediaAspect({ videoWidth: 0, videoHeight: 0 }), null);
  assert.equal(mediaAspect({ naturalWidth: 1280, naturalHeight: 0 }), null, "half measured is not measured");
});

test("the running video wins over the still picture on the same element", () => {
  assert.equal(mediaAspect({ videoWidth: 1920, videoHeight: 1080, naturalWidth: 640, naturalHeight: 640 }), 1.7778);
});

// Whether a camera carries sound at all: the baby monitor's speaker button hangs on it.
const stream = (n) => ({ tagName: "VIDEO", srcObject: { getAudioTracks: () => new Array(n).fill({}) } });

test("a WebRTC stream says straight out whether it carries sound", () => {
  assert.equal(mediaHasAudio(stream(1)), true);
  assert.equal(mediaHasAudio(stream(0)), false);
});

test("Safari lists the tracks, but only once the video is loaded", () => {
  assert.equal(mediaHasAudio({ tagName: "VIDEO", audioTracks: { length: 1 }, readyState: 4 }), true);
  assert.equal(mediaHasAudio({ tagName: "VIDEO", audioTracks: { length: 0 }, readyState: 4 }), false);
  assert.equal(mediaHasAudio({ tagName: "VIDEO", audioTracks: { length: 0 }, readyState: 0 }), null, "nothing loaded yet");
});

test("Firefox has a flag, Chrome counts decoded bytes", () => {
  assert.equal(mediaHasAudio({ tagName: "VIDEO", mozHasAudio: true }), true);
  assert.equal(mediaHasAudio({ tagName: "VIDEO", mozHasAudio: false }), false);
  assert.equal(mediaHasAudio({ tagName: "VIDEO", webkitAudioDecodedByteCount: 4096 }), true);
  // Zero bytes for the first seconds of playback means nothing yet.
  assert.equal(mediaHasAudio({ tagName: "VIDEO", webkitAudioDecodedByteCount: 0 }), null);
});

test("an MJPEG picture never has sound, and nothing measurable stays unknown", () => {
  assert.equal(mediaHasAudio({ tagName: "IMG", naturalWidth: 1280 }), false);
  assert.equal(mediaHasAudio({ tagName: "VIDEO" }), null);
  assert.equal(mediaHasAudio(null), null);
});

test("a live picture only plays sound where it was asked for", () => {
  // Checked on the source: every other caller gets a muted picture (no DOM here to run it in).
  const src = readFileSync(new URL("../custom_components/hauspanel/frontend/lib/camera.js", import.meta.url), "utf8");
  assert.match(src, /export function liveVideo\(ctx, entityId, \{ controls = false, muted = true \} = \{\}\)/);
  assert.match(src, /openCameraFull\(ctx, entityId, list = \[entityId\], \{[^}]*sound = false/);
});

// Cameras in the left panel of the Sidebar layout (A67): the chosen ones that exist, in their order.
test("side panel cameras: order kept, missing, doubled and foreign ids left out", async () => {
  const { sideCameras, SIDE_DEFAULTS } = await import(`${LIB}sidepanel.js`);
  const hass = { states: { "camera.front": {}, "camera.yard": {}, "light.x": {} } };
  assert.deepEqual(sideCameras(hass, { cameras: ["camera.yard", "camera.gone", "camera.front", "camera.yard", "light.x"] }), ["camera.yard", "camera.front"]);
  assert.deepEqual(sideCameras(hass, {}), []);
  assert.deepEqual(sideCameras(hass, { cameras: "camera.front" }), []);
  assert.equal(SIDE_DEFAULTS.camera, false);
  assert.equal(SIDE_DEFAULTS.scenesBig, false);
});

test("sideEvents: count and days ahead for the sidebar calendar", async () => {
  const { sideEvents, SIDE_DEFAULTS } = await import(`${LIB}sidepanel.js`);
  const now = new Date(2026, 10, 26, 12, 0);
  const at = (d, h) => new Date(2026, 10, 26 + d, h, 0);
  const ev = (d, h, name, allDay = false) => ({ start: at(d, h), end: at(d, h + 1), summary: name, allDay });
  const events = [ev(0, 9, "past"), ev(0, 15, "today"), ev(1, 10, "tomorrow"), ev(4, 10, "in4"), ev(10, 10, "in10"), ev(20, 10, "in20")];
  assert.deepEqual(sideEvents(events, now, { max: 10, days: 1 }).map((e) => e.summary), ["today"]);
  assert.deepEqual(sideEvents(events, now, { max: 10, days: 3 }).map((e) => e.summary), ["today", "tomorrow"]);
  assert.deepEqual(sideEvents(events, now, { max: 10, days: 14 }).map((e) => e.summary), ["today", "tomorrow", "in4", "in10"]);
  assert.deepEqual(sideEvents(events, now, { max: 2, days: 14 }).map((e) => e.summary), ["today", "tomorrow"]);
  // An all-day event today still counts after it "started" at midnight.
  assert.deepEqual(sideEvents([{ start: at(0, 0), end: at(1, 0), allDay: true, summary: "x" }], now, {}).length, 1);
  assert.equal(SIDE_DEFAULTS.agendaMax, 0);
  assert.equal(SIDE_DEFAULTS.agendaDays, 14);
});

// A request with a dead camera token counts as a failed login in Home Assistant; after a
// few of them the screen's address is banned. HA keeps a token good for at least 5 minutes
// after it was the current one, so only a token the page has held for longer is in doubt.
const { tokenFresh, snapshotUrl, TOKEN_FRESH_MS } = await import(LIB + "camera.js");
const cam = (id, token) => ({ entity_id: id, state: "idle", attributes: { access_token: token, entity_picture: `/api/camera_proxy/${id}?token=${token}` } });

test("a camera token counts as fresh until the page has held it for 4.5 minutes", () => {
  const seen = new Map();
  assert.equal(tokenFresh(cam("camera.a", "t1"), 0, seen), true, "first sight");
  assert.equal(tokenFresh(cam("camera.a", "t1"), 4 * 60000, seen), true, "4 min later");
  assert.equal(tokenFresh(cam("camera.a", "t1"), TOKEN_FRESH_MS, seen), false, "not replaced in time: the connection was gone");
  assert.equal(tokenFresh(cam("camera.a", "t2"), TOKEN_FRESH_MS + 1000, seen), true, "a new token from HA is fresh again");
  assert.equal(tokenFresh(cam("camera.a", "t2"), TOKEN_FRESH_MS + 60000, seen), true);
  assert.equal(tokenFresh(cam("camera.b", "t1"), TOKEN_FRESH_MS, seen), true, "each camera on its own");
  assert.equal(tokenFresh({ entity_id: "camera.c", attributes: {} }, 0, seen), true, "nothing to protect without a token");
  assert.equal(tokenFresh(undefined, 0, seen), true);
});

test("a snapshot is not asked for while its token may be dead", () => {
  const t0 = 1_000_000_000_000;
  const st = cam("camera.snap_test", "tok");
  assert.match(snapshotUrl(st, t0), /^\/api\/camera_proxy\/camera\.snap_test\?token=tok&_=\d+$/);
  assert.match(snapshotUrl(st, t0 + 4 * 60000), /token=tok/, "still good");
  assert.equal(snapshotUrl(st, t0 + 10 * 60000), "", "held for 10 minutes: wait for a new token");
  assert.match(snapshotUrl(cam("camera.snap_test", "tok2"), t0 + 10 * 60000 + 1), /token=tok2/, "new token, new picture");
  const plain = { entity_id: "camera.plain", attributes: { entity_picture: "/local/cam.jpg" } };
  assert.match(snapshotUrl(plain, t0 + 60 * 60000), /^\/local\/cam\.jpg\?_=\d+$/, "a picture without a token is never held back");
  assert.equal(snapshotUrl(null), "");
});

test("the MJPEG fallback only reconnects with a token that cannot count as a failed login", () => {
  const src = readFileSync(new URL(LIB + "camera.js"), "utf8");
  const block = src.slice(src.indexOf("const startMjpeg"), src.indexOf("const start = async"));
  assert.match(block, /safeToken\(/, "asks safeToken before every request");
  assert.doesNotMatch(block, /attributes\.access_token\}/, "never puts the raw token into the address");
  assert.match(block, /2 \*\* fails/, "the same token again waits longer each time");
});

// A88 (#59): pan/tilt, floodlight and siren of the camera's own device in the camera popup.
const { camControls } = await import(LIB + "camera.js");
const { fakeHass } = await import("./fake.mjs");

test("camera controls: move buttons, light and siren of the same device, no switches", () => {
  const on = (dev, extra = {}) => ({ device_id: dev, ...extra });
  const hass = fakeHass({
    states: {
      "camera.yard": "idle", "button.yard_move_up": "unknown", "button.yard_move_down": "unknown", "button.yard_move_left": "unknown",
      "button.yard_move_right": "unknown", "button.yard_reboot": "unknown", "button.yard_calibrate": "unknown", "light.yard_floodlight": "off",
      "siren.yard_siren": "off", "switch.yard_privacy": "off", "switch.yard_motion_detection": "on",
      "button.door_move_up": "unknown", "light.porch": "on",
    },
    entities: {
      "camera.yard": on("cam1"), "button.yard_move_up": on("cam1"), "button.yard_move_down": on("cam1"), "button.yard_move_left": on("cam1"),
      "button.yard_move_right": on("cam1"), "button.yard_reboot": on("cam1", { entity_category: "config" }), "button.yard_calibrate": on("cam1"),
      "light.yard_floodlight": on("cam1", { hidden_by: "user" }), "siren.yard_siren": on("cam1"),
      "switch.yard_privacy": on("cam1", { entity_category: "config" }), "switch.yard_motion_detection": on("cam1"),
      "button.door_move_up": on("cam2"), "light.porch": on("other"),
    },
  });
  assert.deepEqual(camControls(hass, "camera.yard"), {
    move: { up: "button.yard_move_up", down: "button.yard_move_down", left: "button.yard_move_left", right: "button.yard_move_right" },
    stop: null, home: null, presets: null, lights: ["light.yard_floodlight"], sirens: ["siren.yard_siren"],
  });
});

test("camera controls: TP-Link's pan/tilt by translation key, nothing without a device or controls", () => {
  const hass = fakeHass({
    states: { "camera.c": "idle", "button.c_pan_left": "unknown", "button.schwenk_rechts": "unknown", "button.c_tilt_up": "unknown", "camera.plain": "idle", "camera.loose": "idle" },
    entities: {
      "camera.c": { device_id: "d" }, "button.c_pan_left": { device_id: "d", translation_key: "pan_left" },
      "button.schwenk_rechts": { device_id: "d", translation_key: "pan_right" }, "button.c_tilt_up": { device_id: "d" },
      "camera.plain": { device_id: "p" }, "camera.loose": {},
    },
  });
  assert.deepEqual(camControls(hass, "camera.c"), { move: { left: "button.c_pan_left", right: "button.schwenk_rechts", up: "button.c_tilt_up" }, stop: null, home: null, presets: null, lights: [], sirens: [] });
  assert.equal(camControls(hass, "camera.plain"), null, "a camera device without controls");
  assert.equal(camControls(hass, "camera.loose"), null, "a camera without a device");
  assert.equal(camControls(hass, "camera.gone"), null);
});

test("camera controls: Reolink's ptz buttons, stop, home and presets; a status LED stays out (#59)", () => {
  const hass = fakeHass({
    states: {
      "camera.drive": "idle", "button.drive_ptz_left": "unknown", "button.drive_ptz_right": "unknown", "button.drive_ptz_up": "unknown",
      "button.drive_ptz_down": "unknown", "button.drive_ptz_stop": "unknown", "button.drive_guard_go_to": "unknown",
      "select.drive_ptz_preset": { state: "Gate", attributes: { options: ["Gate", "Drive"] } },
      "light.drive_status_led": "on", "light.drive_floodlight": "off",
    },
    entities: {
      "camera.drive": { device_id: "r" },
      "button.drive_ptz_left": { device_id: "r", translation_key: "ptz_left" }, "button.drive_ptz_right": { device_id: "r", translation_key: "ptz_right" },
      "button.drive_ptz_up": { device_id: "r", translation_key: "ptz_up" }, "button.drive_ptz_down": { device_id: "r", translation_key: "ptz_down" },
      "button.drive_ptz_stop": { device_id: "r", translation_key: "ptz_stop" }, "button.drive_guard_go_to": { device_id: "r", translation_key: "guard_go_to" },
      "select.drive_ptz_preset": { device_id: "r", translation_key: "ptz_preset" },
      "light.drive_status_led": { device_id: "r", entity_category: "config", translation_key: "status_led" },
      "light.drive_floodlight": { device_id: "r", translation_key: "floodlight" },
    },
  });
  assert.deepEqual(camControls(hass, "camera.drive"), {
    move: { left: "button.drive_ptz_left", right: "button.drive_ptz_right", up: "button.drive_ptz_up", down: "button.drive_ptz_down" },
    stop: "button.drive_ptz_stop", home: "button.drive_guard_go_to", presets: "select.drive_ptz_preset",
    lights: ["light.drive_floodlight"], sirens: [],
  });
});

test("camera controls from another device: a Reolink camera shown through Frigate (#59)", async () => {
  const { controlDevices, controlDevice } = await import(LIB + "camera.js");
  const hass = fakeHass({
    states: { "camera.frigate_drive": "idle", "button.reo_ptz_left": "unknown", "button.reo_ptz_stop": "unknown", "camera.reo": "idle", "camera.other": "idle" },
    entities: {
      "camera.frigate_drive": { device_id: "frig" },
      "button.reo_ptz_left": { device_id: "reo", translation_key: "ptz_left" }, "button.reo_ptz_stop": { device_id: "reo", translation_key: "ptz_stop" },
      "camera.reo": { device_id: "reo" }, "camera.other": { device_id: "x" },
    },
  });
  hass.devices = { frig: { name: "Frigate Drive" }, reo: { name: "Reolink Drive", name_by_user: "Drive PTZ" }, x: { name: "Other" } };
  assert.equal(camControls(hass, "camera.frigate_drive"), null, "Frigate's device has nothing to steer with");
  const picks = { "camera.frigate_drive": "reo" };
  assert.equal(controlDevice(hass, "camera.frigate_drive", picks), "reo");
  assert.deepEqual(camControls(hass, "camera.frigate_drive", picks).move, { left: "button.reo_ptz_left" });
  // A picked device that is gone falls back to the camera's own.
  assert.equal(controlDevice(hass, "camera.frigate_drive", { "camera.frigate_drive": "gone" }), "frig");
  assert.deepEqual(controlDevices(hass), [{ id: "reo", name: "Drive PTZ" }]);
});

test("fork da casa: câmeras ligadas e o lugar são de cada tela, com o painel como padrão", async () => {
  const { camSetup } = await import(`${LIB}sidepanel.js`);
  const panel = { s: { side: { camera: true, camPlace: "home" } }, device: {} };
  assert.deepEqual(camSetup(panel), { on: true, place: "home" });
  assert.deepEqual(camSetup({ ...panel, device: { sideCamera: false } }), { on: false, place: "home" });
  assert.deepEqual(camSetup({ ...panel, device: { camPlace: "side" } }), { on: true, place: "side" });
  assert.deepEqual(camSetup({ s: { side: {} }, device: { camPlace: "x" } }), { on: false, place: "side" });
  assert.deepEqual(camSetup(undefined), { on: false, place: "side" });
});

test("fork da casa: a grade usa o canal médio do mesmo aparelho quando está ligado", async () => {
  const { gridStream } = await import(`${LIB}camera.js`);
  const hass = {
    entities: {
      "camera.a_high": { device_id: "d1" }, "camera.a_medium_resolution_channel": { device_id: "d1" },
      "camera.b_high": { device_id: "d2" }, "camera.b_medium_resolution_channel": { device_id: "d2" },
      "camera.c": {},
    },
    states: { "camera.a_high": { state: "idle" }, "camera.a_medium_resolution_channel": { state: "idle" },
      "camera.b_high": { state: "idle" }, "camera.b_medium_resolution_channel": { state: "unavailable" } },
  };
  assert.equal(gridStream(hass, "camera.a_high"), "camera.a_medium_resolution_channel");
  assert.equal(gridStream(hass, "camera.b_high"), "camera.b_high");
  assert.equal(gridStream(hass, "camera.c"), "camera.c");
});

// --- a picture that froze: when the stream is started over --------------------------------------
test("a frozen picture is given a few seconds, then the wait doubles up to five minutes", () => {
  // Home Assistant lets a stream die without telling the page: the last frame simply stands there.
  // The first try comes quickly, so a camera that is only hiccuping is back within a quarter minute.
  assert.equal(stallWait(0), STALL_MS);
  assert.equal(STALL_MS, 12000);
  // Each try that did not help waits twice as long, so a camera that is really gone is not hammered.
  assert.equal(stallWait(1), 24000);
  assert.equal(stallWait(2), 48000);
  assert.equal(stallWait(3), 96000);
  // And it stops growing at five minutes, so a camera that comes back at night is picked up again.
  assert.equal(stallWait(5), 300000);
  assert.equal(stallWait(50), 300000);
  // Nonsense counts as the first try rather than as no wait at all.
  assert.equal(stallWait(-3), STALL_MS);
  assert.equal(stallWait(undefined), STALL_MS);
  assert.equal(stallWait(null), STALL_MS);
  // Every wait is long enough that a slow stream is not cut off while it is still starting:
  // the watchdog gives HLS up to three rounds of 6 s before it falls back to MJPEG.
  for (const n of [0, 1, 2, 3]) assert.ok(stallWait(n) >= 12000, String(n));
});

// --- the slow path is a note with a date on it ---------------------------------------------------
const { prefersMjpeg, noteMjpeg, forgetMjpeg, MJPEG_NOTE_MS, streamRounds } = await import(LIB + "camera.js");

test("a camera that gave no picture goes straight to MJPEG, but not for ever", () => {
  forgetMjpeg();
  const t0 = 1000000;
  // Nothing noted: the fast path (WebRTC or HLS) is tried first.
  assert.equal(prefersMjpeg("camera.einfahrt", t0), false);
  // After the normal player showed nothing, the next try skips it.
  noteMjpeg("camera.einfahrt", t0);
  assert.equal(prefersMjpeg("camera.einfahrt", t0), true);
  assert.equal(prefersMjpeg("camera.einfahrt", t0 + MJPEG_NOTE_MS - 1), true, "kurz davor noch");
  // Ten minutes on, the fast path is given another chance: the reason was usually a passing one
  // (Home Assistant starting, go2rtc not ready yet), and on a wall tablet nobody reloads the page.
  assert.equal(prefersMjpeg("camera.einfahrt", t0 + MJPEG_NOTE_MS), false);
  assert.equal(MJPEG_NOTE_MS, 600000);
  // And the expired note is gone, so the very next look does not have to wait again.
  assert.equal(prefersMjpeg("camera.einfahrt", t0 + MJPEG_NOTE_MS + 1), false);
});

test("the note belongs to one camera, and a later failure starts the clock again", () => {
  forgetMjpeg();
  const t0 = 2000000;
  noteMjpeg("camera.einfahrt", t0);
  // One bad camera does not drag the others onto the slow path.
  assert.equal(prefersMjpeg("camera.strasse", t0), false);
  assert.equal(prefersMjpeg("camera.einfahrt", t0), true);
  // It failed again later: the ten minutes run from then, not from the first time.
  noteMjpeg("camera.einfahrt", t0 + MJPEG_NOTE_MS);
  assert.equal(prefersMjpeg("camera.einfahrt", t0 + MJPEG_NOTE_MS + 1), true);
  // Forgetting everything clears the slate, whatever was noted.
  forgetMjpeg();
  assert.equal(prefersMjpeg("camera.einfahrt", t0 + MJPEG_NOTE_MS + 1), false);
});

test("every stream type gets more than one round to show its first picture", () => {
  // HLS is often 4K and slow to start, so it keeps its three rounds.
  assert.equal(streamRounds(true), 3);
  // WebRTC normally connects at once, but not while Home Assistant or go2rtc is still coming up.
  // One round of six seconds was too short, and the camera then stayed on MJPEG.
  assert.equal(streamRounds(false), 2);
  assert.ok(streamRounds(false) > 1, "eine Runde reicht nicht");
});


test("A208: the room's cameras are live only while the window is open, and kept per room", () => {
  const fe = new URL("../custom_components/hauspanel/frontend/", import.meta.url);
  const pop = readFileSync(new URL("lib/roompop.js", fe), "utf8");
  // Live pictures, not stills - and the second streams of one device stay out, as on the Security page.
  assert.match(pop, /import \{ liveVideo \} from "\.\/camera\.js";/);
  assert.match(pop, /const extra = extraCameras\(ctx\.hass, all\);/);
  // Closing the window stops them. Without this an MJPEG picture keeps loading in the background.
  assert.match(pop, /const stopCams = \(\) => \{ for \(const c of live\.splice\(0\)\) c\.stop\(\); \};/);
  assert.match(pop, /onClose: stopCams/);
  // Every room keeps its own choice, and the minus and the eye chip work on that list.
  assert.match(pop, /const camC = `room:\$\{area\.id\}:cams`;/);
  assert.match(pop, /ctx\.hideItem\(camC, id\)/);
  assert.match(pop, /ctx\.openHidden\(camC, hidden, area\.name, drawCams\)/);
  // The dialog runs what it was given, so the picture is back on the tap, not a few seconds later.
  const dlg = readFileSync(new URL("lib/dialogs.js", fe), "utf8");
  assert.match(dlg, /export function hiddenDialog\(ctx, container, hidden, label, after\)/);
  assert.match(dlg, /ctx\.settings\.unhide\(container, id\);\n\s+after\?\.\(\);/);
});
