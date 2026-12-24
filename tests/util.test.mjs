// Closing a popup runs once (A69), so a tap on a layer that is still fading out does not close it twice.
// Below it the memo (A71): the house-wide answers of one update, worked out once instead of per asker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { once, memo, memoBox, movedPath } = await import(`${LIB}/util.js`);

test("once runs the function a single time, however often it is called", () => {
  let n = 0;
  const f = once(() => { n += 1; });
  f();
  f();
  f();
  assert.equal(n, 1);
  // Two wrapped functions keep their own state.
  let m = 0;
  const g = once(() => { m += 1; });
  g();
  assert.equal(m, 1);
  assert.equal(n, 1);
});

test("once passes the arguments through and gives nothing back later", () => {
  const f = once((a, b) => a + b);
  assert.equal(f(2, 3), 5);
  assert.equal(f(4, 5), undefined);
});

test("memo answers once per update and again as soon as the states change", () => {
  let n = 0;
  const build = () => { n += 1; return `answer ${n}`; };
  const ctx = { _memo: memoBox(), hass: { states: { a: 1 } } };
  assert.equal(memo(ctx, "cars", build), "answer 1");
  assert.equal(memo(ctx, "cars", build), "answer 1");
  assert.equal(n, 1);
  // Another question is its own answer.
  assert.equal(memo(ctx, "pools", build), "answer 2");
  // New states from Home Assistant: nothing of the old update is kept.
  ctx.hass = { states: { a: 2 } };
  assert.equal(memo(ctx, "cars", build), "answer 3");
  assert.equal(memo(ctx, "cars", build), "answer 3");
  // A new screen asks everything anew (rerender empties the box).
  ctx._memo.states = null;
  assert.equal(memo(ctx, "cars", build), "answer 4");
  assert.equal(n, 4);
});

test("without a memo box nothing is kept, and a falsy answer is kept as it is", () => {
  let n = 0;
  // Parts called on their own (the tests here, a fresh ctx in a dialog) have no box: always worked out.
  const plain = { hass: { states: {} } };
  memo(plain, "x", () => (n += 1));
  memo(plain, "x", () => (n += 1));
  assert.equal(n, 2);
  // No hass yet: the same.
  memo({ _memo: memoBox() }, "x", () => (n += 1));
  assert.equal(n, 3);
  // null, 0 and false are answers too and are not worked out twice.
  const ctx = { _memo: memoBox(), hass: { states: {} } };
  let m = 0;
  for (const v of [null, 0, false, ""]) {
    assert.equal(memo(ctx, `v${v}`, () => { m += 1; return v; }), v);
    assert.equal(memo(ctx, `v${v}`, () => { m += 1; return "nope"; }), v);
  }
  assert.equal(m, 4);
});

test("a popup's close fires onClose once, also when the fading layer is tapped", () => {
  // Same shape as close() in openSheet: take "open" away, let taps through, then tell the caller.
  const cls = new Set(["open"]);
  let closed = 0;
  const close = once(() => {
    cls.delete("open");
    cls.add("closing");
    closed += 1;
  });
  close();
  close();
  assert.equal(closed, 1);
  assert.ok(cls.has("closing") && !cls.has("open"));
});

// --- A169 (#113): the MobilePanel moved to /mobilepanel -----------------------------------------
test("A169: the old address leads to the same place under the new one (#113)", () => {
  const go = (u) => movedPath(u, "iphonepanel", "mobilepanel");
  assert.equal(go("/iphonepanel"), "/mobilepanel");
  assert.equal(go("/iphonepanel/"), "/mobilepanel/");
  assert.equal(go("/iphonepanel/rooms"), "/mobilepanel/rooms");
  // The query and the hash come along, so a link into the panel still lands where it meant to.
  assert.equal(go("/iphonepanel/rooms?room=kitchen"), "/mobilepanel/rooms?room=kitchen");
  assert.equal(go("/iphonepanel?x=1#y"), "/mobilepanel?x=1#y");
  assert.equal(go("/iphonepanel#top"), "/mobilepanel#top");

  // Anything that is not under the old address is left alone.
  assert.equal(go("/mobilepanel/rooms"), null, "already there");
  assert.equal(go("/hauspanel"), null);
  assert.equal(go("/iphonepanel2"), null, "a different panel that starts the same way");
  assert.equal(go("/iphonepanelx/rooms"), null);
  assert.equal(go("iphonepanel"), null, "no leading slash");
  assert.equal(go(""), null);
  assert.equal(go(null), null);
  assert.equal(go(undefined), null);
});

test("A252: a state that is gone formats to nothing instead of stopping the update", async () => {
  const { fmtState } = await import(LIB + "util.js");
  const hass = { formatEntityState: (st) => `${st.entity_id}:${st.state}` };
  assert.equal(fmtState(hass, { entity_id: "light.a", state: "on" }), "light.a:on");
  assert.equal(fmtState(hass, undefined), undefined, "no state, no call");
  assert.equal(fmtState({ formatEntityState: () => { throw new TypeError("reading entity_id of undefined"); } }, { state: "on" }), undefined);
  assert.equal(fmtState({}, { state: "on" }), undefined, "an old HA without the function: the caller falls back");
});

test("A249: times follow the profile's time zone: server shows the home's zone, local the screen's", async () => {
  const { formatTime, formatDate, tzOf } = await import(LIB + "util.js");
  const d = new Date(Date.UTC(2026, 11, 11, 23, 30));
  const server = { locale: { language: "en-GB", time_format: "24", time_zone: "server" }, config: { time_zone: "Asia/Tokyo" } };
  const local = { locale: { language: "en-GB", time_format: "24", time_zone: "local" }, config: { time_zone: "Asia/Tokyo" } };
  assert.deepEqual(tzOf(server), { timeZone: "Asia/Tokyo" });
  assert.deepEqual(tzOf(local), {});
  assert.deepEqual(tzOf({ locale: { time_zone: "server" }, config: {} }), {}, "no zone known: as before");
  assert.equal(formatTime(server, d), "08:30");
  assert.equal(formatDate(server, d, { weekday: "short" }), "Sat");
  assert.equal(formatTime(local, d), d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }));
});

test("A274: after a tap by touch the late click is swallowed once; a new touch or a mouse is left alone", async () => {
  const { swallowTap, lateClick } = await import(`${LIB}/util.js`);
  assert.equal(lateClick("touch"), true);
  assert.equal(lateClick("pen"), true);
  assert.equal(lateClick("mouse"), false);
  assert.equal(lateClick(undefined), false);
  const win = new EventTarget();
  const click = () => { const e = new Event("click", { cancelable: true }); win.dispatchEvent(e); return e.defaultPrevented; };
  assert.equal(swallowTap({ pointerType: "mouse" }, win), false);
  assert.equal(click(), false);
  swallowTap({ pointerType: "touch" }, win);
  assert.equal(click(), true, "the click of the same tap");
  assert.equal(click(), false, "the next one counts");
  swallowTap({ pointerType: "touch" }, win);
  win.dispatchEvent(new Event("pointerdown"));
  assert.equal(click(), false, "a new touch is meant");
});
