// "Leaving home": what is still open, on or playing, and one button that switches it all off and locks.
// Before that, Home Assistant takes a snapshot (scene.create), so "Undo" puts lights and music back.
import { h, icon, domainOf, entityName } from "./util.js";
import { isOn, countedLights, isWarningPlatform, dedupeSensorGroups, hideMatcher } from "./model.js";
import { openSheet, addDialog } from "./dialogs.js";
import { entityIcon, stateText } from "./domains.js";
import { sortable } from "./drag.js";
import { runningAppliances } from "./usage.js";
import { t } from "./i18n.js";
import { btn, clock } from "./popkit.js";
import { carDevices } from "./car.js";
import { weatherWarningRow } from "./weather.js";
import { switchLights } from "./switching.js";
import { isHeating } from "./notices.js";
import { windowsOf } from "./windows.js";

const UNDO_SCENE = "hauspanel_leave_undo";
const UNDO_HOURS = 12;
const OPENINGS = ["door", "window", "garage_door", "opening"];
/** Sockets and players (a TV, a receiver, a coffee machine) go off when leaving only if picked by hand. */
export const EXTRA_DOMAINS = ["switch", "media_player", "script", "scene", "vacuum"];
/**
 * Picked by hand too, but things to run rather than to switch off (A244, #169): a script (the alarm, say, since
 * HausPanel never types a code), a scene, a robot vacuum to start once everyone is out. Each has its own tick, off
 * to begin with, and runs only with "Do it all"; none counts on the chip or goes into the snapshot for Undo.
 */
export const ACTION_DOMAINS = ["script", "scene", "vacuum"];
export const isAction = (id) => ACTION_DOMAINS.includes(domainOf(id));
/** The service that runs an action. */
export const actionCall = (id) => ({ script: ["script", "turn_on"], scene: ["scene", "turn_on"], vacuum: ["vacuum", "start"] })[domainOf(id)] || null;
const PLAYER_OFF = ["off", "standby", "unavailable", "unknown"];
const TURN_OFF = 256;
const PAUSE = 1;

/** The snapshot lives in Home Assistant (until it restarts), so every screen can undo. */
const undoInfo = (hass) => {
  const st = hass.states[`scene.${UNDO_SCENE}`];
  const at = st && Date.parse(st.last_changed);
  return st && Date.now() - at < UNDO_HOURS * 3600e3 ? { at } : null;
};

/** Devices left alone when going out, picked by hand in the window (a motion light outside, say). */
export const leftAlone = (ctx) => new Set(ctx?.settings?.s?.leaveSkip || []);

/** The sockets and players of this panel, in the order they were picked; anything else is left out. */
export const extraIds = (s) => (s?.leaveAdd || []).filter((id) => typeof id === "string" && EXTRA_DOMAINS.includes(domainOf(id)));

/** Whether a picked device is on: a socket switched on, or a player that is not off, in standby or away. */
export function extraOn(hass, id) {
  const st = hass?.states?.[id];
  if (!st) return false;
  return domainOf(id) === "switch" ? st.state === "on" : !PLAYER_OFF.includes(st.state);
}

/** Whether a player can really be switched off; one that can't is only paused. */
export const canTurnOff = (st) => !!((st?.attributes?.supported_features || 0) & TURN_OFF);

/** Whether a player can be paused at all; one that can neither be switched off nor paused is left alone. */
export const canPause = (st) => !!((st?.attributes?.supported_features || 0) & PAUSE);

