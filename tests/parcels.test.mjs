// Parcels from the parcel integrations: the aggregator wins, delivered ones drop out, the next one first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB, fakeHass } from "./fake.mjs";

const { parcelSensors, incomingParcels, deliveredParcels, parcelChipText, hasParcels, parcelWhen, safeUrl, trackerParcel, trackerSensors, parcelsHaveOwners, onlyMine, shownParcels } = await import(LIB + "parcels.js");

const p = (carrier, barcode, status, from, extra = {}) => ({ carrier, barcode, status, planned_from: from, planned_to: from, delivered: status === "delivered", ...extra });

test("the aggregator's list wins over each carrier's own", () => {
  const hass = fakeHass({ states: {
    "sensor.dhl_incoming_parcels": { state: "1", attributes: { parcels: [p("DHL", "1", "in_transit", "2026-11-13T10:00:00Z")] } },
    "sensor.parcel_aggregator_incoming_parcels": { state: "1", attributes: { parcels: [p("DHL", "1", "in_transit", "2026-11-13T10:00:00Z")] } },
    "sensor.outside_temperature": "4",
  } });
  assert.deepEqual(parcelSensors(hass), ["sensor.parcel_aggregator_incoming_parcels"]);
});

test("delivered parcels drop out, twins count once, the next one comes first", () => {
  const hass = fakeHass({ states: {
    "sensor.dhl_incoming_parcels": { state: "3", attributes: { parcels: [
      p("DHL", "a", "in_transit", "2026-11-15T10:00:00Z"), p("DHL", "b", "delivered", "2026-11-10T10:00:00Z"), p("DHL", "c", "registered", null)] } },
    "sensor.gls_incoming_parcels": { state: "2", attributes: { parcels: [p("GLS", "d", "out_for_delivery", "2026-11-12T08:00:00Z"), p("GLS", "d", "out_for_delivery", "2026-11-12T08:00:00Z")] } },
  } });
  assert.deepEqual(incomingParcels(hass).map((x) => x.barcode), ["d", "a", "c"]);
});

test("today and tomorrow say so, no date says nothing", () => {
  const hass = fakeHass();
  const now = new Date(2026, 10, 12, 9, 0);
  assert.match(parcelWhen(hass, { planned_from: new Date(2026, 10, 12, 14).toISOString(), planned_to: new Date(2026, 10, 12, 16).toISOString() }, now), /^Today 14:00–16:00$/);
  assert.equal(parcelWhen(hass, { planned_from: new Date(2026, 10, 13).toISOString() }, now), "Tomorrow");
  assert.equal(parcelWhen(hass, {}, now), "");
});

test("delivered in the last two days, and what the chip says", () => {
  const now = new Date(2026, 10, 12, 9, 0);
  const hass = fakeHass({ states: {
    "sensor.parcel_aggregator_delivered_parcels": { state: "2", attributes: { parcels: [
      { carrier: "DHL", barcode: "x", status: "delivered", delivered: true, delivered_at: new Date(2026, 10, 11, 15).toISOString() },
      { carrier: "DHL", barcode: "y", status: "delivered", delivered: true, delivered_at: new Date(2026, 10, 1, 15).toISOString() }] } },
  } });
  assert.equal(hasParcels(hass), true);
  const done = deliveredParcels(hass, now.getTime());
  assert.deepEqual(done.map((p) => p.barcode), ["x"], "older than two days drops out");
  assert.equal(parcelChipText(hass, [], done, now), "1 delivered");
  const one = [{ carrier: "GLS", status: "in_transit", planned_from: new Date(2026, 10, 13).toISOString() }];
  assert.equal(parcelChipText(hass, one, done, now), "Tomorrow");
  assert.equal(parcelChipText(hass, [...one, ...one], done, now), "2 on the way");
  assert.equal(parcelChipText(hass, [], [], now), "");
  assert.equal(hasParcels(fakeHass()), false);
});

test("sensors in another language are found by the integration's own key, pickup lists are not", () => {
  const list = { state: "1", attributes: { parcels: [p("DHL", "1", "in_transit", "2026-11-13T10:00:00Z")] } };
  const hass = fakeHass({
    states: {
      "sensor.dhl_eingehende_pakete": list,
      "sensor.dhl_zugestellte_pakete": list,
      "sensor.dhl_abholbereit": list,
      "sensor.paket_sammler_eingehende_pakete": list,
      "sensor.paket_sammler_unterwegs_zur_abholstelle": list,
    },
    entities: {
      "sensor.dhl_eingehende_pakete": { platform: "dhl", translation_key: "incoming_parcels" },
      "sensor.dhl_zugestellte_pakete": { platform: "dhl", translation_key: "delivered_parcels" },
      "sensor.dhl_abholbereit": { platform: "dhl", translation_key: "awaiting_pickup" },
    },
  });
  assert.deepEqual(parcelSensors(hass), ["sensor.dhl_eingehende_pakete"]);
  assert.deepEqual(parcelSensors(hass, "delivered"), ["sensor.dhl_zugestellte_pakete"]);
  hass.entities["sensor.paket_sammler_eingehende_pakete"] = { entity_id: "x", platform: "parcel_aggregator", translation_key: "incoming" };
  hass.entities["sensor.paket_sammler_unterwegs_zur_abholstelle"] = { entity_id: "x", platform: "parcel_aggregator", translation_key: "en_route_to_pickup_point" };
  assert.deepEqual(parcelSensors(hass), ["sensor.paket_sammler_eingehende_pakete"], "the aggregator still wins");
});

