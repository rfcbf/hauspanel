// A device tile (grid, focus) or row (list). Each one updates itself when its state changes.
import { h, icon, domainOf, bindTapHold, toggleSwitch, lightColor, isUnavailable, entityName, slider } from "./util.js";
import { isOn } from "./model.js";
import { entityIcon, stateText, tapAction, buildControls, hasControls, isShade, askBeforeSwitch, canAskBeforeSwitch, confirmFirst } from "./domains.js";
import { meterOf, watts, formatWatts, deviceName, applianceFor, applianceText } from "./usage.js";
import { isPowerSensor, powerDeviceOf, powerDeviceState, powerDeviceIcon } from "./powerdevice.js";

/** These open their controls on tap; lights, sockets and speakers switch or play with the small icon instead. */
const OPEN_ON_TAP = new Set(["climate", "water_heater", "cover", "light", "switch", "media_player", "vacuum", "valve"]);
const QUICK_ICON = new Set(["light", "switch", "media_player"]);

/** Sockets set to "meter only" in edit mode: no switching from the dashboard, a tap shows the usage. */
export const isMeter = (ctx, entityId) => !!ctx.settings.s.meters?.[entityId];

/** Is a light left out of the counts (word clock, aquarium)? */
export const isUncounted = (ctx, entityId) => !!ctx.settings.s.uncounted?.[entityId];

/** Set to "tap switches" by hand: a tap on the whole tile switches, holding opens the details (#97). */
export const tapSwitches = (ctx, entityId) => !!ctx.settings.s.tapToggle?.[entityId];

/** The kinds that have one obvious thing a tap could do. A thermostat or a vacuum has not. */
const TAP_SWITCHABLE = new Set(["light", "switch", "cover", "valve", "media_player"]);

/**
 * May this tile be offered "tap switches"? Only the kinds that open their controls on a tap today and
 * have one thing to switch; a row carries its own switch already, and a socket set to "meter only" or
 * a power sensor shown as a device must not switch at all. Asks nothing of `tapAction`, which would
 * switch the device just by being called (#97).
 */
export function canTapSwitch(ctx, entityId, variant = "tile") {
  if (variant === "row" || typeof entityId !== "string" || entityId.includes(":")) return false;
  if (!TAP_SWITCHABLE.has(domainOf(entityId)) || !ctx.hass?.states?.[entityId]) return false;
  return !isMeter(ctx, entityId) && !powerDeviceOf(ctx, entityId);
}

/**
 * Which extra edit button a row gets in the room popup's Customise sheet:
 * "count" for a light, "meter" for a socket that measures power, "power" for a power sensor
 * (shown as a device or not), null for anything else.
 * Bundle keys like "wbx:garden" and separators carry a colon and never get one.
 */
export function editToggle(ctx, key) {
  if (typeof key !== "string" || key.includes(":") || !ctx.hass.states[key]) return null;
  const d = domainOf(key);
  if (d === "light") return "count";
  if (d === "switch" && (isMeter(ctx, key) || meterOf(ctx, key).power)) return "meter";
  if (isPowerSensor(ctx.hass, key)) return "power";
  return null;
}

/** The same toggle as in edit mode, as a chip for a sheet row. Calls `after` once the setting is stored. */
export function editChip(ctx, key, kind, areaName, after) {
  if (kind === "power") return powerChip(ctx, key, areaName, after);
  if (kind === "tap") return tapChip(ctx, key, areaName, after);
  if (kind === "allon") return allOnChip(ctx, key, areaName, after);
  if (kind === "confirm") return confirmChip(ctx, key, areaName, after);
  const on = kind === "count" ? isUncounted(ctx, key) : isMeter(ctx, key);
  const text = kind === "count" ? (on ? t("not_counted") : t("counts_short")) : on ? t("meter_short") : t("switch_short");
  const ic = kind === "count" ? (on ? "mdi:minus-circle-outline" : "mdi:counter") : on ? "mdi:flash" : "mdi:power";
  const label = kind === "count" ? t("not_counted") : t("meter_only");
  const btn = h("button", { class: `hp-chip small ${on ? "active" : ""}`, "aria-label": label, title: label }, icon(ic), h("span", {}, text));
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (kind === "count") ctx.settings.toggleUncounted(key);
    else ctx.settings.toggleMeter(key);
    const said = kind === "count" ? (on ? t("now_counted") : t("now_not_counted")) : on ? t("now_switchable") : t("now_meter_only");
    ctx.toast(`${entityName(ctx.hass, key, areaName)}: ${said}`);
    after?.();
  });
  return btn;
}