/** Everything worth a look before leaving. Cars, robot settings and devices left alone are left out. */
export function leaveItems(ctx, hass) {
  const m = ctx.model;
  const skip = leftAlone(ctx);
  const keep = (id) => !skip.has(id);
  const inHouse = (id) => !!m.areaOf[id] && m.areaOf[id] !== "_other";
  // A car's doors and bonnet are not the house's.
  const cars = new Set(carDevices(hass));
  const notCar = (id) => !cars.has(hass.entities?.[id]?.device_id) && !/(^|\.|_)(car|auto)_/i.test(id);
  const all = Object.keys(hass.states);
  // Sockets and players picked by hand. A socket shown as "meter only" is never switched, so it is left out.
  const picked = extraIds(ctx.settings?.s);
  const extra = picked.filter((id) => !isAction(id) && keep(id) && !hass.entities?.[id]?.hidden
    && !(domainOf(id) === "switch" && ctx.settings?.s?.meters?.[id]) && extraOn(hass, id));
  const actions = picked.filter((id) => isAction(id) && hass.states[id] && hass.states[id].state !== "unavailable");
  const isExtra = new Set(picked);
  const lights = countedLights(ctx.settings?.s, m.lights).filter((id) => keep(id) && inHouse(id) && isOn(hass.states[id]));
  // A picked player belongs to its own group, not to the music as well.
  const media = all.filter((id) => keep(id) && !isExtra.has(id) && domainOf(id) === "media_player" && hass.states[id].state === "playing" && !hass.entities?.[id]?.hidden);
  const openOk = (id) => keep(id) && notCar(id) && inHouse(id) && !hass.entities?.[id]?.hidden && !isWarningPlatform(hass, id);
  const isWin = (id) => ["window", "opening"].includes(hass.states[id].attributes.device_class);
  // Doors and gates as before. Windows go through windowState, so a tilted one is listed on its own:
  // worth knowing before leaving, but not the same as a window standing wide open (#95).
  const open = all.filter((id) => domainOf(id) === "binary_sensor" && OPENINGS.includes(hass.states[id].attributes.device_class)
    && hass.states[id].state === "on" && !isWin(id) && openOk(id));
  const wins = windowsOf(hass, openOk);
  for (const w of wins) if (w.state === "open") open.push(w.id);
  const tilted = wins.filter((w) => w.state === "tilted").map((w) => w.id);
  // A group of contacts (Magic Areas) only while its own contacts are not listed (A214).
  const once = new Set(dedupeSensorGroups(hass, [...open, ...tilted]));
  for (const list of [open, tilted]) list.splice(0, list.length, ...list.filter((id) => once.has(id)));
  const locks = all.filter((id) => keep(id) && domainOf(id) === "lock" && hass.states[id].state === "unlocked" && notCar(id) && !/bediensperre|child|kindersicherung/i.test(id));
  const covers = all.filter((id) => keep(id) && domainOf(id) === "cover" && ["garage", "gate"].includes(hass.states[id].attributes.device_class) && hass.states[id].state === "open");
  const apps = runningAppliances(hass, undefined, hideMatcher(hass, ctx.settings?.s?.hide));
  const heat = all.filter((id) => keep(id) && domainOf(id) === "climate" && inHouse(id) && !hass.entities?.[id]?.hidden && isHeating(hass.states[id]));
  // Only what is still there: an entity that has vanished should not keep a line in the window.
  const skipped = [...skip].filter((id) => hass.states[id]);
  return { lights, media, extra, actions, open, tilted, locks, covers, heat, apps, skipped,
    count: lights.length + media.length + extra.length + open.length + tilted.length + locks.length + covers.length + heat.length };
}

/** How a thermostat is set back when nobody is home: its away or eco preset if it has one, otherwise off. */
export function heatSetback(st) {
  const presets = (st?.attributes?.preset_modes || []).map((p) => String(p));
  const preset = presets.find((p) => p.toLowerCase() === "away") || presets.find((p) => p.toLowerCase() === "eco");
  return preset ? { service: "set_preset_mode", data: { preset_mode: preset } } : { service: "turn_off", data: {} };
}

