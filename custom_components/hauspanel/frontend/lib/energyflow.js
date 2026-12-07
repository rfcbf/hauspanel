// Energy popup: power flowing from the grid and the solar roof into the house as moving dots,
// today's use and cost, and the devices that draw the most right now.
import { h, icon } from "./util.js";
import { openSheet } from "./dialogs.js";
import { meterSensors, watts, formatWatts, deviceName } from "./usage.js";
import { t } from "./i18n.js";
import { svgEl, stat, fmt } from "./popkit.js";
import { openSolar } from "./solar.js";
import { wallboxes, openWallbox, wallboxLabel } from "./wallbox.js";
import { solarSources, gridMeters, gridToday } from "./energy.js";
import { batterySoc, socText } from "./battery.js";


async function todayChange(hass, id) {
  if (!id) return null;
  try {
    const r = await hass.callWS({ type: "recorder/statistic_during_period", statistic_id: id, calendar: { period: "day" }, types: ["change"], units: { energy: "kWh" } });
    return Number.isFinite(r?.change) ? r.change : null;
  } catch { return null; }
}

/** Battery power sensors from the energy settings: positive while giving, negative while charging. */
const batteryRates = (prefs) => (prefs?.energy_sources || []).filter((x) => x.type === "battery" && x.stat_rate).map((x) => x.stat_rate);

/**
 * Power right now in W: grid (negative while feeding in), solar, battery (negative while charging)
 * and the house, which is what the three add up to.
 */
export function livePower(hass, prefs, rate) {
  const g = watts(hass, rate);
  // Several inverters add up.
  const s = solarSources(prefs).reduce((acc, x) => acc + (x.rate ? Math.max(0, watts(hass, x.rate) ?? 0) : 0), 0);
  const b = batteryRates(prefs).reduce((acc, id) => acc + (watts(hass, id) ?? 0), 0);
  return { grid: g, solar: s, battery: b, house: g == null ? null : Math.max(0, g + s + b) };
}

/**
 * The live flow picture: solar, grid and battery on the left, the house on the right, lines that run with the
 * power. Used by the energy popup and on top of the energy page's day view (#100). Returns { stage, update, nSolar }.
 */