/** The "Tap switches" button: a tap on the tile switches, holding still opens the details (#97). */
function tapChip(ctx, key, areaName, after, cls = "hp-chip small") {
  const on = tapSwitches(ctx, key);
  const btn = h("button", { class: `${cls} ${on ? "active" : ""}`, "aria-label": t("tap_switches"), title: t("tap_switches") },
    icon(on ? "mdi:gesture-tap-button" : "mdi:gesture-tap"), h("span", {}, on ? t("tap_on_short") : t("tap_off_short")));
  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.settings.toggleTapToggle(key);
    ctx.toast(`${entityName(ctx.hass, key, areaName)}: ${on ? t("now_tap_opens") : t("now_tap_switches")}`);
    after?.();
  });
  return btn;
}

/** The "with the others" button of a lamp: whether the room's light button switches it on too (#198). */
function allOnChip(ctx, key, areaName, after) {
  const out = !!ctx.settings.s.noTurnOn?.[key];
  const btn = h("button", { class: `hp-chip small ${out ? "active" : ""}`, "aria-label": t("not_with_all"), title: t("not_with_all") },
    icon(out ? "mdi:lightbulb-off-outline" : "mdi:lightbulb-group-outline"), h("span", {}, t(out ? "not_with_all" : "with_all")));
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.settings.toggleNoTurnOn(key);
    ctx.toast(`${entityName(ctx.hass, key, areaName)}: ${t(out ? "now_with_all" : "now_not_with_all")}`);
    after?.();
  });
  return btn;
}

/** The "Ask first" button: this device only switches on the second tap (#115). */
function confirmChip(ctx, key, areaName, after, cls = "hp-chip small") {
  const on = askBeforeSwitch(ctx, key);
  const btn = h("button", { class: `${cls} ${on ? "active" : ""}`, "aria-label": t("ask_first"), title: t("ask_first") },
    icon(on ? "mdi:gesture-tap-hold" : "mdi:gesture-tap"), h("span", {}, t(on ? "ask_first_on" : "ask_first_off")));
  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.settings.toggleConfirmSwitch(key);
    ctx.toast(`${entityName(ctx.hass, key, areaName)}: ${t(on ? "now_switches_at_once" : "now_asks_first")}`);
    after?.();
  });
  return btn;
}

/** The "Device" button of a power sensor: shown as a device that is on above a threshold, or as a sensor. */
function powerChip(ctx, key, areaName, after, cls = "hp-chip small") {
  const on = !!powerDeviceOf(ctx, key);
  const btn = h("button", { class: `${cls} ${on ? "active" : ""}`, "aria-label": t("power_device"), title: t("power_device") },
    icon(on ? "mdi:power-plug" : "mdi:power-plug-outline"), h("span", {}, t("power_device")));
  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.settings.togglePowerDevice(key);
    ctx.toast(`${deviceName(ctx.hass, key) || entityName(ctx.hass, key, areaName)}: ${on ? t("now_power_sensor") : t("now_power_device")}`);
    after?.();
  });
  return btn;
}

function tapOrOpen(ctx, entityId, el) {
  if (entityId.startsWith("camera.")) return ctx.openCamera(entityId);
  if (isMeter(ctx, entityId) || powerDeviceOf(ctx, entityId)) return ctx.openDetails(entityId);
  // Set to "tap switches": the tile switches and dips for a moment, so the tap is felt before the new
  // state arrives. Holding still opens the details. Unavailable, nothing switches: show them instead (#97).
  if (tapSwitches(ctx, entityId) && canTapSwitch(ctx, entityId)) {
    if (!tapAction(ctx, entityId)) return ctx.openDetails(entityId);
    if (el) {
      el.classList.remove("hp-tapped");
      void el.offsetWidth;
      el.classList.add("hp-tapped");
      setTimeout(() => el.classList.remove("hp-tapped"), 300);
    }
    return undefined;
  }
  if (OPEN_ON_TAP.has(entityId.split(".")[0]) || !tapAction(ctx, entityId)) ctx.openDetails(entityId);
  return undefined;
}
import { t } from "./i18n.js";
import { withTimer, minutesLeft } from "./timers.js";
import { keepSnapshot } from "./camera.js";
import { dressTile } from "./tilepic.js";