export function openLeave(ctx) {
  const hass = ctx.hass;
  const name = (id) => ctx.hass.states[id]?.attributes.friendly_name || id;
  const room = (id) => ctx.model.areaById.get(ctx.model.areaOf[id])?.name || "";
  const picks = { lights: true, media: true, extra: true, locks: true, covers: false, heat: false };
  // Actions are ticked one by one, none to begin with, so nothing runs unasked (A244).
  const runs = new Set();
  const body = h("div", { class: "hp-leave" });
  const sheet = openSheet(ctx, { title: t("leave_title"), cls: "appliance leave" });
  const go = btn("mdi:home-export-outline", t("leave_go"), "primary");
  const undo = btn("mdi:undo-variant", t("leave_undo"));
  const foot = h("div", { class: "hp-sheet-actions hp-app-foot" }, undo, go);
  const note = h("div", { class: "hp-leave-note" });
  const hint = h("div", { class: "hp-leave-hint" }, t("leave_skip_hint"));
  // Picking sockets and players stays reachable even when none of them is on right now.
  const pick = btn("mdi:power-plug-outline", t("leave_extra_pick"));
  pick.addEventListener("click", () => openLeaveExtra(ctx, () => draw(ctx.hass)));
  // Windows open and rain, a storm or frost coming: say so first.
  const wx = weatherWarningRow(ctx);
  sheet.body.append(wx, body, h("div", { class: "hp-sheet-actions hp-leave-pick" }, pick), hint, note, foot);

  const label = (id) => `${name(id)}${room(id) && !name(id).includes(room(id)) ? " · " + room(id) : ""}`;

  const group = (key, ic, title, ids, { action = true, sub, tap = false, max = 12 } = {}) => {
    if (!ids.length) return null;
    const chk = action ? h("button", { class: `hp-leave-chk ${picks[key] ? "on" : ""}`, "aria-label": title }, icon(picks[key] ? "mdi:checkbox-marked-circle" : "mdi:checkbox-blank-circle-outline")) : null;
    chk?.addEventListener("click", () => { picks[key] = !picks[key]; draw(ctx.hass); });
    const item = (id) => {
      if (typeof id !== "string") return h("span", { class: "it" }, id);
      if (!tap) return h("span", { class: "it" }, label(id));
      // A tap moves the device to "Left alone" and back.
      const el = h("span", { class: "it tap", role: "button", tabindex: "0", title: t("leave_skip_hint") }, label(id));
      el.addEventListener("click", () => { ctx.settings.toggleLeaveSkip(id); draw(ctx.hass); });
      return el;
    };
    return h("div", { class: `hp-leave-group ${key} ${action && !picks[key] ? "skip" : ""}` },
      h("div", { class: "head" }, h("span", { class: "ic" }, icon(ic)), h("div", { class: "txt" }, h("b", {}, title), h("small", {}, sub || "")), chk),
      h("div", { class: "items" }, ...ids.slice(0, max).map(item),
        ids.length > max ? h("span", { class: "it more" }, `+${ids.length - max}`) : null));
  };

  // One tick per action, off to begin with.
  const actionGroup = (ids) => {
    if (!ids.length) return null;
    const rows = ids.map((id) => {
      const on = runs.has(id);
      const r = h("button", { class: `hp-leave-act ${on ? "on" : ""}` }, icon(on ? "mdi:checkbox-marked-circle" : "mdi:checkbox-blank-circle-outline"),
        h("span", {}, label(id)));
      r.addEventListener("click", () => { if (runs.has(id)) runs.delete(id); else runs.add(id); draw(ctx.hass); });
      return r;
    });
    return h("div", { class: `hp-leave-group actions ${ids.some((id) => runs.has(id)) ? "" : "skip"}` },
      h("div", { class: "head" }, h("span", { class: "ic" }, icon("mdi:play-circle-outline")), h("div", { class: "txt" }, h("b", {}, t("leave_actions")), h("small", {}, t("leave_actions_sub")))),
      h("div", { class: "hp-leave-acts" }, ...rows));
  };

  const draw = (hs) => {
    wx.update();
    const it = leaveItems(ctx, hs);
    const groups = [
      group("open", "mdi:window-open-variant", t("leave_open", { n: it.open.length }), it.open, { action: false, sub: t("leave_open_sub") }),
      group("tilted", "mdi:window-open", t("leave_tilted", { n: it.tilted.length }), it.tilted, { action: false, sub: t("leave_tilted_sub") }),
      group("locks", "mdi:lock-open-variant-outline", t("leave_locks", { n: it.locks.length }), it.locks, { sub: t("leave_locks_sub"), tap: true }),
      group("covers", "mdi:garage-open-variant", t("leave_covers", { n: it.covers.length }), it.covers, { sub: t("leave_covers_sub"), tap: true }),
      group("heat", "mdi:radiator", t("leave_heat", { n: it.heat.length }), it.heat, { sub: t("leave_heat_sub"), tap: true }),
      group("lights", "mdi:lightbulb-on-outline", t("leave_lights", { n: it.lights.length }), it.lights, { sub: t("leave_lights_sub"), tap: true }),
      group("media", "mdi:music", t("leave_media", { n: it.media.length }), it.media, { sub: t("leave_media_sub"), tap: true }),
      group("extra", "mdi:power-plug-outline", t("leave_extra", { n: it.extra.length }), it.extra, { sub: t("leave_extra_sub"), tap: true }),
      actionGroup(it.actions),
      group("apps", "mdi:washing-machine", t("leave_apps", { n: it.apps.length }), it.apps.map((a) => `${a.name} · ${a.text}`), { action: false, sub: t("leave_apps_sub") }),
    ].filter(Boolean);
    // Devices left alone sit at the bottom, after the all-clear if there is nothing else to do.
    const left = group("skipped", "mdi:hand-back-right-outline", t("leave_skip"), it.skipped, { action: false, tap: true, max: 40 });
    const shown = [...(groups.length ? groups : [h("div", { class: "hp-leave-ok" }, icon("mdi:check-decagram"), h("b", {}, t("leave_all_good")))]), left].filter(Boolean);
    body.replaceChildren(...shown);
    hint.hidden = !shown.some((g) => g.querySelector?.(".it.tap"));
    const todo = (picks.lights && it.lights.length) || (picks.media && it.media.length) || (picks.extra && it.extra.length)
      || (picks.locks && it.locks.length) || (picks.covers && it.covers.length) || (picks.heat && it.heat.length)
      || it.actions.some((id) => runs.has(id));
    go.disabled = !todo;
    const u = undoInfo(hs);
    undo.hidden = !u;
    note.textContent = u ? t("leave_undo_note", { time: clock(hs, new Date(u.at)) }) : "";
    note.hidden = !u;
  };

  go.addEventListener("click", async () => {
    const it = leaveItems(ctx, ctx.hass);
    const lights = picks.lights ? it.lights : [];
    const media = picks.media ? it.media : [];
    const heat = picks.heat ? it.heat : [];
    const extra = picks.extra ? it.extra : [];
    const snap = [...lights, ...media, ...heat, ...extra];
    go.disabled = true;
    try {
      if (snap.length) await ctx.hass.callService("scene", "create", { scene_id: UNDO_SCENE, snapshot_entities: snap });
      if (lights.length) switchLights(ctx, lights, false);
      if (media.length) ctx.hass.callService("media_player", "media_pause", { entity_id: media });
      const sockets = extra.filter((id) => domainOf(id) === "switch");
      if (sockets.length) ctx.hass.callService("switch", "turn_off", { entity_id: sockets });
      const players = extra.filter((id) => domainOf(id) === "media_player");
      // A player that can't be switched off (no TURN_OFF) is paused instead, if it can do that at all.
      const offable = players.filter((id) => canTurnOff(ctx.hass.states[id]));
      const pausable = players.filter((id) => !canTurnOff(ctx.hass.states[id]) && canPause(ctx.hass.states[id]));
      if (offable.length) ctx.hass.callService("media_player", "turn_off", { entity_id: offable });
      if (pausable.length) ctx.hass.callService("media_player", "media_pause", { entity_id: pausable });
      if (picks.locks && it.locks.length) ctx.hass.callService("lock", "lock", { entity_id: it.locks });
      if (picks.covers && it.covers.length) ctx.hass.callService("cover", "close_cover", { entity_id: it.covers });
      for (const id of heat) {
        const sb = heatSetback(ctx.hass.states[id]);
        ctx.hass.callService("climate", sb.service, { entity_id: id, ...sb.data });
      }
      // Last, the actions that were ticked (A244): a script, a scene, the vacuum.
      for (const id of it.actions.filter((x) => runs.has(x))) {
        const [dom, svc] = actionCall(id);
        ctx.hass.callService(dom, svc, { entity_id: id });
      }
      runs.clear();
      ctx.toast?.(t("leave_done"));
    } catch (e) {
      ctx.toast?.(t("leave_failed"));
    }
    setTimeout(() => draw(ctx.hass), 800);
  });
  undo.addEventListener("click", async () => {
    try {
      await ctx.hass.callService("scene", "turn_on", { entity_id: `scene.${UNDO_SCENE}` });
      setTimeout(() => ctx.hass.callService("scene", "delete", { entity_id: `scene.${UNDO_SCENE}` }).catch(() => {}), 1500);
      ctx.toast?.(t("leave_undone"));
    } catch {
      ctx.toast?.(t("leave_undo_failed"));
    }
    setTimeout(() => draw(ctx.hass), 800);
  });

  draw(hass);
  sheet.updaters.push(draw);
}