export function flowGraphic(ctx, rate) {
  const prefs = ctx.energyPrefs || {};
  const suns = solarSources(prefs);
  const hasSun = suns.some((x) => x.rate);
  const battRates = batteryRates(prefs);
  // Sources on the left, one above the other, the house on the right in the middle.
  const left = [hasSun && "solar", "grid", battRates.length && "battery"].filter(Boolean);
  const NODES = { solar: [56, 44], grid: [56, 156], home: [262, 100] };
  let H = 200;
  if (left.length === 3 || (left.length === 2 && battRates.length)) {
    left.forEach((k, i) => { NODES[k] = [56, 44 + i * 112]; });
    H = 88 + (left.length - 1) * 112;
    NODES.home = [262, H / 2];
  }
  const path = (a, b) => {
    const [x1, y1] = NODES[a];
    const [x2, y2] = NODES[b];
    return `M${x1 + 26} ${y1} C${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2 - 30} ${y2}`;
  };

  const svg = svgEl("svg", { viewBox: `0 0 320 ${H}`, class: "hp-ef-svg" });
  const lines = {};
  const mkLine = (k, from, to) => {
    const base = svgEl("path", { d: path(from, to), class: "base" });
    const flow = svgEl("path", { d: path(from, to), class: `flow ${k}` });
    svg.append(base, flow);
    lines[k] = flow;
  };
  if (hasSun) mkLine("solar", "solar", "home");
  mkLine("grid", "grid", "home");
  if (battRates.length) mkLine("battery", "battery", "home");
  const node = (k, ic, label) => {
    const [x, y] = NODES[k];
    const g = svgEl("g", { class: `node ${k}`, transform: `translate(${x} ${y})` });
    g.append(svgEl("circle", { r: k === "home" ? 32 : 26 }));
    const txt = svgEl("text", { y: k === "home" ? 50 : 42, class: "val" });
    const lab = svgEl("text", { y: k === "home" ? -40 : -33, class: "lab" });
    lab.textContent = label;
    g.append(txt, lab);
    svg.append(g);
    const ic2 = h("div", { class: `hp-ef-ic ${k}` }, icon(ic));
    ic2.style.left = `${(x / 320) * 100}%`;
    ic2.style.top = `${(y / H) * 100}%`;
    return { g, txt, lab, ic: ic2 };
  };
  const nSolar = hasSun ? node("solar", "mdi:solar-power-variant", t("solar")) : null;
  const nGrid = node("grid", "mdi:transmission-tower", t("grid"));
  const nHome = node("home", "mdi:home-lightning-bolt", t("ef_house"));
  const nBatt = battRates.length ? node("battery", "mdi:home-battery-outline", t("battery")) : null;
  const stage = h("div", { class: "hp-ef-stage", style: { aspectRatio: `320 / ${H}` } }, svg, ...[nSolar, nGrid, nBatt, nHome].filter(Boolean).map((n) => n.ic));
  const speed = (w) => `${Math.max(0.6, Math.min(6, 6 - Math.log10(Math.max(1, Math.abs(w))) * 1.4)).toFixed(2)}s`;
  const update = (hs) => {
    const live = livePower(hs, prefs, rate);
    const g = live.grid ?? 0, s = live.solar, b = live.battery;
    const home = Math.max(0, g + s + b);
    if (nBatt) {
      // Value with a small arrow: ↓ into the battery while it charges, ↑ out of it while it gives.
      nBatt.txt.textContent = b < -5 ? `↓ ${formatWatts(hs, -b)}` : b > 5 ? `↑ ${formatWatts(hs, b)}` : formatWatts(hs, 0);
      // How full it is goes next to the label above the circle, where there is room for it.
      const soc = batterySoc(hs, prefs);
      const lab = soc ? `${t("battery")} · ${socText(hs, soc.pct)}` : t("battery");
      if (nBatt.lab.textContent !== lab) nBatt.lab.textContent = lab;
      nBatt.ic.title = [soc ? `${t("battery_soc")} ${socText(hs, soc.pct)}` : null, t(b < -5 ? "ef_batt_charging" : b > 5 ? "ef_batt_giving" : "ef_batt_idle")].filter(Boolean).join(" · ");
      lines.battery.classList.toggle("off", Math.abs(b) < 5);
      lines.battery.classList.toggle("charge", b < -5);
      lines.battery.style.animationDuration = speed(b);
    }
    nGrid.txt.textContent = g < -5 ? `↑ ${formatWatts(hs, -g)}` : formatWatts(hs, Math.max(0, g));
    nHome.txt.textContent = formatWatts(hs, home);
    if (nSolar) nSolar.txt.textContent = formatWatts(hs, s);
    lines.grid.classList.toggle("off", Math.abs(g) < 5);
    lines.grid.classList.toggle("export", g < -5);
    lines.grid.style.animationDuration = speed(g);
    if (lines.solar) {
      lines.solar.classList.toggle("off", s < 5);
      lines.solar.style.animationDuration = speed(s);
    }
    stage.classList.toggle("exporting", g < -5);
  };
  if (nSolar) {
    nSolar.ic.style.pointerEvents = "auto";
    nSolar.ic.style.cursor = "pointer";
  }
  update(ctx.hass);
  return { stage, update, nSolar, hasSun };
}

