// Gate and garage door popup: a door that rolls up and down with the real state, "open for 12 min",
// the camera of that place, the light, and open/close with two taps.
import { ruleOff } from "./rules.js";
import { h, icon, supports } from "./util.js";
import { openSheet } from "./dialogs.js";
import { liveVideo } from "./camera.js";
import { t } from "./i18n.js";
import { hint, btn, twoTap, since } from "./popkit.js";
import { openVisitors } from "./visitors.js";

export const isGate = (hass, id) => id.startsWith("cover.") && ["garage", "gate"].includes(hass.states[id]?.attributes.device_class);

/** The camera that looks at this gate: one named after its room or the gate. */
function gateCamera(ctx, id) {
  const hass = ctx.hass;
  const area = ctx.model.areaOf[id];
  const cams = Object.keys(hass.states).filter((c) => c.startsWith("camera.") && hass.states[c].state !== "unavailable" && !/letzte|letztes|last_|snapshot|_person|_car/i.test(c));
  return cams.find((c) => area && c.split(".")[1].startsWith(area) && !/doorstation/.test(c))
    || cams.find((c) => area && ctx.model.areaOf[c] === area && !/doorstation/.test(c)) || null;
}

export function openGate(ctx, id) {
  const hass = ctx.hass;
  const st0 = hass.states[id];
  if (!st0) return;
  const dev = hass.entities?.[id]?.device_id;
  const light = Object.values(hass.entities || {}).find((e) => e.device_id === dev && e.entity_id.startsWith("light."))?.entity_id;
  const areaName = ctx.model.areaById.get(ctx.model.areaOf[id])?.name;
  const garage = st0.attributes.device_class === "garage" && !/gate|tor\b|einfahrt|entry/i.test(`${id} ${st0.attributes.friendly_name}`);
  const cam = gateCamera(ctx, id);

  const slats = h("div", { class: "hp-gate-door" }, ...Array.from({ length: 8 }, () => h("i")));
  const frame = h("div", { class: `hp-gate-frame ${garage ? "garage" : "gate"}` }, h("div", { class: "hp-gate-inside" }, icon(garage ? "mdi:car-side" : "mdi:road-variant")), slats);
  const status = h("span", { class: "hp-app-status" });
  const sinceEl = h("div", { class: "hp-app-eta" });
  const hero = h("div", { class: "hp-gate-hero" }, frame, h("div", { class: "hp-app-info" }, status, sinceEl));
  const media = cam ? h("div", { class: "hp-pr-media live" }, h("span", { class: "hp-pr-badge" }, h("i"), t("live"))) : null;
  const video = cam ? liveVideo(ctx, cam) : null;
  if (video) media.prepend(video);
  const hints = h("div", { class: "hp-app-hints" });

  const sheet = openSheet(ctx, { title: st0.attributes.friendly_name?.replace(/^(Garage|Entry Gate)\s+/, "") || id, subtitle: areaName, cls: "appliance gate", duo: { page: true, hero: ".hp-gate-hero > .hp-gate-frame", hide: ".hp-gate-hero" }, onClose: () => video?.stop() });
  // Where the door has moved up next to the status bar, the room and the state go with it: what
  // stayed behind was a card the width of the screen holding two words.
  const subEl = sheet.head.querySelector(".hp-sheet-sub");
  // A command shows right away that it was sent; when Home Assistant refuses it, or the door doesn't move
  // within 20 seconds, the popup says so (before, nothing happened on screen).
  let sentAt = 0;
  let sentFrom = "";
  const call = (svc) => {
    sentAt = Date.now();
    sentFrom = ctx.hass.states[id]?.state || "";
    update(ctx.hass);
    ctx.hass.callService("cover", svc, { entity_id: id }).catch((err) => {
      sentAt = 0;
      ctx.toast(t("gate_failed", { why: err?.message || err?.code || "" }).trim());
      update(ctx.hass);
    });
  };
  const openB = twoTap(btn(garage ? "mdi:arrow-up-bold" : "mdi:gate-open", t("gate_open"), "primary"), () => call("open_cover"), t("pk_tap_again"));
  const closeB = twoTap(btn(garage ? "mdi:arrow-down-bold" : "mdi:gate", t("gate_close"), "primary"), () => call("close_cover"), t("pk_tap_again"));
  const stopB = btn("mdi:stop", t("gate_stop"), "danger");
  stopB.addEventListener("click", () => call("stop_cover"));
  const lightB = light ? btn("mdi:lightbulb-outline", t("gate_light")) : null;
  lightB?.addEventListener("click", () => ctx.hass.callService("light", "toggle", { entity_id: light }));
  const more = btn("mdi:account-search-outline", t("vis_short"));
  more.addEventListener("click", () => { sheet.close(); openVisitors(ctx); });
  // The big action (open / close / stop) on its own line, the rest below it.
  const foot = h("div", { class: "hp-sheet-actions hp-app-foot hp-pr-foot hp-gate-foot" }, openB, closeB, stopB, ...(lightB ? [lightB] : []), more);
  sheet.body.append(hero, ...(media ? [media] : []), hints, foot);

  const update = (hs) => {
    const st = hs.states[id];
    if (!st) return;
    const a = st.attributes;
    const pos = a.current_position ?? (st.state === "closed" ? 0 : st.state === "open" ? 100 : 50);
    const moving = st.state === "opening" || st.state === "closing";
    frame.style.setProperty("--open", String(pos / 100));
    frame.dataset.state = st.state;
    status.textContent = hs.formatEntityState?.(st) || st.state;
    status.dataset.phase = st.state === "open" ? "pause" : moving ? "run" : st.state === "closed" ? "done" : "";
    sinceEl.textContent = st.state === "open" ? t("gate_open_since", { when: since(st.last_changed) }) : st.state === "closed" ? t("gate_closed_since", { when: since(st.last_changed) }) : "";
    // Only while the door is up in the head: elsewhere the card below says it, and twice is once too often.
    if (subEl) {
      const upTop = sheet.head.classList.contains("duo-hero-on");
      subEl.textContent = upTop ? [areaName, status.textContent, sinceEl.textContent].filter(Boolean).join(" · ") : (areaName || "");
    }
    // Doors that can't stop (many garage openers) keep open and close while moving, so there is always a way.
    const canStop = supports(st, 8);
    openB.hidden = ruleOff(ctx, "locks") || st.state === "open" || (moving && canStop);
    closeB.hidden = st.state === "closed" || (moving && canStop);
    stopB.hidden = !moving || !canStop;
    if (sentAt && st.state !== sentFrom) sentAt = 0;
    if (lightB) lightB.classList.toggle("lit", hs.states[light]?.state === "on");
    const list = [];
    if (a["obstruction-detected"] || a.obstruction_detected) list.push(hint("mdi:alert-octagon-outline", t("gate_obstruction"), true));
    if (st.state === "open" && Date.now() - Date.parse(st.last_changed) > 30 * 60000) list.push(hint("mdi:clock-alert-outline", t("gate_open_long")));
    if (sentAt && Date.now() - sentAt < 20000) list.push(hint("mdi:send-clock-outline", t("gate_sent")));
    else if (sentAt) list.push(hint("mdi:alert-circle-outline", t("gate_no_move"), true));
    hints.replaceChildren(...list);
    hints.hidden = !list.length;
    video?.update(hs);

  };
  update(hass);
  sheet.updaters.push(update);
  // While a command waits for the door, look again every few seconds (no state change means no update).
  const tick = setInterval(() => { if (!sheet.el.isConnected) clearInterval(tick); else if (sentAt) update(ctx.hass); }, 3000);
}
