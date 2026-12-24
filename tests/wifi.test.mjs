// Guest Wi-Fi card (A301), tile pictures (A298), Assist (A294).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { wifiString, wifiInfo, qrMatrix } = await import(LIB + "wifi.js");
const { HOUSE_KEYS } = await import(LIB + "store.js");

test("A301: the text in the code, with everything escaped (#213)", () => {
  assert.equal(wifiString({ ssid: "Guests", pw: "abc123" }), "WIFI:T:WPA;S:Guests;P:abc123;;");
  assert.equal(wifiString({ ssid: 'A;B,"C":D\\E', pw: "x;y" }), 'WIFI:T:WPA;S:A\\;B\\,\\"C\\"\\:D\\\\E;P:x\\;y;;');
  assert.equal(wifiString({ ssid: "Old", sec: "WEP", pw: "k", hidden: true }), "WIFI:T:WEP;S:Old;P:k;H:true;;");
  assert.equal(wifiString({ ssid: "Free", sec: "nopass", pw: "ignored" }), "WIFI:T:nopass;S:Free;;");
});

test("A301: the password follows the helper; without one there is no code", () => {
  const hass = (v) => ({ states: { "input_text.pw": { state: v, attributes: {} } } });
  const cfg = { ssid: "Guests", sec: "WPA", pwEntity: "input_text.pw", pw: "old" };
  assert.equal(wifiInfo(hass("week1"), cfg).text, "WIFI:T:WPA;S:Guests;P:week1;;");
  assert.equal(wifiInfo(hass("week2"), cfg).pw, "week2");
  for (const v of ["unknown", "unavailable", ""]) assert.deepEqual([wifiInfo(hass(v), cfg).missing, wifiInfo(hass(v), cfg).text], [true, null]);
  assert.equal(wifiInfo(hass("x"), { ssid: "Free", sec: "nopass" }).missing, false);
  assert.equal(wifiInfo(hass("x"), { ssid: " " }), null);
  assert.equal(wifiInfo(hass("x"), null), null);
  for (const k of ["guestWifi", "tilePics", "vacPick"]) assert.ok(HOUSE_KEYS.includes(k), k);
});

test("A301: the encoder gives the reference's squares", async () => {
  // Made with the Python package qrcode: same text, level M, mask 3, byte mode.
  const ref = {text: "WIFI:T:WPA;S:Guests;P:abc123;;", mask: 3, rows: ["11111110110111110011101111111", "10000010110011001100101000001", "10111010011000001010001011101", "10111010111010110101101011101", "10111010000000101101101011101", "10000010000111011101001000001", "11111110101010101010101111111", "00000000111110011100100000000", "10110111000111010111101001011", "10011101001101110010101010110", "01110011101101001000001011110", "11100001110000001010000001000", "10001110101010110111100111100", "11101100110010101111100000000", "10010010100101011001111111111", "00111100001000101001001001000", "00101010011100111000010011101", "00111000001110101010110000001", "10101011101011111110000110000", "00100101000101100100010100111", "01110011011101101101111110111", "00000000100010011001100010100", "11111110110010110001101010010", "10000010111001110010100010000", "10111010011000000110111111001", "10111010100001000011010101110", "10111010110000000101000100101", "10000010011111000001100011010", "11111110111001011001110101110"]};
  const qr = qrMatrix(ref.text, { mask: ref.mask, boost: false });
  assert.equal(qr.size, ref.rows.length);
  assert.deepEqual(ref.rows.map((_, y) => ref.rows.map((__, x) => (qr.getModule(x, y) ? "1" : "0")).join("")), ref.rows);
});

test("A298: a tile's picture, written, read and drawn (#209)", async () => {
  const { tilePicOf, tilePicStyle, setTilePic } = await import(LIB + "look.js");
  const id = "0123456789abcdef0123456789abcdef";
  const s = {};
  setTilePic(s, "light.a", { id, fit: "contain", dim: 40 });
  setTilePic(s, "lnk:x", { id, dim: 500 });
  assert.deepEqual(tilePicOf(s, "light.a"), { id, fit: "contain", dim: 40 });
  assert.deepEqual(tilePicOf(s, "lnk:x"), { id, fit: "cover", dim: 70 });
  const st = tilePicStyle(tilePicOf(s, "light.a"));
  assert.equal(st.backgroundSize, "100% 100%, contain");
  assert.match(st.backgroundImage, /rgba\(0,0,0,0\.40\), rgba\(0,0,0,0\.65\).*\/api\/image\/serve\/0123456789abcdef0123456789abcdef\/512x512/);
  setTilePic(s, "light.a", null);
  setTilePic(s, "lnk:x", null);
  assert.equal(s.tilePics, null);
  assert.equal(tilePicOf({ tilePics: { a: { id: "../evil" } } }, "a"), null);
});

test("A294: what Assist said, its agent, and the app's own Assist (#207)", async () => {
  const { assistAnswer, preferredAgent, appAssist } = await import(LIB + "assist.js");
  assert.equal(assistAnswer({ response: { speech: { plain: { speech: " Turned on the light " } } } }), "Turned on the light");
  assert.equal(assistAnswer({ response: { speech: {} } }), "");
  assert.equal(assistAnswer(null), "");
  assert.deepEqual(preferredAgent({ preferred_pipeline: "b", pipelines: [{ id: "a", conversation_engine: "x" }, { id: "b", conversation_engine: "conversation.ai", conversation_language: "de" }] }), { agent_id: "conversation.ai", language: "de" });
  assert.deepEqual(preferredAgent({ preferred_pipeline: "z", pipelines: [] }), {});
  assert.equal(appAssist({ auth: {} }), null);
  assert.equal(appAssist({ auth: { external: { config: { hasAssist: true } } } }).type, "assist/show");
});
