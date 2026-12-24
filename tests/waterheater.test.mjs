// Water heaters (A292) and the Media page's room labels (A285).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { waterInfo, waterStep, waterText } = await import(LIB + "waterheater.js");
const wh = (state, attributes) => ({ entity_id: "water_heater.tank", state, attributes });

test("A292: target, limits, step and modes of a water heater (#205)", () => {
  const i = waterInfo(wh("eco", { supported_features: 15, current_temperature: 48.5, temperature: 55, min_temp: 35, max_temp: 60, target_temp_step: 0.5, operation_list: ["off", "eco", "boost"], operation_mode: "eco" }));
  assert.deepEqual([i.on, i.now, i.target, i.min, i.max, i.step, i.modes, i.mode, i.onOff], [true, 48.5, 55, 35, 60, 0.5, ["eco", "boost"], "eco", true]);
  assert.equal(waterStep(i, 55, 1), 55.5);
  assert.equal(waterStep(i, 60, 1), 60, "never over the limit");
  assert.equal(waterStep(i, 35.2, -1), 35);
  const plain = waterInfo(wh("off", { supported_features: 2, operation_list: ["off", "eco"], temperature: 50 }));
  assert.deepEqual([plain.on, plain.canSet, plain.target, plain.modes, plain.onOff], [false, false, null, ["off", "eco"], false]);
  assert.equal(waterInfo(undefined).gone, true);
  assert.equal(waterInfo(wh("unavailable", { supported_features: 1 })).canSet, false);
});

test("A292: the tile says the water's temperature", () => {
  const hass = fakeHass({});
  assert.equal(waterText(hass, wh("eco", { supported_features: 1, current_temperature: 52, temperature: 55 })), "52° → 55°");
  assert.match(waterText(hass, wh("off", { supported_features: 1, current_temperature: 48, temperature: 55 })), / · 48°$/);
});

test("A285: players of the same name are told apart by their room (#197)", async () => {
  const { playerLabels } = await import(LIB + "players.js");
  const st = (n) => ({ state: "idle", attributes: { friendly_name: n } });
  const hass = fakeHass({ states: { "media_player.a": st("Speaker"), "media_player.b": st("speaker"), "media_player.c": st("TV"), "media_player.d": st("Office radio"), "media_player.e": st("Loose") } });
  const rooms = { "media_player.a": "Kitchen", "media_player.b": "Bath", "media_player.c": "Living Room", "media_player.d": "Office" };
  assert.deepEqual(playerLabels(hass, Object.keys(hass.states), (id) => rooms[id]).map((x) => [x.label, x.room]),
    [["Kitchen · Speaker", ""], ["Bath · speaker", ""], ["TV", "Living Room"], ["Office radio", ""], ["Loose", ""]]);
});
