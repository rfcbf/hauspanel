// Group buttons: lights go out a few at a time, hanging lamps get a second try, and only what still hangs is named.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { chunks, stuckIds, failedText, switchMany, switchLights, BATCH } = await import(LIB + "switching.js");

const ids = (n) => Array.from({ length: n }, (_, i) => `light.l${i + 1}`);
const fast = { wait: async () => {}, check: 0, again: 0 };

test("eleven lamps go out in small groups", () => {
  const g = chunks(ids(11));
  assert.equal(g.length, Math.ceil(11 / BATCH));
  assert.ok(g.every((x) => x.length <= BATCH));
  assert.deepEqual(g.flat(), ids(11));
  assert.deepEqual(chunks([]), []);
});

test("lamps not in the new state count as not reacting, unavailable ones don't", () => {
  const hass = fakeHass({ states: { "light.a": "on", "light.b": "off", "light.c": "unavailable" } });
  assert.deepEqual(stuckIds(hass, ["light.a", "light.b", "light.c"], "turn_on"), ["light.b"]);
  assert.deepEqual(stuckIds(hass, ["light.a", "light.b", "light.c"], "turn_off"), ["light.a"]);
});

test("names the lamps, at most two by name", () => {
  const hass = fakeHass({ states: { "light.floor_lamp": "off", "light.hall": "off", "light.desk": "off", "light.porch": "off" } });
  assert.equal(failedText(hass, ["light.floor_lamp"]), "floor lamp did not react");
  assert.equal(failedText(hass, ["light.floor_lamp", "light.hall"]), "floor lamp, hall did not react");
  assert.equal(failedText(hass, ["light.floor_lamp", "light.hall", "light.desk", "light.porch"]), "floor lamp, hall and 2 more did not react");
});

test("sends one call per group, a failing call doesn't stop the rest, and tries the rest one at a time", async () => {
  const hass = fakeHass({ states: Object.fromEntries(ids(7).map((id) => [id, "off"])) });
  const calls = [];
  hass.callService = async (domain, service, data) => {
    calls.push(data.entity_id);
    if (calls.length === 2) throw new Error("Device is busy");
    for (const id of data.entity_id) if (id !== "light.l7") hass.states[id].state = "on";
  };
  const ctx = { hass }; // no layer: the toast is skipped here
  const stuck = await switchMany(ctx, "light", "turn_on", ids(7), fast);
  // Three groups, then l4–l6 (the failing call) and l7 once each.
  assert.equal(calls.length, 7);
  assert.deepEqual(calls.slice(0, 3).flat(), ids(7));
  assert.deepEqual(calls.slice(3), [["light.l4"], ["light.l5"], ["light.l6"], ["light.l7"]]);
  // The second try got l4–l6 going, only l7 never answers.
  assert.deepEqual(stuck, ["light.l7"]);
});

test("Home Assistant's own error toast stays away", async () => {
  const hass = fakeHass({ states: { "light.a": "off" } });
  const args = [];
  hass.callService = async (...a) => { args.push(a); hass.states["light.a"].state = "on"; };
  await switchMany({ hass }, "light", "turn_on", ["light.a"], fast);
  assert.equal(args.length, 1);
  // domain, service, data, target, notifyOnError
  assert.equal(args[0][4], false);
  assert.deepEqual(args[0].slice(0, 3), ["light", "turn_on", { entity_id: ["light.a"] }]);
});

test("every lamp follows, so there is no second round", async () => {
  const hass = fakeHass({ states: Object.fromEntries(ids(6).map((id) => [id, "on"])) });
  const calls = [];
  hass.callService = async (domain, service, data) => {
    calls.push(data.entity_id);
    for (const id of data.entity_id) hass.states[id].state = "off";
  };
  const stuck = await switchMany({ hass }, "light", "turn_off", ids(6), fast);
  assert.equal(calls.length, 2);
  assert.deepEqual(stuck, []);
});

test("Try again sends one at a time and doesn't start a round of its own", async () => {
  const hass = fakeHass({ states: { "light.a": "on", "light.b": "on" } });
  const calls = [];
  hass.callService = async (domain, service, data) => {
    calls.push(data.entity_id);
    if (data.entity_id[0] === "light.a") hass.states["light.a"].state = "off";
  };
  const stuck = await switchMany({ hass }, "light", "turn_off", ["light.a", "light.b"], { ...fast, one: true });
  assert.deepEqual(calls, [["light.a"], ["light.b"]]);
  assert.deepEqual(stuck, ["light.b"]);
});

