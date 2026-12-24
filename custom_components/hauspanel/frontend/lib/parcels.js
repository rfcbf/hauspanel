// Parcels on the way, from the parcel integrations (one per carrier, or their aggregator): sensors with a `parcels` list.
import { h, icon, formatTime, formatDate } from "./util.js";
import { t } from "./i18n.js";
import { openSheet } from "./dialogs.js";

const STATUSES = new Set(["registered", "in_transit", "out_for_delivery", "at_pickup_point", "returning", "problem", "unknown"]);

const AGGREGATOR = "parcel_aggregator";
const isAggregator = (hass, id) => hass.entities?.[id]?.platform === AGGREGATOR || id.startsWith(`sensor.${AGGREGATOR}_`);

/** Whether a sensor lists the parcels of one kind. Goes by the integration's own key, so renamed or translated sensors count too;
 *  the entity id is only the fallback when the registry doesn't say. Pickup and outgoing lists are left out. */
function isParcelSensor(hass, id, kind) {
  const key = hass.entities?.[id]?.translation_key;
  if (key) return key === `${kind}_parcels` || (key === kind && isAggregator(hass, id));
  return id.endsWith(`_${kind}_parcels`) || (isAggregator(hass, id) && id.endsWith(`_${kind}`));
}

/** Sensors that list parcels ("incoming" or "delivered"): the aggregator's if there is one, otherwise each carrier's own. */
export function parcelSensors(hass, kind = "incoming") {
  const ids = Object.keys(hass.states).filter((id) => id.startsWith("sensor.") && Array.isArray(hass.states[id].attributes.parcels)
    && isParcelSensor(hass, id, kind));
  const agg = ids.filter((id) => isAggregator(hass, id));
  return agg.length ? agg : ids;
}

// Paket Tracker (parcel_tracker): one sensor per parcel instead of a list, the status is the state.
const TRACKER = "parcel_tracker";
const TRACKER_STATUS = { pre_transit: "registered", in_transit: "in_transit", at_delivery_depot: "in_transit", out_for_delivery: "out_for_delivery",
  awaiting_pickup: "at_pickup_point", delivered: "delivered", exception: "problem", unknown: "unknown" };

/** The parcel sensors of Paket Tracker, by platform and the integration's own key (its summary sensors have other keys). */
export const trackerSensors = (hass) => Object.keys(hass.states).filter((id) => id.startsWith("sensor.")
  && hass.entities?.[id]?.platform === TRACKER && hass.entities[id].translation_key === "parcel");

// "2026-12-01" is a day, not midnight in UTC: read it as the start of that day here.
const day = (v) => {
  if (typeof v !== "string" || !v) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).toISOString() : v;
};

/** One Paket Tracker sensor as a parcel like the list integrations give, or null for sent, cancelled and vanished ones. */
export function trackerParcel(st) {
  const a = st?.attributes || {};
  const status = TRACKER_STATUS[st?.state];
  if (!status || a.outgoing === true) return null;
  return {
    carrier: a.carrier_name || a.carrier || null,
    barcode: a.number || null,
    sender: a.name || null,
    status,
    delivered: status === "delivered",
    planned_from: a.eta_from || day(a.eta_date),
    planned_to: a.eta_to || day(a.eta_latest || a.eta_date),
    delivered_at: status === "delivered" ? a.delivered_at || st.last_changed || null : null,
    url: a.tracking_url || null,
    owner: a.owner ?? null,
  };
}

const trackerParcels = (hass) => trackerSensors(hass).map((id) => trackerParcel(hass.states[id])).filter(Boolean);

const when = (p) => Date.parse(p.planned_from || p.planned_to || "") || Infinity;
const keyOf = (p) => `${p.carrier || ""}|${p.barcode || JSON.stringify(p)}`;

/** Parcels still on their way, the next one first; the same parcel from two sensors counts once. */
export function incomingParcels(hass) {
  const seen = new Set();
  const out = [];
  const lists = [...parcelSensors(hass).map((id) => hass.states[id].attributes.parcels || []), trackerParcels(hass)];
  for (const list of lists) {
    for (const p of list) {
      if (!p || typeof p !== "object" || p.delivered || p.status === "delivered") continue;
      const key = keyOf(p);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
    }
  }
  return out.sort((a, b) => when(a) - when(b));
}

/** Parcels delivered in the last two days, the newest first. */
export function deliveredParcels(hass, now = Date.now()) {
  const seen = new Set();
  const out = [];
  const lists = [...parcelSensors(hass, "delivered").map((id) => hass.states[id].attributes.parcels || []), trackerParcels(hass).filter((p) => p.delivered)];
  for (const list of lists) {
    for (const p of list) {
      if (!p || typeof p !== "object") continue;
      const at = Date.parse(p.delivered_at || p.planned_to || p.planned_from || "");
      if (Number.isFinite(at) && now - at > 2 * 86400e3) continue;
      if (seen.has(keyOf(p))) continue;
      seen.add(keyOf(p));
      out.push(p);
    }
  }
  const at = (p) => Date.parse(p.delivered_at || "") || 0;
  return out.sort((a, b) => at(b) - at(a));
}

/** Whether any parcel integration is there at all. */
export const hasParcels = (hass) => parcelSensors(hass).length > 0 || parcelSensors(hass, "delivered").length > 0
  || Object.values(hass.entities || {}).some((e) => e?.platform === TRACKER);