const TOGGLE_ROW = new Set(["light", "switch", "fan", "input_boolean", "humidifier", "siren", "climate", "water_heater", "cover", "valve", "media_player"]);

export function createTile(ctx, entityId, { size = 1, areaName, variant = "tile", container } = {}) {
  const d = domainOf(entityId);
  const st0 = ctx.hass.states[entityId];
  const big = size === 2 && variant !== "row";
  // A power sensor shown as a device (#44): on above its threshold, no switching.
  const pdev = d === "sensor" && !!powerDeviceOf(ctx, entityId);
  const meter = !pdev && isMeter(ctx, entityId) ? meterOf(ctx, entityId) : null;
  const wide = size === "w" && variant !== "row";
  const el = h("div", {
    class: `hp-tile hp-${variant} ${big ? "size2" : ""} ${wide ? "wide" : ""} ${meter ? "hp-meter" : ""} ${pdev ? "hp-powerdev" : ""}`,
    dataset: { key: entityId, domain: d },
    tabindex: "0",
    role: "button",
  });
  const ic = icon(entityIcon(ctx.hass, st0));
  const iconBox = h("div", { class: "hp-tile-icon" }, ic);
  const nameEl = h("div", { class: "hp-tile-name" });
  const stateEl = h("div", { class: "hp-tile-state" });
  const text = h("div", { class: "hp-tile-text" }, nameEl, stateEl);
  let art = null;
  let controls = null;
  let sw = null;

  if (variant === "row") {
    el.append(iconBox, text);
    if (TOGGLE_ROW.has(d) && !meter) {
      sw = toggleSwitch(isOn(st0), () => tapAction(ctx, entityId));
      el.append(h("div", { class: "hp-row-end" }, sw));
    } else if (d === "lock" || d === "scene" || d === "script" || d === "button" || d === "input_button") {
      const b = h("button", { class: "hp-chip small" }, d === "lock" ? icon("mdi:lock-outline") : icon("mdi:play"));
      b.addEventListener("pointerdown", (e) => e.stopPropagation());
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!ctx.editing) tapAction(ctx, entityId);
      });
      el.append(h("div", { class: "hp-row-end" }, b));
    }
  } else {
    if (d === "media_player" || d === "camera") {
      art = h("div", { class: "hp-tile-art" });
      el.append(art);
    }
    if (d === "camera") {
      el.classList.add("hp-cam-tile");
      el.append(h("div", { class: "hp-cam-badge" }, icon("mdi:play")));
      keepSnapshot(el, art, () => ctx.hass.states[entityId]);
    }
    // Heating and cooling right now (not just switched on): a small flame or snowflake in the corner.
    const act = d === "climate" || d === "water_heater" ? h("span", { class: "hp-act", hidden: true }, icon("mdi:fire")) : null;
    el.append(h("div", { class: "hp-tile-top" }, iconBox, act), text);
    if (act) el._act = act;
    if (QUICK_ICON.has(d) && !meter) {
      // The icon is the on/off button; the rest of the tile opens the popup.
      iconBox.classList.add("hp-quick");
      iconBox.setAttribute("role", "switch");
      iconBox.setAttribute("aria-label", t("toggle"));
      iconBox.addEventListener("pointerdown", (e) => { if (!ctx.editing) e.stopPropagation(); });
      iconBox.addEventListener("click", (e) => {
        if (ctx.editing) return;
        e.stopPropagation();
        tapAction(ctx, entityId);
      });
    }
    // Shades: a thin bar shows how far they are open (gates only know open and closed, so no bar).
    if (isShade(ctx.hass, entityId) && !(big && hasControls(st0))) {
      const fill = h("i", {});
      el._coverBar = fill;
      el.append(h("div", { class: "hp-cover-bar" }, fill));
    }
    if (big && hasControls(st0)) {
      controls = buildControls(ctx, entityId, "card");
      el.append(controls);
    } else if (d === "light" && (st0?.attributes.supported_color_modes || []).some((m) => m !== "onoff")) {
      // A slim brightness bar, like a dimmer.
      const bri = (st) => (st?.state === "on" ? Math.round(((st.attributes.brightness ?? 255) / 255) * 100) : 0);
      const mini = slider({ value: bri(st0), min: 0, max: 100, cls: "mini", label: t("brightness"),
        onChange: (v) => {
          // Pulled to 0 it switches off, so a lamp set to ask first asks here as well (#115).
          if (!v && ctx.hass.states[entityId]?.state === "on" && !confirmFirst(ctx, entityId)) return mini.update(bri(ctx.hass.states[entityId]));
          ctx.hass.callService("light", v ? "turn_on" : "turn_off", v ? { entity_id: entityId, brightness_pct: v } : { entity_id: entityId });
        } });
      mini.addEventListener("pointerdown", (e) => { if (ctx.editing) e.preventDefault(); });
      el.append(mini);
      controls = { update: (st) => mini.update(bri(st)) };
    }
  }

  // Edit mode buttons: hide (−) and resize.
  const minus = h("button", { class: "hp-edit-minus", "aria-label": t("hide"), title: t("hide") }, icon("mdi:minus"));
  minus.addEventListener("pointerdown", (e) => e.stopPropagation());
  minus.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.hideItem(container, entityId);
  });
  el.append(minus);
  if (variant !== "row" && d !== "scene") {
    const resize = h("button", { class: "hp-edit-resize", "aria-label": t("resize"), title: t("resize") },
      icon(big ? "mdi:arrow-collapse" : wide ? "mdi:arrow-expand" : "mdi:arrow-expand-horizontal"));
    resize.addEventListener("pointerdown", (e) => e.stopPropagation());
    resize.addEventListener("click", (e) => {
      e.stopPropagation();
      ctx.settings.toggleSize(entityId);
    });
    el.append(resize);
  }

  // A picture of its own (#209); players and cameras already show one.
  if (variant !== "row" && d !== "media_player" && d !== "camera") dressTile(ctx, el, entityId, entityName(ctx.hass, entityId, areaName));

  // Edit mode: sockets that measure power switch between "switchable" and "meter only".
  if (ctx.editing && variant !== "row" && d === "switch" && (meter || meterOf(ctx, entityId).power)) {
    const mb = h("button", { class: `hp-edit-meter ${meter ? "active" : ""}`, "aria-label": t("meter_only"), title: t("meter_only") },
      icon(meter ? "mdi:flash" : "mdi:power"), h("span", {}, meter ? t("meter_short") : t("switch_short")));
    mb.addEventListener("pointerdown", (e) => e.stopPropagation());
    mb.addEventListener("click", (e) => {
      e.stopPropagation();
      ctx.settings.toggleMeter(entityId);
      ctx.toast(`${entityName(ctx.hass, entityId, areaName)}: ${meter ? t("now_switchable") : t("now_meter_only")}`);
    });
    el.append(mb);
  }

  // Edit mode: a power sensor (an oven on a metering relay) can show as a device that is on above a threshold.
  if (ctx.editing && variant !== "row" && isPowerSensor(ctx.hass, entityId)) el.append(powerChip(ctx, entityId, areaName, null, "hp-edit-meter"));

  // Edit mode: a light that is on almost always (word clock, aquarium) can be left out of the counts.
  if (ctx.editing && variant !== "row" && d === "light") {
    const off = isUncounted(ctx, entityId);
    const cb = h("button", { class: `hp-edit-count ${off ? "active" : ""}`, "aria-label": t("not_counted"), title: t("not_counted") },
      icon(off ? "mdi:minus-circle-outline" : "mdi:counter"), h("span", {}, off ? t("not_counted") : t("counts_short")));
    cb.addEventListener("pointerdown", (e) => e.stopPropagation());
    cb.addEventListener("click", (e) => {
      e.stopPropagation();
      ctx.settings.toggleUncounted(entityId);
      ctx.toast(`${entityName(ctx.hass, entityId, areaName)}: ${off ? t("now_counted") : t("now_not_counted")}`);
    });
    el.append(cb);
  }

  // Edit mode: lights, sockets, shades, valves and players can be set to switch on a tap. The pill sits
  // bottom left, so it shares a tile with "meter only" and "not counted" at the top right (#97).
  if (ctx.editing && canTapSwitch(ctx, entityId, variant)) el.append(tapChip(ctx, entityId, areaName, null, "hp-edit-tap"));

  // Edit mode: a switch, light or button can be set to ask before it switches. Bottom right, so it
  // sits beside "tap switches" and under the meter and count pills (#115).
  if (ctx.editing && canAskBeforeSwitch(ctx, entityId, variant)) el.append(confirmChip(ctx, entityId, areaName, null, "hp-edit-ask"));

  bindTapHold(el, {
    canStart: () => !ctx.editing,
    tap: () => tapOrOpen(ctx, entityId, el),
    hold: () => ctx.openDetails(entityId),
  });
  el.addEventListener("keydown", (e) => {
    if (ctx.editing) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      tapOrOpen(ctx, entityId);
    }
  });

  let last = null;
  let appliance = null;
  let applianceAt = 0;
  let offTimer = null;
  // History and today's energy load later; then the tile draws again.
  const again = () => { last = null; if (el.isConnected) el.update(ctx.hass); };
  el.update = (hass) => {
    const st = hass.states[entityId];
    if (pdev && st) {
      const p = powerDeviceState(ctx, entityId, again);
      const key = [st, p.text, p.status.on];
      if (last && key.every((x, i) => x === last[i])) return;
      last = key;
      el.classList.toggle("on", p.status.on);
      el.classList.toggle("unavail", isUnavailable(st));
      ic.icon = powerDeviceIcon(hass, entityId);
      nameEl.textContent = deviceName(hass, entityId);
      stateEl.textContent = isUnavailable(st) ? t("unavailable") : p.text;
      // Off after a long enough pause, also when no new reading comes; "for 35 min" moves on too.
      clearTimeout(offTimer);
      const wait = p.status.offAt ? p.status.offAt - Date.now() + 500 : p.status.on ? 60000 : 0;
      if (wait > 0) offTimer = setTimeout(() => { if (el.isConnected) { last = null; el.update(ctx.hass); } }, Math.min(wait, 60000));
      return;
    }
    // A meter tile also follows its power sensor and the appliance it powers.
    if (meter && !appliance && Date.now() - applianceAt > 30000) {
      appliance = applianceFor(hass, entityId, meter.power);
      applianceAt = Date.now();
    }
    const timer = ctx.timers?.at(entityId);
    const key = meter ? [st, hass.states[meter.power], appliance && hass.states[appliance.state], appliance && hass.states[appliance.progress], appliance && hass.states[appliance.remaining]]
      : [st, timer && minutesLeft(timer)];
    if (last && key.every((x, i) => x === last[i])) return;
    last = key;
    if (!st) {
      el.classList.add("unavail");
      nameEl.textContent = entityId;
      stateEl.textContent = t("unavailable");
      return;
    }
    // Meter only: on means power flows (a switched-off socket shows Off); the text gives the watts or the appliance's run.
    const w = meter ? watts(hass, meter.power) : null;
    const on = meter ? (d === "switch" ? st.state === "on" : (w ?? 0) > 2) : isOn(st);
    el.classList.toggle("on", on);
    el.classList.toggle("unavail", isUnavailable(st));
    el.classList.toggle("alert", st.state === "jammed" || st.state === "triggered" || (d === "lock" && on));
    el.dataset.state = st.state;
    ic.icon = entityIcon(hass, st);
    nameEl.textContent = meter && d === "sensor" ? deviceName(hass, entityId) : entityName(hass, entityId, areaName);
    if (meter) {
      if (d !== "switch") ic.icon = "mdi:power-socket-de";
      const run = applianceText(hass, appliance);
      // "Running" alone says little: add the watts until the appliance reports progress or time left.
      const runText = run && !run.includes("·") && w != null ? `${run} · ${formatWatts(hass, w)}` : run;
      stateEl.textContent = isUnavailable(st) ? t("unavailable") : runText || (on ? `${t("on")} · ${formatWatts(hass, w)}` : t("off"));
      el.classList.toggle("running", !!run);
    } else if (d === "cover") {
      // Open, closed, "30 % open" or moving up/down; the bar follows the position.
      const moving = st.state === "opening" || st.state === "closing";
      const pos = st.attributes.current_position ?? (st.state === "closed" ? 0 : 100);
      el.classList.toggle("moving", moving);
      el.classList.toggle("closed", st.state === "closed");
      stateEl.textContent = isUnavailable(st) ? t("unavailable")
        : st.state === "opening" ? t("moving_up") : st.state === "closing" ? t("moving_down")
          : st.state === "closed" || pos <= 0 ? t("shades_closed") : pos >= 100 ? t("shades_open") : t("pct_open", { n: pos });
      if (el._coverBar) el._coverBar.style.width = `${Math.max(0, Math.min(100, pos))}%`;
    } else stateEl.textContent = timer ? withTimer(ctx, entityId, stateText(hass, st)) : stateText(hass, st);
    if (art && d !== "camera") {
      const pic = st.attributes.entity_picture_local || st.attributes.entity_picture;
      art.style.backgroundImage = pic && on ? `url("${pic}")` : "";
      el.classList.toggle("has-art", !!(pic && on));
    }
    if (el._act) {
      const a = st.attributes.hvac_action;
      const heating = a === "heating" || a === "preheating";
      const cooling = a === "cooling";
      el._act.hidden = !(heating || cooling);
      el.classList.toggle("heating", heating);
      el.classList.toggle("cooling", cooling);
      if (heating || cooling) stateEl.textContent = `${t(heating ? "heats" : "cools")} · ${stateText(hass, st)}`;
      el._act.classList.toggle("cool", cooling);
      el._act.firstChild.icon = cooling ? "mdi:snowflake" : "mdi:fire";
      el._act.title = heating ? t("heating_now") : cooling ? t("cooling_now") : "";
    }
    sw?.update(on);
    controls?.update(st);
  };
  el.update(ctx.hass);
  return el;
}