test("nothing to do, nothing sent", async () => {
  const hass = fakeHass();
  let n = 0;
  hass.callService = async () => { n++; };
  assert.deepEqual(await switchMany({ hass }, "light", "turn_off", []), []);
  assert.equal(n, 0);
});

// --- A164 (#123): on and straight off again -----------------------------------------------------
test("A164: the overtaken call sends no second try and reports nothing (#123)", async () => {
  // The lamps never follow, so both calls find them "not reacting". Only the newer one may act.
  const two = ["light.a", "light.b"];
  const hass = fakeHass({ states: { "light.a": "off", "light.b": "off" } });
  const calls = [];
  hass.callService = async (domain, service, data) => { calls.push([service, ...data.entity_id]); };

  const first = switchMany({ hass }, "light", "turn_on", two, fast);
  const second = switchMany({ hass }, "light", "turn_off", two, fast);
  const [onStuck, offStuck] = await Promise.all([first, second]);

  // This was the bug: the turn_on call waited out its five seconds, saw the lamps off and switched
  // them all back on, one by one. Now it sends turn_on once and then holds its tongue.
  assert.deepEqual(calls.filter((c) => c[0] === "turn_on"), [["turn_on", "light.a", "light.b"]]);
  assert.deepEqual(onStuck, [], "the overtaken call reports nothing");
  assert.deepEqual(offStuck, [], "the lamps are off, which is what the newer call asked for");
});

test("A164: a call on its own still gets its second try (#123)", async () => {
  // Nothing takes these lamps over, so the behaviour of A35 is unchanged.
  const hass = fakeHass({ states: { "light.a": "on", "light.b": "on" } });
  const calls = [];
  hass.callService = async (domain, service, data) => {
    calls.push(data.entity_id);
    if (data.entity_id[0] === "light.a") hass.states["light.a"].state = "off";
  };
  const stuck = await switchMany({ hass }, "light", "turn_off", ["light.a", "light.b"], fast);
  assert.deepEqual(calls, [["light.a", "light.b"], ["light.b"]], "the group, then the one that hangs");
  assert.deepEqual(stuck, ["light.b"]);
});

test("A164: stillMine keeps only the lamps that belong to this call (#123)", async () => {
  const { stillMine } = await import(LIB + "switching.js");
  const map = new Map([["light.a", 7], ["light.b", 8]]);
  assert.deepEqual(stillMine(["light.a", "light.b"], 7, map), ["light.a"]);
  assert.deepEqual(stillMine(["light.a", "light.b"], 8, map), ["light.b"]);
  assert.deepEqual(stillMine(["light.a"], 9, map), [], "a newer call owns it");
  assert.deepEqual(stillMine(["light.gone"], 7, map), [], "nobody claimed it");
  assert.deepEqual(stillMine([], 7, map), []);
});

// --- A170 (#115): ask before switching ----------------------------------------------------------
test("A170: only switches, lights and buttons can be set to ask first (#115)", async () => {
  const { canAskBeforeSwitch, askBeforeSwitch } = await import(LIB + "domains.js");
  const hass = fakeHass({
    states: {
      "switch.pc": "off", "light.desk": "off", "input_boolean.guest": "off",
      "button.wol": { state: "unknown" }, "input_button.ping": { state: "unknown" },
      // Nothing a single tap switches: these open their controls instead.
      "cover.blind": { state: "open" }, "climate.living": { state: "heat" },
      "media_player.tv": "off", "sensor.power": { state: "5" },
    },
  });
  const ctx = (s = {}) => ({ hass, settings: { s } });
  for (const id of ["switch.pc", "light.desk", "input_boolean.guest", "button.wol", "input_button.ping"]) {
    assert.equal(canAskBeforeSwitch(ctx(), id), true, id);
  }
  for (const id of ["cover.blind", "climate.living", "media_player.tv", "sensor.power"]) {
    assert.equal(canAskBeforeSwitch(ctx(), id), false, id);
  }
  // A row carries its own switch, and a bundle key or a missing entity is no device.
  assert.equal(canAskBeforeSwitch(ctx(), "switch.pc", "row"), false);
  assert.equal(canAskBeforeSwitch(ctx(), "wbx:garden"), false);
  assert.equal(canAskBeforeSwitch(ctx(), "switch.gone"), false);
  // Nothing asks until it is set, and then only that one device.
  assert.equal(askBeforeSwitch(ctx(), "switch.pc"), false);
  assert.equal(askBeforeSwitch(ctx({ confirmSwitch: { "switch.pc": true } }), "switch.pc"), true);
  assert.equal(askBeforeSwitch(ctx({ confirmSwitch: { "switch.pc": true } }), "light.desk"), false);
});