/** Picking the sockets and players that go off when leaving: drag to sort, minus removes, "Add devices" brings them in. */
export function openLeaveExtra(ctx, onChange = () => {}) {
  const sheet = openSheet(ctx, { title: t("leave_extra_pick"), subtitle: t("leave_title"), cls: "tall" });
  // The box is "editing" on its own, so the handles show and dragging sorts.
  const list = h("div", { class: "hp-add-list editing" });
  const after = () => { draw(); onChange(); };
  // Adding and removing go through the store; sorting writes the whole order at once.
  const toggle = (id) => { ctx.settings.toggleLeaveAdd(id); after(); };
  const order = (keys) => { ctx.settings.update((x) => { x.leaveAdd = keys; }); after(); };
  function draw() {
    const hass = ctx.hass;
    list.replaceChildren();
    for (const id of extraIds(ctx.settings.s)) {
      const st = hass.states[id];
      const minus = h("button", { class: "hp-round ghost", "aria-label": t("remove") }, icon("mdi:minus"));
      minus.addEventListener("click", () => toggle(id));
      list.append(h("div", { class: "hp-add-row", dataset: { key: id } },
        h("span", { class: "hp-handle" }, icon("mdi:drag")),
        h("div", { class: "hp-tile-icon" }, icon(entityIcon(hass, st))),
        h("div", { class: "hp-add-text" }, h("div", {}, entityName(hass, id)), h("small", {}, st ? `${id} · ${stateText(hass, st)}` : id)),
        minus));
    }
  }
  sortable(list, { onDrop: order, handle: ".hp-handle", axis: "y" });
  const add = btn("mdi:plus", t("add_devices"), "primary");
  add.addEventListener("click", () => addDialog(ctx, {
    container: "_leaveAdd",
    autoItems: extraIds(ctx.settings.s),
    domains: EXTRA_DOMAINS,
    onPick: (id) => { if (!extraIds(ctx.settings.s).includes(id)) toggle(id); },
  }));
  draw();
  sheet.body.append(h("p", { class: "hp-muted small" }, t("leave_extra_hint")), list, h("div", { class: "hp-sheet-actions" }, add));
  return sheet;
}
