// The phone's Rooms tab (A202): its own view, mapped from the tablet's choice on the same panel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { phoneRoomsView } = await import(LIB + "phone.js");

test("A202: the tablet's room views map to the phone's own", () => {
  assert.equal(phoneRoomsView({ roomsView: "cards" }), "grid");
  assert.equal(phoneRoomsView({ roomsView: "rows" }), "list");
  assert.equal(phoneRoomsView({ roomsView: "fit" }), "compact");
  for (const v of ["list", "grid", "compact"]) assert.equal(phoneRoomsView({ roomsView: v }), v);
  assert.equal(phoneRoomsView({}), "list");
  assert.equal(phoneRoomsView({ roomsGrid: true }), "grid");
  assert.equal(phoneRoomsView({ roomsView: "nonsense" }), "list");
  assert.equal(phoneRoomsView(undefined), "list");
});