test("only http and https tracking addresses become a link", () => {
  assert.equal(safeUrl("https://www.dhl.de/track?id=1"), "https://www.dhl.de/track?id=1");
  assert.equal(safeUrl("http://192.168.1.5/track"), "http://192.168.1.5/track");
  assert.equal(safeUrl("HTTPS://example.com/x"), "HTTPS://example.com/x", "the scheme is read case-insensitively");
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(safeUrl("file:///etc/passwd"), null);
  assert.equal(safeUrl("/track/1"), null, "a relative address has no scheme we can check");
  assert.equal(safeUrl("not an address"), null);
  assert.equal(safeUrl(""), null);
  assert.equal(safeUrl(undefined), null);
  assert.equal(safeUrl(null), null);
  assert.equal(safeUrl({ toString: () => "https://example.com" }), null, "only strings count");
});

// Paket Tracker (parcel_tracker): one sensor per parcel, the status is the state.
const pt = (number, state, attrs = {}) => ({ state, attributes: { carrier: "dhl", carrier_name: "DHL", number, name: `Order ${number}`, eta_date: null, eta_latest: null,
  eta_from: null, eta_to: null, delivered_at: null, tracking_url: `https://track.example/${number}`, gift: false, outgoing: false, owner: null, ...attrs } });
const ptReg = (ids, key = "parcel") => Object.fromEntries(ids.map((id) => [id, { platform: "parcel_tracker", translation_key: key }]));

test("Paket Tracker: a sensor per parcel maps onto the parcel fields, statuses included", () => {
  assert.deepEqual(trackerParcel(pt("1", "pre_transit", { eta_from: "2026-12-01T10:00:00+01:00", eta_to: "2026-12-01T14:00:00+01:00", owner: "person.anna" })), {
    carrier: "DHL", barcode: "1", sender: "Order 1", status: "registered", delivered: false, planned_from: "2026-12-01T10:00:00+01:00",
    planned_to: "2026-12-01T14:00:00+01:00", delivered_at: null, url: "https://track.example/1", owner: "person.anna" });
  const status = (s) => trackerParcel(pt("1", s))?.status;
  assert.deepEqual(["pre_transit", "in_transit", "at_delivery_depot", "out_for_delivery", "awaiting_pickup", "delivered", "exception", "unknown"].map(status),
    ["registered", "in_transit", "in_transit", "out_for_delivery", "at_pickup_point", "delivered", "problem", "unknown"]);
  assert.equal(trackerParcel(pt("1", "cancelled")), null, "cancelled ones drop out");
  assert.equal(trackerParcel(pt("1", "in_transit", { outgoing: true })), null, "sent ones drop out");
  assert.equal(trackerParcel(pt("1", "unavailable")), null);
  // A day without a time is that day here, not midnight in UTC; a gift has no tracking address.
  const d = trackerParcel(pt("2", "in_transit", { eta_date: "2026-12-03", tracking_url: null, gift: true }));
  assert.equal(new Date(d.planned_from).getDate(), 3);
  assert.equal(d.url, null);
  assert.equal(parcelWhen(fakeHass(), d, new Date(2026, 11, 2, 9)), "Tomorrow");
});

