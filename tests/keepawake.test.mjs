// Fork da casa: tela que fica acesa (Echo Show no Silk), ligada pela URL e lembrada no aparelho.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { keepAwake, keepAwakeWanted, keepAwakeSignal, KEY, SIGNAL_KEY, TINY_MP4 } = await import(LIB + "keepawake.js");

const store = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};

/** A document and navigator with just what keepAwake touches. */
function fakeDoc({ wakeLock = true } = {}) {
  const listeners = new Map();
  const body = { children: [], appendChild(el) { this.children.push(el); el.parent = this; } };
  const doc = {
    body,
    visibilityState: "visible",
    createElement: () => {
      const el = {
        attrs: {}, style: {}, paused: true, plays: 0,
        setAttribute(k, v) { this.attrs[k] = v; },
        play() { this.plays++; this.paused = false; return Promise.resolve(); },
        pause() { this.paused = true; },
        remove() { body.children = body.children.filter((c) => c !== this); },
      };
      return el;
    },
    addEventListener: (ev, fn) => listeners.set(ev, fn),
    removeEventListener: (ev) => listeners.delete(ev),
    fire: (ev) => listeners.get(ev)?.(),
    fullscreenElement: null,
    documentElement: { asked: 0, requestFullscreen() { this.asked++; return Promise.resolve(); } },
    listeners,
  };
  const locks = { asked: 0, released: 0 };
  const nav = wakeLock
    ? { wakeLock: { request: async () => { locks.asked++; return { addEventListener() {}, release() { locks.released++; } }; } } }
    : {};
  return { doc, nav, locks };
}

test("?manter_acesa=1 turns it on and is remembered; ?manter_acesa=0 forgets", () => {
  const s = store();
  assert.equal(keepAwakeWanted("", s), false);
  assert.equal(keepAwakeWanted("?manter_acesa=1", s), true);
  assert.equal(s.getItem(KEY), "1");
  assert.equal(keepAwakeWanted("", s), true);
  assert.equal(keepAwakeWanted("?kiosk&manter_acesa=0", s), false);
  assert.equal(s.getItem(KEY), null);
  assert.equal(keepAwakeWanted("?outra=1", s), false);
});

test("a storage that throws does not break the panel", () => {
  const bad = { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); }, removeItem() {} };
  assert.equal(keepAwakeWanted("?manter_acesa=1", bad), true);
  assert.equal(keepAwakeWanted("", bad), false);
});

test("plays a tiny muted looping video and asks for the screen lock; stop() undoes both", async () => {
  const { doc, nav, locks } = fakeDoc();
  const a = keepAwake(doc, nav);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(doc.body.children.length, 1);
  assert.equal(a.video.src, TINY_MP4);
  assert.ok(a.video.muted && a.video.loop);
  assert.ok("playsinline" in a.video.attrs);
  assert.equal(a.video.style.pointerEvents, "none");
  assert.equal(a.video.plays, 1);
  assert.equal(locks.asked, 1);
  a.stop();
  assert.equal(doc.body.children.length, 0);
  assert.equal(locks.released, 1);
  assert.equal(doc.listeners.size, 0);
});

test("back on screen: plays again; without Wake Lock the video still runs", async () => {
  const { doc, nav } = fakeDoc({ wakeLock: false });
  const a = keepAwake(doc, nav);
  a.video.paused = true;
  doc.fire("visibilitychange");
  doc.fire("pointerdown");
  assert.equal(a.video.plays, 3);
  a.stop();
});

test("the video is a real MP4 and small", () => {
  assert.match(TINY_MP4, /^data:video\/mp4;base64,/);
  const bytes = Buffer.from(TINY_MP4.split(",")[1], "base64");
  assert.equal(bytes.subarray(4, 8).toString(), "ftyp");
  assert.ok(bytes.length < 4096);
});

test("?sinal=input_button.x is remembered; anything else is refused; ?manter_acesa=0 forgets it", () => {
  const s = store();
  assert.equal(keepAwakeSignal("?sinal=input_button.painel_echo", s), "input_button.painel_echo");
  assert.equal(keepAwakeSignal("", s), "input_button.painel_echo");
  assert.equal(keepAwakeSignal("?sinal=light.sala", s), "");
  assert.equal(s.getItem(SIGNAL_KEY), null);
  keepAwakeSignal("?sinal=input_button.painel_echo", s);
  keepAwakeWanted("?manter_acesa=0", s);
  assert.equal(keepAwakeSignal("", s), "");
});

test("presses the signal button while open, only when it exists", async () => {
  const { doc, nav } = fakeDoc();
  const calls = [];
  const hass = { states: { "input_button.painel": { state: "x" } }, callService: (d, s, data) => { calls.push([d, s, data.entity_id]); return Promise.resolve(); } };
  const a = keepAwake(doc, nav, { hass: () => hass, signal: "input_button.painel" });
  a.beat();
  assert.deepEqual(calls, [["input_button", "press", "input_button.painel"]]);
  doc.visibilityState = "hidden";
  a.beat();
  assert.equal(calls.length, 1);
  a.stop();
  const b = keepAwake(doc, nav, { hass: () => ({ states: {}, callService: () => calls.push(1) }), signal: "input_button.sumiu" });
  doc.visibilityState = "visible";
  b.beat();
  assert.equal(calls.length, 1);
  b.stop();
});

test("a touch asks for full screen until the browser gives it", () => {
  const { doc, nav } = fakeDoc();
  const a = keepAwake(doc, nav);
  doc.fire("pointerup");
  assert.equal(doc.documentElement.asked, 1);
  doc.fullscreenElement = {};
  doc.fire("pointerup");
  assert.equal(doc.documentElement.asked, 1);
  a.stop();
});
