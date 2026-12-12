// The old /iphonepanel address as HA's default dashboard moves to /mobilepanel (#113).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { defaultPanelFixes, moveDefaultPanel, isStartPanel, panelPathOf } = await import(LIB + "defaultpanel.js");

test("only places that name the old address change; the system default only for an admin", () => {
  const from = "iphonepanel";
  assert.deepEqual(defaultPanelFixes({ user: "iphonepanel", system: "iphonepanel", local: "iphonepanel", from, isAdmin: true }), ["user", "system", "local"]);
  assert.deepEqual(defaultPanelFixes({ user: "iphonepanel", system: "iphonepanel", local: null, from, isAdmin: false }), ["user"]);
  assert.deepEqual(defaultPanelFixes({ user: "lovelace", system: "hauspanel", local: "map", from, isAdmin: true }), []);
  assert.deepEqual(defaultPanelFixes({ user: undefined, system: undefined, local: "iphonepanel", from, isAdmin: false }), ["local"]);
});

test("the user record keeps its other fields when the default moves", async () => {
  const calls = [];
  const data = { user: { default_panel: "iphonepanel", time_format: "24", language: "de" }, system: { default_panel: "lovelace" } };
  const hass = { user: { is_admin: true }, callWS: async (m) => {
    calls.push(m);
    const scope = m.type.includes("user") ? "user" : "system";
    if (m.type.startsWith("frontend/get_")) return { value: data[scope] };
    return null;
  } };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const fixes = await moveDefaultPanel(hass, "iphonepanel", "mobilepanel");
  assert.deepEqual(fixes, ["user"]);
  const set = calls.find((c) => c.type === "frontend/set_user_data");
  assert.deepEqual(set.value, { default_panel: "mobilepanel", time_format: "24", language: "de" });
  assert.ok(!calls.some((c) => c.type === "frontend/set_system_data"));
});

test("A227: the start page switch saves the MobilePanel's new address and knows both names", () => {
  assert.equal(panelPathOf("iphonepanel"), "mobilepanel");
  assert.equal(panelPathOf("hauspanel"), "hauspanel");
  assert.equal(panelPathOf("securitypanel"), "securitypanel");
  assert.equal(isStartPanel("mobilepanel", "iphonepanel"), true);
  assert.equal(isStartPanel("iphonepanel", "iphonepanel"), true);
  assert.equal(isStartPanel("hauspanel", "iphonepanel"), false);
  assert.equal(isStartPanel("hauspanel", "hauspanel"), true);
  assert.equal(isStartPanel("mobilepanel", "hauspanel"), false);
  assert.equal(isStartPanel(undefined, "hauspanel"), false);
  assert.equal(isStartPanel("securitypanel", "securitypanel"), true);
});
