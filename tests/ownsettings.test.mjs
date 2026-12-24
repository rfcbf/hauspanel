// Own settings after coming back (A289, #105) and Music Assistant's songs (A281, #140).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { Settings } = await import(LIB + "store.js");
const tick = () => new Promise((r) => setTimeout(r, 5));

const house = () => {
  const h = { push: null, answer: { settings: { look: { background: "ocean" } }, personal: true }, asked: 0 };
  h.hass = {
    callWS: async () => { h.asked++; if (!h.answer) throw new Error("not_loaded"); return h.answer; },
    connection: { subscribeMessage: async (cb) => { h.push = cb; return () => {}; }, addEventListener: () => {}, removeEventListener: () => {} },
  };
  return h;
};

test("A289: a message with the shared settings never replaces the own ones", async () => {
  const h = house();
  const s = new Settings(() => {});
  await s.load(h.hass);
  assert.deepEqual([s.personal, s.s.look.background], [true, "ocean"]);
  h.push({ settings: { look: { background: "ember" } }, personal: false });
  assert.equal(s.s.look.background, "ocean");
  await tick();
  assert.equal(h.asked, 2, "asked what counts");
  assert.equal(s.s.look.background, "ocean");
  h.push({ settings: { look: { background: "forest" } }, personal: true });
  assert.equal(s.s.look.background, "forest");
  h.push({ settings: { look: { background: "plum" } } });
  assert.equal(s.s.look.background, "plum", "an older backend doesn't say");
  s.disconnect();
});

test("A289: settings that could not be loaded are asked for again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = house();
  const good = h.answer;
  h.answer = null;
  const s = new Settings(() => {});
  await s.load(h.hass);
  assert.equal(s.s.look.background, "ember", "the built-in look");
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  t.mock.timers.tick(3000); await flush();
  assert.equal(s.s.look.background, "ember");
  h.answer = good;
  t.mock.timers.tick(3000); await flush();
  assert.deepEqual([s.personal, s.s.look.background], [true, "ocean"]);
  const n = h.asked;
  t.mock.timers.tick(9000); await flush();
  assert.equal(h.asked, n, "then it stops asking");
  s.disconnect();
});

test("A281: the songs of an opened playlist (#140)", async () => {
  const { browseTracks, canOpenTracks } = await import(LIB + "media.js");
  const c = (id, title, extra = {}) => ({ media_content_id: id, title, can_play: true, can_expand: false, ...extra });
  assert.deepEqual(browseTracks({ children: [c("a://track/1", "Band - Song - Live", { thumbnail: "/x.png" }), c("a://track/2", "Alone"), c("a://track/3", "Off", { can_play: false }), c("", "No id"), c("a://album/4", "Album", { can_expand: true })] }),
    [{ uri: "a://track/1", name: "Song - Live", artist: "Band", image: "/x.png" }, { uri: "a://track/2", name: "Alone", artist: "", image: null }]);
  assert.deepEqual(browseTracks(null), []);
  assert.deepEqual(["library://playlist/1", "spotify://album/x", "spotify://track/x", "library://artist/3"].map((uri) => canOpenTracks({ uri })), [true, true, false, false]);
});