/** Whether "Only mine" makes sense: some parcel says whom it belongs to (Paket Tracker does). */
export const parcelsHaveOwners = (hass) => trackerSensors(hass).some((id) => "owner" in (hass.states[id].attributes || {}));

/** "Only mine": the parcels of the signed-in user's person plus the ones for everybody; all of them when no person is linked to the user. */
export function onlyMine(hass, parcels) {
  const uid = hass.user?.id;
  const me = uid && Object.keys(hass.states).filter((id) => id.startsWith("person.") && hass.states[id].attributes?.user_id === uid);
  if (!me?.length) return parcels;
  return parcels.filter((p) => !p.owner || me.includes(p.owner));
}

/** The parcels to show for this user: all of them, or only theirs when they chose so. */
export const shownParcels = (ctx, list) => (ctx.prefs?.parcelsMine ? onlyMine(ctx.hass, list) : list);

/** The chip's line: the next parcel when only one comes, else how many; delivered ones when nothing comes. */
export function parcelChipText(hass, incoming, delivered, now = new Date()) {
  if (incoming.length === 1) return parcelWhen(hass, incoming[0], now) || statusText(incoming[0]);
  if (incoming.length) return t("parcels_n_on_way", { n: incoming.length });
  if (delivered.length) return t("parcels_n_delivered", { n: delivered.length });
  return "";
}

/**
 * Whether a parcel comes today: its planned day is today, or it is out for delivery (which only ever
 * happens on the day). Drives the optional edge and blink on the chip (house setting parcelMark).
 */
export function comesToday(p, now = new Date()) {
  if (p?.status === "out_for_delivery") return true;
  const from = p?.planned_from ? new Date(p.planned_from) : null;
  const to = p?.planned_to ? new Date(p.planned_to) : null;
  const d = from && !Number.isNaN(+from) ? from : to && !Number.isNaN(+to) ? to : null;
  return !!d && d.toDateString() === new Date(now).toDateString();
}

/** "Today 14:00–16:00", "Fri 12 Dec", or nothing when the carrier hasn't said. */
export function parcelWhen(hass, p, now = new Date()) {
  const from = p.planned_from ? new Date(p.planned_from) : null;
  const to = p.planned_to ? new Date(p.planned_to) : null;
  const d = from && !Number.isNaN(+from) ? from : to && !Number.isNaN(+to) ? to : null;
  if (!d) return "";
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86400000);
  const date = diff === 0 ? t("parcel_today") : diff === 1 ? t("parcel_tomorrow") : formatDate(hass, d, { weekday: "short", day: "numeric", month: "short" });
  const timed = from && to && !Number.isNaN(+from) && !Number.isNaN(+to) && (from.getHours() || from.getMinutes() || to.getHours() || to.getMinutes());
  return timed ? `${date} ${formatTime(hass, from)}–${formatTime(hass, to)}` : date;
}

const statusText = (p) => t(`parcel_${STATUSES.has(p.status) ? p.status : "unknown"}`);

const ICONS = { out_for_delivery: "mdi:truck-delivery-outline", at_pickup_point: "mdi:store-marker-outline", problem: "mdi:alert-circle-outline", returning: "mdi:keyboard-return", delivered: "mdi:package-variant-closed-check" };

/** A tracking address we are willing to open: only http and https, so a `javascript:` or `data:` address from a sensor stays text. */
export function safeUrl(u) {
  if (typeof u !== "string") return null;
  try {
    const { protocol } = new URL(u);
    return protocol === "http:" || protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

/** One parcel as a row: sender (or carrier), then carrier, status and when; a tap opens the tracking page. */
function parcelRow(hass, p, delivered = false) {
  const status = delivered ? "delivered" : p.status;
  const url = safeUrl(p.url);
  const sub = [p.sender && p.carrier ? p.carrier : null, delivered ? t("parcel_delivered") : statusText(p), delivered ? null : parcelWhen(hass, p)].filter(Boolean).join(" · ");
  return h(url ? "a" : "div", { class: `hp-qrow hp-parcel-row ${status || ""}`, ...(url ? { href: url, target: "_blank", rel: "noopener noreferrer" } : {}) },
    h("span", { class: "hp-qrow-ic" }, icon(ICONS[status] || "mdi:package-variant-closed")),
    h("div", { class: "hp-qrow-text" }, h("b", {}, p.sender || p.carrier || t("parcels")), h("small", {}, sub)),
    url ? icon("mdi:open-in-new", "hp-hint-go") : null);
}

/** The popup behind the Parcels chip: what is coming, then what came in the last two days. */
export function openParcels(ctx) {
  const sheet = openSheet(ctx, { title: t("parcels"), cls: "qsheet parcels" });
  const draw = () => {
    const hass = ctx.hass;
    const coming = shownParcels(ctx, incomingParcels(hass));
    const done = shownParcels(ctx, deliveredParcels(hass));
    sheet.body.replaceChildren(
      coming.length ? h("div", { class: "hp-qlist" }, ...coming.map((p) => parcelRow(hass, p))) : h("div", { class: "hp-qempty" }, t("parcels_none")),
      // replaceChildren turns null into the text "null", so the delivered part is only spread in when there is one
      ...(done.length ? [h("div", { class: "hp-label hp-parcels-label" }, t("parcels_recent")),
        h("div", { class: "hp-qlist" }, ...done.map((p) => parcelRow(hass, p, true)))] : []));
  };
  draw();
}
