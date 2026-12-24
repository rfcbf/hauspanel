// Requests with a token wait for a fresh connection (A273).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { mayAsk, connectionReady, whenReady, RECONNECT_GRACE_MS } = await import(LIB + "conn.js");

test("A273: ask only while connected and a moment after the connection is back", () => {
  assert.equal(mayAsk(true, RECONNECT_GRACE_MS + 1), true);
  assert.equal(mayAsk(true, 1000), false, "just back: the token may still be the old one");
  assert.equal(mayAsk(false, 1e9), false);
  assert.equal(mayAsk(undefined, 0), true, "no idea about the connection: ask as before");
});

test("A273: the ready event starts the grace time", () => {
  const on = {};
  const conn = { connected: true, addEventListener: (k, fn) => { on[k] = fn; } };
  assert.equal(connectionReady(Date.now(), conn), true);
  on.ready();
  assert.equal(connectionReady(Date.now(), conn), false);
  assert.equal(connectionReady(Date.now() + RECONNECT_GRACE_MS + 10, conn), true);
});

test("A273: waiting ends as soon as the connection may be used", async () => {
  let asked = 0;
  await whenReady(() => ++asked >= 3, 1);
  assert.equal(asked, 3);
});
