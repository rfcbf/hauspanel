// After a restart of Home Assistant (A166, #54): back to the dashboard once its panel is registered again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { restartStep } = await import(LIB + "restart.js");
const base = { want: "/hauspanel", back: false, path: "/hauspanel", left: null, rendered: false, settled: false, elapsed: 5000 };

test("A166: waits while the panel is missing, then goes back from Home Assistant's overview", () => {
  assert.equal(restartStep(base), "wait", "still starting");
  assert.equal(restartStep({ ...base, path: "/home/overview", left: "/home/overview" }), "wait", "sent to the overview, panel not there yet");
  assert.equal(restartStep({ ...base, back: true, path: "/home/overview", left: "/home/overview" }), "back");
  assert.equal(restartStep({ ...base, want: "/mobilepanel/home?x=1", back: true, path: "/home/overview", left: "/home/overview" }), "back");
});

test("A166: drawn again by Home Assistant itself, nothing to do; an empty page reloads once after a moment", () => {
  assert.equal(restartStep({ ...base, back: true, rendered: true }), "stop");
  assert.equal(restartStep({ ...base, back: true, rendered: false }), "wait", "give Home Assistant a moment");
  assert.equal(restartStep({ ...base, back: true, rendered: false, settled: true }), "reload");
  assert.equal(restartStep({ ...base, path: "/hauspanel/", back: true, rendered: true }), "stop", "a trailing slash is the same page");
});

test("A166: leaves alone who went elsewhere, who was not on the panel, and gives up after a while", () => {
  assert.equal(restartStep({ ...base, back: true, path: "/config/dashboard", left: "/home/overview" }), "stop", "moved on by hand");
  assert.equal(restartStep({ ...base, want: null, back: true, path: "/home/overview" }), "stop");
  assert.equal(restartStep({ ...base, elapsed: 16 * 60 * 1000 }), "stop");
});