export function openEnergyFlow(ctx, rate) {
  const hass = ctx.hass;
  const prefs = ctx.energyPrefs || {};
  const suns = solarSources(prefs);
  const flow = flowGraphic(ctx, rate);
  const { stage, nSolar, hasSun } = flow;

  const sUse = stat("mdi:home-import-outline", t("ef_today_grid"));
  const sCost = stat("mdi:currency-eur", t("ef_today_cost"));
  const sSun = hasSun ? stat("mdi:white-balance-sunny", t("ef_today_solar")) : null;
  const stats = h("div", { class: "hp-app-stats" }, sUse, sCost, ...(sSun ? [sSun] : []));

  const devices = (prefs.device_consumption || []).map((d) => ({
    name: d.name || deviceName(hass, d.stat_consumption),
    power: d.stat_rate || meterSensors(hass, d.stat_consumption).power,
  })).filter((d) => d.power);
  const list = h("div", { class: "hp-ef-list" });

  // The buttons at the bottom: solar, each wallbox (named after its device when there are several) and the
  // energy page. On an iPhone Duo they sit in the head as round buttons instead (A201), so the flow with its
  // numbers fits the window below the status bar.
  const links = [
    hasSun ? ["mdi:solar-power-variant", t("solar"), () => openSolar(ctx)] : null,
    ...wallboxes(hass).map((k) => ["mdi:ev-station", wallboxLabel(hass, k), () => openWallbox(ctx, k)]),
    ["mdi:chart-bar", t("open_energy_page"), () => { sheet.close(); ctx.goTab("energy"); }],
  ].filter(Boolean);
  const footBtns = links.map(([ic, label, go]) => h("button", { class: "hp-btn ghost", onclick: go }, icon(ic), h("span", {}, label)));
  const headBtns = links.map(([ic, label, go]) => h("button", { class: "hp-round ghost rail-only", "aria-label": label, title: label, onclick: go }, icon(ic)));
  const sheet = openSheet(ctx, { title: t("energy"), cls: "appliance energyflow", actions: headBtns });
  // The solar node opens the solar popup too.
  nSolar?.ic.addEventListener("click", () => openSolar(ctx));
  sheet.body.append(stage, stats, h("div", { class: "hp-label hp-ef-label" }, t("using_now")), list, h("div", { class: "hp-sheet-actions hp-app-foot" }, footBtns));

  const update = (hs) => {
    flow.update(hs);
    const now = devices.map((d) => ({ ...d, w: watts(hs, d.power) })).filter((d) => d.w > 1).sort((a, b) => b.w - a.w).slice(0, 8);
    const top = now[0]?.w || 1;
    list.replaceChildren(...now.map((d) => {
      const el = h("div", { class: "hp-ef-row", role: "button", tabindex: "0" },
        h("span", { class: "name" }, d.name), h("b", {}, formatWatts(hs, d.w)), h("div", { class: "bar" }, h("i", { style: { width: `${(d.w / top) * 100}%` } })));
      el.addEventListener("click", () => ctx.openDetails(d.power));
      return el;
    }));
    if (!now.length) list.append(h("div", { class: "hp-qempty" }, devices.length ? t("nothing_running") : t("no_energy_devices")));
  };
  update(hass);
  sheet.updaters.push(update);

  (async () => {
    // Today's sun is what all inverters made together.
    const sunToday = Promise.all(suns.map((s) => todayChange(hass, s.energy))).then((v) => {
      const ok = v.filter((x) => x != null);
      return ok.length ? ok.reduce((a, b) => a + b, 0) : null;
    });
    // Every grid meter counts (#135): a Shelly 3EM brings its three phases as three meters.
    const gm = gridMeters(prefs);
    const [changes, sun] = await Promise.all([Promise.all(gm.map((m) => todayChange(hass, m.from))), sunToday]);
    const today = gridToday(gm, changes, (m) => (m.priceEntity ? Number(hass.states[m.priceEntity]?.state) : m.priceNumber));
    sUse.set(today.kwh != null ? `${fmt(hass, today.kwh, 1)} kWh` : "–");
    sCost.set(today.cost != null ? `${fmt(hass, today.cost, 2)} €` : "–");
    sSun?.set(sun != null ? `${fmt(hass, sun, 1)} kWh` : "–");
  })();
}