test("Paket Tracker: parcels in the chip, delivered ones of the last two days, others' summaries left alone", () => {
  const now = new Date(2026, 10, 30, 12);
  const ids = ["sensor.paket_1", "sensor.paket_2", "sensor.paket_3", "sensor.paket_4", "sensor.paket_5", "sensor.paket_6"];
  const hass = fakeHass({
    states: {
      "sensor.paket_1": pt("1", "out_for_delivery", { eta_from: new Date(2026, 10, 30, 14).toISOString(), eta_to: new Date(2026, 10, 30, 16).toISOString() }),
      "sensor.paket_2": pt("2", "in_transit", { eta_date: "2026-12-02" }),
      "sensor.paket_3": pt("3", "cancelled"),
      "sensor.paket_4": pt("4", "in_transit", { outgoing: true }),
      "sensor.paket_5": pt("5", "delivered", { delivered_at: new Date(2026, 10, 29, 11).toISOString() }),
      "sensor.paket_6": pt("6", "delivered", { delivered_at: new Date(2026, 10, 20, 11).toISOString() }),
      "sensor.pakete_heute": { state: "1", attributes: { parcels: [{ number: "1" }] } },
    },
    entities: { ...ptReg(ids), ...ptReg(["sensor.pakete_heute"], "today") },
  });
  assert.deepEqual(trackerSensors(hass), ids);
  assert.equal(hasParcels(hass), true);
  assert.deepEqual(incomingParcels(hass).map((p) => p.barcode), ["1", "2"]);
  assert.deepEqual(deliveredParcels(hass, now.getTime()).map((p) => p.barcode), ["5"]);
  assert.equal(parcelChipText(hass, incomingParcels(hass), [], now), "2 on the way");
  // With no parcel right now the integration still counts, so the chip is there once one comes.
  assert.equal(hasParcels(fakeHass({ entities: ptReg(["sensor.pakete_heute"], "today") })), true);
  // Another integration's list keeps working next to it, and a same-named sensor of another platform is no parcel.
  const both = fakeHass({
    states: { "sensor.paket_1": pt("1", "in_transit"), "sensor.paket_9": pt("9", "in_transit"),
      "sensor.dhl_incoming_parcels": { state: "1", attributes: { parcels: [p("GLS", "x", "in_transit", "2026-12-05T10:00:00Z")] } } },
    entities: { ...ptReg(["sensor.paket_1"]), "sensor.paket_9": { platform: "template" } },
  });
  assert.deepEqual(incomingParcels(both).map((x) => x.barcode).sort(), ["1", "x"]);
});

test("Paket Tracker: Only mine shows your own parcels and the ones for everybody", () => {
  const states = {
    "sensor.paket_1": pt("1", "in_transit", { owner: "person.anna" }),
    "sensor.paket_2": pt("2", "in_transit", { owner: "person.ben" }),
    "sensor.paket_3": pt("3", "in_transit", { owner: null }),
    "person.anna": { state: "home", attributes: { user_id: "u-anna" } },
    "person.ben": { state: "home", attributes: { user_id: "u-ben" } },
  };
  const entities = ptReg(["sensor.paket_1", "sensor.paket_2", "sensor.paket_3"]);
  const hass = fakeHass({ states, entities });
  assert.equal(parcelsHaveOwners(hass), true);
  hass.user = { id: "u-anna" };
  const all = incomingParcels(hass);
  assert.deepEqual(onlyMine(hass, all).map((p) => p.barcode).sort(), ["1", "3"]);
  assert.deepEqual(shownParcels({ hass, prefs: { parcelsMine: true } }, all).map((p) => p.barcode).sort(), ["1", "3"]);
  assert.equal(shownParcels({ hass, prefs: {} }, all).length, 3, "off: everything");
  hass.user = { id: "u-nobody" };
  assert.equal(onlyMine(hass, all).length, 3, "no person linked to the user: all of them");
  // Without a parcel that says whom it belongs to, the choice isn't offered.
  const plain = fakeHass({ states: { "sensor.dhl_incoming_parcels": { state: "1", attributes: { parcels: [p("DHL", "1", "in_transit", null)] } } } });
  assert.equal(parcelsHaveOwners(plain), false);
});

// --- A parcel that comes today: edge and blink on the chip (parcelMark) ----------------------------
test("a parcel comes today when its planned day is today or it is out for delivery", async () => {
  const { comesToday } = await import(LIB + "parcels.js");
  const now = new Date(2026, 11, 16, 9, 0);
  const at = (d, h) => new Date(2026, 11, d, h).toISOString();
  assert.equal(comesToday({ status: "in_transit", planned_from: at(16, 14), planned_to: at(16, 16) }, now), true);
  assert.equal(comesToday({ status: "in_transit", planned_to: at(16, 18) }, now), true, "only an end of the window");
  assert.equal(comesToday({ status: "in_transit", planned_from: at(17, 10) }, now), false, "tomorrow");
  assert.equal(comesToday({ status: "in_transit", planned_from: at(15, 10) }, now), false, "yesterday's window, still on its way");
  assert.equal(comesToday({ status: "out_for_delivery" }, now), true, "out for delivery without a date");
  assert.equal(comesToday({ status: "registered" }, now), false, "no date at all");
  assert.equal(comesToday({ status: "in_transit", planned_from: "nonsense" }, now), false);
  assert.equal(comesToday(null, now), false);
});

test("parcelMark belongs to the house, like the waste chip's mark", async () => {
  const { HOUSE_KEYS } = await import(LIB + "store.js");
  assert.ok(HOUSE_KEYS.includes("parcelMark"));
});