/** A titled separator inside a room or page. */
export function createSeparator(ctx, container, key, title) {
  const el = h("div", { class: "hp-sep", dataset: { key } }, h("span", { class: "hp-sep-title" }, title || t("separator")));
  const minus = h("button", { class: "hp-edit-minus", "aria-label": t("remove") }, icon("mdi:minus"));
  minus.addEventListener("pointerdown", (e) => e.stopPropagation());
  minus.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.hideItem(container, key);
  });
  const rename = h("button", { class: "hp-edit-resize", "aria-label": t("rename") }, icon("mdi:pencil"));
  rename.addEventListener("pointerdown", (e) => e.stopPropagation());
  rename.addEventListener("click", async (e) => {
    e.stopPropagation();
    const v = await ctx.prompt(t("separator_title"), title);
    if (v !== null) ctx.settings.renameSeparator(container, key, v);
  });
  el.append(minus, rename);
  el.update = () => {};
  return el;
}

/** A pill in the scene strip. */
export function createScenePill(ctx, entityId, container) {
  const st = ctx.hass.states[entityId];
  const name = st?.attributes.friendly_name || entityId;
  const label = h("span", {}, name);
  const el = h("div", { class: "hp-scene", dataset: { key: entityId }, role: "button", tabindex: "0", title: name },
    icon(entityIcon(ctx.hass, st)), label);
  const disarm = () => {
    clearTimeout(el._disarm);
    el.classList.remove("armed");
    label.textContent = name;
  };
  const minus = h("button", { class: "hp-edit-minus", "aria-label": t("hide") }, icon("mdi:minus"));
  minus.addEventListener("pointerdown", (e) => e.stopPropagation());
  minus.addEventListener("click", (e) => {
    e.stopPropagation();
    ctx.hideItem(container, entityId);
  });
  el.append(minus);
  bindTapHold(el, {
    canStart: () => !ctx.editing,
    tap: () => {
      // "Good night" first shows the check (what is still open, alarm), and runs from there.
      if (/gute nacht|good ?night|schlafen|bedtime/i.test(name) && ctx.openGoodNight && ctx.settings.s.nightCheck === true) {
        ctx.openGoodNight(entityId);
        return;
      }
      // Inline confirm: the first tap arms the pill, a second tap within 4 s runs it.
      if (ctx.settings.s.sceneConfirm !== false && !el.classList.contains("armed")) {
        el.classList.add("armed");
        label.textContent = t("scene_confirm");
        clearTimeout(el._disarm);
        el._disarm = setTimeout(disarm, 4000);
        return;
      }
      disarm();
      const d = domainOf(entityId);
      ctx.hass.callService(d === "script" ? "script" : "scene", "turn_on", { entity_id: entityId });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 700);
    },
    hold: () => ctx.openDetails(entityId),
  });
  el.update = () => {};
  return el;
}