test("A170: the first tap only asks, the second switches, and it is forgotten after a while (#115)", async () => {
  const { tapAction, armConfirm, confirmArmed, CONFIRM_MS } = await import(LIB + "domains.js");
  const hass = fakeHass({ states: { "switch.pc": "off", "switch.lamp": "off" } });
  const calls = [];
  const said = [];
  hass.callService = (domain, service, data) => { calls.push([domain, service, data.entity_id]); };
  const ctx = { hass, settings: { s: { confirmSwitch: { "switch.pc": true } } }, toast: (m) => said.push(m) };

  armConfirm(null);
  // First tap: nothing is switched, and it says so.
  assert.equal(tapAction(ctx, "switch.pc"), true, "the tap counted, so no details open");
  assert.deepEqual(calls, []);
  assert.equal(said.length, 1);
  // Second tap: now it switches, and it is disarmed again.
  tapAction(ctx, "switch.pc");
  assert.deepEqual(calls, [["switch", "toggle", "switch.pc"]]);
  assert.equal(confirmArmed("switch.pc"), false, "one second tap, not a free pass");
  // A third tap asks again.
  tapAction(ctx, "switch.pc");
  assert.equal(calls.length, 1);

  // A device that was not set switches on the first tap, as always.
  calls.length = 0;
  tapAction(ctx, "switch.lamp");
  assert.deepEqual(calls, [["switch", "toggle", "switch.lamp"]]);

  // Armed four seconds ago: forgotten, so a tap in passing never switches a PC off.
  armConfirm("switch.pc", Date.now() - CONFIRM_MS - 1);
  assert.equal(confirmArmed("switch.pc"), false);
  armConfirm("switch.pc");
  assert.equal(confirmArmed("switch.pc"), true);
  assert.equal(confirmArmed("switch.lamp"), false, "one device at a time");
  armConfirm(null);
});

test("A170: group buttons leave a device that asks first alone (#115)", async () => {
  const hass = fakeHass({ states: { "light.a": "off", "light.pc": "off" } });
  const calls = [];
  hass.callService = async (domain, service, data) => {
    calls.push(data.entity_id);
    for (const id of data.entity_id) hass.states[id].state = "on";
  };
  const ctx = { hass, settings: { s: { confirmSwitch: { "light.pc": true } } } };
  // "All lights on" switches the lamp and passes the PC light by: there is nothing to tap twice on
  // a button that means "everything".
  await switchLights(ctx, ["light.a", "light.pc"], true);
  assert.deepEqual(calls, [["light.a"]]);
  assert.equal(hass.states["light.pc"].state, "off");
});

test("A191: confirmFirst says no on the first call, yes on the second, then no again; without the setting always yes (#115)", async () => {
  const { confirmFirst, armConfirm, CONFIRM_MS } = await import(LIB + "domains.js");
  const hass = fakeHass({ states: { "switch.pc": "on", "light.lamp": "on" } });
  const said = [];
  const ctx = { hass, settings: { s: { confirmSwitch: { "switch.pc": true } } }, toast: (m) => said.push(m) };
  armConfirm(null);
  assert.equal(confirmFirst(ctx, "switch.pc"), false);
  assert.equal(said.length, 1, "it says to tap again");
  assert.equal(confirmFirst(ctx, "switch.pc"), true);
  assert.equal(confirmFirst(ctx, "switch.pc"), false, "the next tap asks again");
  // Too late for the second tap: it asks again.
  armConfirm("switch.pc", Date.now() - CONFIRM_MS - 1);
  assert.equal(confirmFirst(ctx, "switch.pc"), false);
  armConfirm(null);
  // Not set: always yes, and nothing is said.
  said.length = 0;
  assert.equal(confirmFirst(ctx, "light.lamp"), true);
  assert.equal(confirmFirst(ctx, "light.lamp"), true);
  assert.equal(confirmFirst({ hass }, "switch.pc"), true);
  assert.equal(said.length, 0);
});

test("A191: the device popup's power button and the room popup's switches go through confirmFirst (#115)", async () => {
  const { readFile } = await import("node:fs/promises");
  const dom = await readFile(new URL(LIB + "domains.js"), "utf8");
  assert.match(dom, /pw\.addEventListener\("click", \(\) => \{ if \(confirmFirst\(ctx, entityId\)\) call\(d, "toggle"\)/);
  const rp = await readFile(new URL(LIB + "roompop.js"), "utf8");
  assert.equal((rp.match(/confirmFirst\(ctx, id\)/g) || []).length, 4, "lamp switch, lamp slider at 0, other switches, light group added by hand (A253)");
});
