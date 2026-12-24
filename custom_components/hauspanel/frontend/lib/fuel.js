// Fuel prices from the Tankerkönig integration (#68): a status chip with the cheapest price of the
// fuel picked, and a popup with every station, its prices and whether it is open.
// Found through the entity registry, not by name (checked against homeassistant/components/tankerkoenig):
// one device per station, a price sensor per fuel with translation_key "e5", "e10" or "diesel" (in €),
// and a binary sensor with translation_key "status" (device class opening, on = open).
import { h, icon, formatNumber } from "./util.js";
import { t } from "./i18n.js";
import { openSheet } from "./dialogs.js";

export const FUEL_KINDS = ["e5", "e10", "diesel"];
export const FUEL_LABEL = { e5: "Super E5", e10: "Super E10", diesel: "Diesel" };
/** Short names, for a chip that has to fit two or three prices side by side (#68). */
export const FUEL_SHORT = { e5: "E5", e10: "E10", diesel: "D" };
const PLATFORM = "tankerkoenig";

/** The stations: [{ dev, name, prices: { e5, e10, diesel } (entity ids), open (entity id or null) }], by name. */
export function fuelStations(hass) {
  const by = new Map();
  for (const e of Object.values(hass.entities || {})) {
    if (e.platform !== PLATFORM || !e.device_id || e.disabled_by) continue;
    const st = by.get(e.device_id) || { dev: e.device_id, name: "", prices: {}, open: null };
    if (e.entity_id.startsWith("sensor.") && FUEL_KINDS.includes(e.translation_key)) st.prices[e.translation_key] = e.entity_id;
    else if (e.entity_id.startsWith("binary_sensor.") && e.translation_key === "status") st.open = e.entity_id;
    by.set(e.device_id, st);
  }
  return [...by.values()].filter((s) => Object.keys(s.prices).length).map((s) => {
    const d = hass.devices?.[s.dev];
    return { ...s, name: d?.name_by_user || d?.name || s.dev };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** The settings: which fuel (house setting fuel.kind, E10 by default) and which stations (fuel.stations, missing = all). */
export function fuelPrefs(s) {
  const f = s?.fuel || {};
  // One fuel used to be `kind`. Several are `kinds`, in the order of FUEL_KINDS so the chip reads the
  // same everywhere; an old `kind` counts as a list of one, so a panel set up before is unchanged (#68).
  const picked = new Set((Array.isArray(f.kinds) ? f.kinds : []).filter((k) => FUEL_KINDS.includes(k)));
  const kinds = picked.size ? FUEL_KINDS.filter((k) => picked.has(k)) : [FUEL_KINDS.includes(f.kind) ? f.kind : "e10"];
  return { kinds, kind: kinds[0], stations: Array.isArray(f.stations) && f.stations.length ? f.stations : null, chip: f.chip === "price" ? "price" : "station" };
}

/** The stations picked in the settings. */
export const pickedStations = (hass, prefs) => fuelStations(hass).filter((s) => !prefs.stations || prefs.stations.includes(s.dev));

/** A price as a number, or null (unavailable, unknown, missing). */
export function fuelPrice(hass, id) {
  const v = Number(hass.states[id]?.state);
  return id && hass.states[id] && Number.isFinite(v) && v > 0 ? v : null;
}

/** Open: its status sensor is on; without one it counts as open, unavailable as closed. */
export const stationOpen = (hass, s) => (s.open ? hass.states[s.open]?.state === "on" : true);

/** The cheapest open station for a fuel: { dev, name, price } or null. */
export function cheapestFuel(hass, stations, kind) {
  let best = null;
  for (const s of stations) {
    if (!stationOpen(hass, s)) continue;
    const p = fuelPrice(hass, s.prices[kind]);
    if (p != null && (!best || p < best.price)) best = { dev: s.dev, name: s.name, price: p };
  }
  return best;
}

/** The cheapest open station for each of these fuels: { [kind]: { dev, name, price } | null } (#68). */
export function cheapestByKind(hass, stations, kinds) {
  const out = {};
  for (const k of kinds || []) out[k] = cheapestFuel(hass, stations, k);
  return out;
}

export const priceText = (hass, v) => (v == null ? "–" : `${formatNumber(hass, v, 3)} €`);

/** The chip: the cheapest price and where, or that none is open. */
export function fuelChipText(hass, prefs) {
  const stations = pickedStations(hass, prefs);
  const kinds = prefs.kinds?.length ? prefs.kinds : [prefs.kind];
  // One fuel: the price and where, or just the price if the settings say so (#201).
  if (kinds.length === 1) {
    const best = cheapestFuel(hass, stations, kinds[0]);
    if (best && prefs.chip === "price") return priceText(hass, best.price);
    return best ? `${priceText(hass, best.price)} · ${best.name}` : t("fuel_none_open");
  }
  // Several: the station name would not fit next to two or three prices, so each fuel is named short
  // and the cheapest open price follows it. A fuel nobody sells right now is left out (#68).
  const best = cheapestByKind(hass, stations, kinds);
  const parts = kinds.filter((k) => best[k]).map((k) => `${FUEL_SHORT[k]} ${priceText(hass, best[k].price)}`);
  return parts.length ? parts.join(" · ") : t("fuel_none_open");
}

/** The popup: every picked station with its prices, closed ones dimmed, the cheapest lit. Live. */
export function openFuel(ctx) {
  const prefs = fuelPrefs(ctx.settings.s);
  const sheet = openSheet(ctx, { title: t("fuel"), subtitle: prefs.kinds.map((k) => FUEL_LABEL[k]).join(" · "), cls: "qsheet fuel" });
  const list = h("div", { class: "hp-qlist" });
  sheet.body.append(list);
  const draw = (hs) => {
    const stations = pickedStations(hs, prefs);
    const best = cheapestByKind(hs, stations, prefs.kinds);
    // Open ones by the price of the first picked fuel, the closed ones after them.
    const key = (s) => [stationOpen(hs, s) ? 0 : 1, fuelPrice(hs, s.prices[prefs.kinds[0]]) ?? 99];
    const sorted = [...stations].sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
    list.replaceChildren(...(sorted.length ? sorted.map((s) => {
      const open = stationOpen(hs, s);
      // Every picked fuel stands out, and "cheapest" sits at the price it belongs to: with two fuels
      // one station can be cheapest for the one and dearest for the other (#68).
      const prices = FUEL_KINDS.filter((k) => s.prices[k]).map((k) => {
        const mine = prefs.kinds.includes(k);
        const won = mine && best[k]?.dev === s.dev;
        return h("span", { class: `hp-fuel-price ${mine ? "main" : ""} ${won ? "best" : ""}`, title: won ? t("fuel_cheapest") : null },
          h("small", {}, FUEL_LABEL[k]), h("b", {}, priceText(hs, fuelPrice(hs, s.prices[k]))));
      });
      const wins = prefs.kinds.filter((k) => best[k]?.dev === s.dev);
      return h("div", { class: `hp-qrow hp-fuel-row ${open ? "" : "off"} ${wins.length ? "best" : ""}` },
        h("span", { class: "hp-qrow-ic" }, icon("mdi:gas-station")),
        h("div", { class: "hp-qrow-text" }, h("b", {}, s.name),
          h("small", {}, wins.length
            ? `${t("fuel_cheapest")} ${wins.map((k) => FUEL_SHORT[k]).join(", ")} · ${t("fuel_open")}`
            : open ? t("fuel_open") : t("fuel_closed"))),
        h("div", { class: "hp-fuel-prices" }, ...prices));
    }) : [h("div", { class: "hp-muted small" }, t("none_found"))]));
  };
  draw(ctx.hass);
  sheet.updaters.push(draw);
  return sheet;
}
