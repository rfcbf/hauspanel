// Camera popup with the live stream, plus snapshot refresh for camera tiles.
import { h, icon, entityName, once } from "./util.js";
import { openSheet } from "./dialogs.js";
import { openMoreInfo } from "./domains.js";
import { t } from "./i18n.js";
import { twoTap } from "./popkit.js";
import { attachZoom } from "./zoom.js";

const SNAPSHOT_EVERY = 10000;

// Every picture asked for with a dead camera token counts as a failed login in Home
// Assistant, and after a few of them it bans the screen's address: a wall tablet then
// has to sign in again and again. HA gives a camera a new token every 5 minutes and
// still takes the one before, so a token stays good for at least 5 minutes after it
// was the current one. This page notes when it first saw each token. One it has held
// for longer was not replaced in time: the connection to HA was gone (screen asleep,
// app in the background, HA restarting) and the token may be dead, so ask nothing
// with it until HA sends a new one.
export const TOKEN_FRESH_MS = 270000;
const TOKEN_SEEN = new Map();
const RECONNECT_GRACE_MS = 5000;
const watched = new WeakSet();
let readyAt = 0;

/** True while the camera's token is surely still valid (it also notes a new token). */
export function tokenFresh(st, now = Date.now(), seen = TOKEN_SEEN) {
  const token = st?.attributes?.access_token;
  if (!token) return true;
  const last = seen.get(st.entity_id);
  if (!last || last.token !== token) {
    seen.set(st.entity_id, { token, at: now });
    return true;
  }
  return now - last.at < TOKEN_FRESH_MS;
}

/** False while HA is not connected, and for a moment after it is back (the states with the new tokens are still on their way). */
export function connectionReady(now = Date.now()) {
  const conn = typeof document !== "undefined" ? document.querySelector("home-assistant")?.hass?.connection : null;
  if (!conn || typeof conn.connected !== "boolean") return true;
  if (!watched.has(conn) && conn.addEventListener) {
    watched.add(conn);
    conn.addEventListener("ready", () => { readyAt = Date.now(); });
  }
  return conn.connected && now - readyAt > RECONNECT_GRACE_MS;
}

/** The camera's token when a request with it cannot count as a failed login, otherwise null. */
export function safeToken(st, now = Date.now()) {
  const token = st?.attributes?.access_token;
  return token && tokenFresh(st, now) && connectionReady(now) ? token : null;
}

/** Snapshot URL with a cache buster, so the picture actually changes. Empty while the token may be dead. */
/**
 * Fork da casa: o nome de uma câmera para mostrar. Câmeras como as da UniFi Protect se chamam todas
 * "High resolution channel"; o nome do aparelho ("Cozinha 01", "Hall") é o que diz qual é qual.
 */
export function camLabel(hass, id, fallback = () => entityName(hass, id)) {
  const e = hass.entities?.[id];
  const dev = e?.device_id && hass.devices?.[e.device_id];
  return dev?.name_by_user || dev?.name || fallback();
}

/**
 * Fork da casa: nas grades (Início, barra lateral, Segurança) várias câmeras tocam juntas. Oito vídeos
 * de 2688×1512 pesam numa tela fraca (Echo Show) e cada um atrasa de um jeito. Quando o mesmo aparelho
 * tem um canal de resolução média ligado (UniFi Protect: "Medium resolution channel"), a grade usa esse;
 * a tela cheia continua com o canal escolhido.
 */
export function gridStream(hass, id) {
  const dev = hass.entities?.[id]?.device_id;
  if (!dev) return id;
  const sib = Object.keys(hass.entities).find((k) => k !== id && k.startsWith("camera.") && hass.entities[k].device_id === dev
    && /medium_resolution/.test(k) && hass.states[k] && hass.states[k].state !== "unavailable");
  return sib || id;
}

export function snapshotUrl(st, now = Date.now()) {
  const pic = st?.attributes.entity_picture;
  if (!pic) return "";
  if (st.attributes.access_token && !safeToken(st, now)) return "";
  return `${pic}${pic.includes("?") ? "&" : "?"}_=${Math.floor(Date.now() / SNAPSHOT_EVERY)}`;
}

/** Keeps a background picture fresh while the element is on screen; loads first, then swaps (no flicker). */
export function keepSnapshot(el, art, getState) {
  let shown = "";
  let seen = false;
  let misses = 0;
  const load = () => {
    if (document.hidden) return;
    const url = snapshotUrl(getState());
    if (!url || url === shown) return;
    const img = new Image();
    img.onload = () => {
      shown = url;
      art.style.backgroundImage = `url("${url}")`;
      el.classList.add("has-art");
    };
    img.src = url;
  };
  // First picture as soon as the tile is on the page.
  const first = () => {
    if (el.isConnected) {
      seen = true;
      load();
    } else if (++misses < 20) setTimeout(first, 150);
  };
  first();
  const timer = setInterval(() => {
    if (el.isConnected) {
      seen = true;
      load();
    } else if (seen || ++misses > 40) clearInterval(timer); // gone, or never shown
  }, SNAPSHOT_EVERY);
  return load;
}

/** Home Assistant's own stream player (WebRTC, HLS or MJPEG, whatever the camera offers). */
export async function streamElement() {
  if (!customElements.get("ha-camera-stream")) {
    try {
      // Building a picture card makes HA load its camera player.
      const helpers = await window.loadCardHelpers?.();
      helpers?.createCardElement({ type: "picture-entity", entity: "camera.none", camera_view: "live" });
      await Promise.race([customElements.whenDefined("ha-camera-stream"), new Promise((r) => setTimeout(r, 4000))]);
    } catch {
      /* fall back to snapshots */
    }
  }
  return customElements.get("ha-camera-stream") ? document.createElement("ha-camera-stream") : null;
}

// Cameras whose normal stream gave no picture here (for example WebRTC through a tunnel): the next
// try goes straight to MJPEG.
const NEEDS_MJPEG = new Map(); // entity id -> when its normal stream last showed nothing
const WATCHDOG_MS = 6000;

/**
 * How long a camera stays on MJPEG after its normal stream gave no picture. The reason is usually
 * a passing one: Home Assistant was still starting, go2rtc had not picked the camera up yet, the
 * network hiccuped. Nobody reloads the page on a wall tablet for days, so a note that never
 * expired kept a camera on the slow path for good - and MJPEG is the path a reverse proxy cuts
 * off after its read timeout. That is what made the cameras look dead most of the time.
 */
export const MJPEG_NOTE_MS = 600000;

/** Whether this camera skips the normal player for now. An expired note is forgotten here. */
export function prefersMjpeg(id, now = Date.now()) {
  const at = NEEDS_MJPEG.get(id);
  if (at === undefined) return false;
  if (now - at < MJPEG_NOTE_MS) return true;
  NEEDS_MJPEG.delete(id);
  return false;
}

/** Remembers that the normal player showed nothing for this camera. */
export const noteMjpeg = (id, now = Date.now()) => void NEEDS_MJPEG.set(id, now);

/** Forgets every note, so the fast path is tried again right away. */
export const forgetMjpeg = () => NEEDS_MJPEG.clear();

/**
 * How many rounds of WATCHDOG_MS a stream gets to show its first picture before the panel gives up
 * and falls back to MJPEG. HLS is often 4K and slow to start. WebRTC normally connects at once -
 * but not while Home Assistant or go2rtc is still coming up, and with a single round one bad
 * moment was enough to send the camera down the slow path.
 */
export const streamRounds = (isHls) => (isHls ? 3 : 2);

/**
 * A picture that ran and then froze is given this long before the stream is started over. Home
 * Assistant lets a stream die after a while (a camera reconnects, ffmpeg gives up, a WebRTC session
 * ends) and nothing on the page notices: the last frame simply stands there. On a wall tablet, where
 * nobody reloads for days, that is what makes the cameras look dead most of the time.
 */
export const STALL_MS = 12000;

/**
 * How long to wait before starting over, after `tries` restarts that did not help. A camera that is
 * really gone must not be hammered, so the wait doubles up to five minutes; one that comes back is
 * picked up again within a quarter of a minute.
 */
export const stallWait = (tries) => Math.min(300000, STALL_MS * 2 ** Math.max(0, tries || 0));

export function findMedia(root) {
  if (!root) return null;
  for (const e of root.querySelectorAll("*")) {
    if (e.tagName === "VIDEO" || e.tagName === "IMG") return e;
    if (e.shadowRoot) {
      const x = findMedia(e.shadowRoot);
      if (x) return x;
    }
  }
  return null;
}

const hasPicture = (m) => !!m && (m.tagName === "VIDEO" ? m.readyState >= 2 && m.videoWidth > 0 : m.naturalWidth > 0);

/** The shape of a picture element (width / height), or null while it has none. */
export function mediaAspect(m) {
  const w = m?.videoWidth || m?.naturalWidth;
  const hgt = m?.videoHeight || m?.naturalHeight;
  return w && hgt ? Number((w / hgt).toFixed(4)) : null;
}

/**
 * Does this picture element carry sound? `true`, `false` or `null` while nothing
 * says yet. An MJPEG picture never has any; a WebRTC stream says it straight out;
 * Safari lists its tracks, Firefox has a flag, and Chrome only counts decoded
 * bytes, which stay at zero for the first seconds of playback.
 */
export function mediaHasAudio(m) {
  if (!m) return null;
  if (m.tagName === "IMG") return false;
  const webrtc = m.srcObject?.getAudioTracks?.();
  if (webrtc) return webrtc.length > 0;
  if (m.audioTracks) return m.audioTracks.length > 0 ? true : m.readyState >= 2 ? false : null;
  if (typeof m.mozHasAudio === "boolean") return m.mozHasAudio;
  if (m.webkitAudioDecodedByteCount > 0) return true;
  return null;
}

/**
 * Keeps `--ar` on `el` at the camera's own shape, measured from the live picture.
 * A still can come from a substream with another shape, so the live one wins;
 * until it arrives, `--ar` keeps its default from the stylesheet (16/9).
 *
 * `fillSelector`: while `el` sits inside such an element the frame has a fixed
 * shape of its own, so the picture is made to fill it (HA's player letterboxes
 * it otherwise) and measuring keeps running.
 *
 * `fit`: the object-fit for the picture itself. Worth setting to "contain" when
 * the frame follows --ar: until the first measurement the frame is still 16/9,
 * and HA's player sits in its own shadow DOM where the stylesheet cannot reach
 * it. Returns a function that stops the measuring.
 */
export function trackAspect(el, player, { fillSelector = "", fit = "", every = 1000, maxTries = 30 } = {}) {
  let tries = 0;
  const timer = setInterval(() => {
    const m = findMedia(player) || findMedia(player?.shadowRoot);
    // Looked up every round, not once: the element is usually measured before it is on the page.
    const fills = !!fillSelector && !!el.closest(fillSelector);
    if (m && (fills || fit)) Object.assign(m.style, { objectFit: fills ? "cover" : fit, width: "100%", height: "100%" });
    const ar = mediaAspect(m);
    if (ar) {
      el.style.setProperty("--ar", String(ar));
      el.classList.add("live-sized");
    }
    if ((ar && !fills) || ++tries > maxTries || (!el.isConnected && tries > 5)) clearInterval(timer);
  }, every);
  return () => clearInterval(timer);
}

/**
 * A moving picture that keeps working: HA's player first, MJPEG when that shows nothing.
 * `muted: false` asks for the camera's sound (only the baby monitor does). The picture
 * then still starts without it and `setMuted(false)` is tried once frames arrive, because
 * a browser blocks autoplay with sound and the picture would be lost with it.
 */
export function liveVideo(ctx, entityId, { controls = false, muted = true } = {}) {
  const wrap = h("div", { class: "hp-live-wrap" });
  let player = null;
  let mjpeg = null;
  let watchdog = null;
  let wantMuted = true;
  let retry = null;

  const startMjpeg = () => {
    noteMjpeg(entityId);
    player?.remove();
    player = null;
    // No token yet is not a dead end: after a restart of Home Assistant the camera's token arrives a
    // moment later, and before this the picture stayed black until someone reloaded the page.
    mjpeg = h("img", { class: "hp-cam-live", alt: "" });
    let lastToken = null;
    let fails = 0;
    const later = (ms) => {
      clearTimeout(retry);
      retry = setTimeout(connect, ms);
    };
    // The token rotates every few minutes; reconnect with the current one, but only while
    // it is surely valid (see tokenFresh). The same token again waits longer each time.
    const connect = () => {
      if (!mjpeg) return;
      const token = safeToken(ctx.hass.states[entityId]);
      if (!token) return later(3000);
      fails = token === lastToken ? fails + 1 : 0;
      lastToken = token;
      mjpeg.src = `/api/camera_proxy_stream/${entityId}?token=${token}&_=${Date.now()}`;
    };
    mjpeg.onerror = () => later(Math.min(60000, 3000 * 2 ** fails));
    connect();
    wrap.append(mjpeg);
  };

  const start = async () => {
    const st = ctx.hass.states[entityId];
    if (!st || st.state === "unavailable") return;
    if (prefersMjpeg(entityId)) return startMjpeg();
    const el = await streamElement();
    if (!el) return startMjpeg();
    player = el;
    el.hass = ctx.hass;
    el.stateObj = st;
    el.controls = controls;
    el.muted = wantMuted;
    el.classList.add("hp-cam-live");
    wrap.append(el);
    // Both types get more than one round: see streamRounds.
    const check = (round) => {
      if (!wrap.isConnected || !player) return;
      if (hasPicture(findMedia(player.shadowRoot))) return;
      const hls = !!player.shadowRoot?.querySelector("ha-hls-player");
      if (round < streamRounds(hls)) watchdog = setTimeout(() => check(round + 1), WATCHDOG_MS);
      else startMjpeg();
    };
    watchdog = setTimeout(() => check(1), WATCHDOG_MS);
  };
  const mediaNow = () => mjpeg || findMedia(player?.shadowRoot) || findMedia(player);
  /** Sound on or off. Answers `true` when the browser refused to play with sound. */
  wrap.setMuted = async (on) => {
    wantMuted = on;
    if (player) player.muted = on;
    const media = mediaNow();
    if (!media || media.tagName !== "VIDEO") return false;
    media.muted = on;
    try {
      await media.play();
    } catch {
      if (!on) return true; // NotAllowedError: the browser wants a tap of its own
    }
    return !on && media.paused;
  };
  wrap.muted = () => wantMuted;
  wrap.hasAudio = () => mediaHasAudio(mediaNow());
  wrap.playing = () => played;
  wrap.update = (hass) => {
    if (!player) return;
    player.hass = hass;
    const st = hass.states[entityId];
    if (st && player.stateObj !== st) player.stateObj = st;
  };
  wrap.stop = () => {
    clearTimeout(watchdog);
    clearTimeout(retry);
    if (mjpeg) {
      mjpeg.onerror = null;
      mjpeg.src = "";
    }
    wrap.replaceChildren();
    player = null;
    mjpeg = null;
  };
  // Leaving the page drops the element; close its stream then (an MJPEG picture keeps loading otherwise).
  // It also marks the picture as "playing" while frames really arrive, so a Live badge can tell the truth.
  let seen = false;
  let lastFrame = 0;
  let lastTime = -1;
  let played = false;
  let stalled = 0; // since when the picture has been standing still
  let tries = 0; // restarts that did not help
  let lastTry = 0;
  const guard = setInterval(() => {
    tokenFresh(ctx.hass.states[entityId]); // notes a new token as soon as it arrives
    const media = mjpeg || findMedia(player?.shadowRoot);
    let ok = hasPicture(media);
    if (ok && media?.tagName === "VIDEO") {
      // A video only counts while its time moves on (a frozen stream keeps its last picture).
      if (media.currentTime !== lastTime) { lastTime = media.currentTime; lastFrame = Date.now(); }
      ok = !media.paused && Date.now() - lastFrame < 4000;
      // HA's player can swap the video element (another stream type): keep the chosen sound.
      if (media.muted !== wantMuted) media.muted = wantMuted;
    }
    wrap.classList.toggle("playing", ok);
    // A picture that ran and then froze: start over. Only after it played once, so this never fights
    // with the watchdog that is still waiting for the first frame.
    if (ok) {
      stalled = 0;
      if (lastTry && Date.now() - lastTry > 120000) tries = 0; // it held for two minutes: forgiven
    } else if (played && wrap.isConnected) {
      if (!stalled) stalled = Date.now();
      else if (Date.now() - stalled > stallWait(tries)) {
        stalled = 0;
        tries += 1;
        lastTry = Date.now();
        wrap.stop();
        start();
      }
    }
    if (ok && !played) {
      played = true;
      if (!muted) wrap.setMuted(false).then((no) => { if (no) wrap.setMuted(true); });
      wrap.onPlay?.();
    }
    if (wrap.isConnected) seen = true;
    else if (seen) {
      clearInterval(guard);
      wrap.stop();
    }
  }, 1000);
  start();
  return wrap;
}

// Pan and tilt buttons of a camera: Tapo Control (move_up …) and Home Assistant's TP-Link (pan_left, tilt_up …).
const MOVE = { move_up: "up", tilt_up: "up", move_down: "down", tilt_down: "down", move_left: "left", pan_left: "left", move_right: "right", pan_right: "right" };
const MOVE_RX = /_(move_up|move_down|move_left|move_right|pan_left|pan_right|tilt_up|tilt_down)$/;
export const CAM_DIRS = ["up", "left", "right", "down"];
/** How long a tap turns a camera that moves until it is stopped (Reolink). */
export const CAM_STEP_MS = 400;

/**
 * What the camera popup can control on the camera's own device, found through the registry (so also when
 * those tiles are hidden): { move: { up, down, left, right } (button ids), lights: [...], sirens: [...] }.
 * Switches stay out: camera integrations have many (privacy, motion detection …). null without a device.
 */
/** Reolink: ptz_* buttons move until ptz_stop comes; guard_go_to is the home position. */
const REOLINK_MOVE = { ptz_up: "up", ptz_down: "down", ptz_left: "left", ptz_right: "right" };

/**
 * The device a camera takes its controls from: picked under Settings → Security → Cameras
 * (house setting camControl, for a Reolink camera shown through Frigate), otherwise its own.
 */
export const controlDevice = (hass, camId, picks = {}) => (picks?.[camId] && hass.devices?.[picks[camId]] ? picks[camId] : hass.entities?.[camId]?.device_id || null);

/**
 * What a camera can be steered with, from the entities of its device: move buttons (move_*, pan_*, tilt_*,
 * Reolink's ptz_*, with ptz_stop to end a move), a home position (guard_go_to), presets (select ptz_preset),
 * floodlights and sirens. Lights with an entity category (a status LED) are left out. Null without any.
 */
export function camControls(hass, camId, picks = {}) {
  const dev = controlDevice(hass, camId, picks);
  if (!dev) return null;
  const move = {};
  const lights = [];
  const sirens = [];
  let stop = null;
  let home = null;
  let presets = null;
  for (const e of Object.values(hass.entities || {})) {
    if (e.device_id !== dev || e.disabled_by || !hass.states[e.entity_id]) continue;
    const id = e.entity_id;
    const d = id.split(".")[0];
    const tk = e.translation_key;
    if (d === "button") {
      if (tk === "ptz_stop") stop = id;
      else if (tk === "guard_go_to") home = id;
      else if (REOLINK_MOVE[tk]) { if (!move[REOLINK_MOVE[tk]]) move[REOLINK_MOVE[tk]] = id; }
      else {
        const key = MOVE[tk] ? tk : id.match(MOVE_RX)?.[1];
        if (key && !move[MOVE[key]]) move[MOVE[key]] = id;
      }
    } else if (d === "select" && tk === "ptz_preset") presets = id;
    else if (d === "light" && !e.entity_category) lights.push(id);
    else if (d === "siren") sirens.push(id);
  }
  const found = Object.keys(move).length || home || presets || lights.length || sirens.length;
  return found ? { move, stop, home, presets, lights: lights.sort(), sirens: sirens.sort() } : null;
}

/** Devices that have something to steer a camera with, for the picker in the settings: [{ id, name }]. */
export function controlDevices(hass) {
  const steer = (e) => (e.entity_id.startsWith("button.") && (MOVE[e.translation_key] || REOLINK_MOVE[e.translation_key] || e.translation_key === "guard_go_to" || MOVE_RX.test(e.entity_id)))
    || (e.entity_id.startsWith("select.") && e.translation_key === "ptz_preset");
  const ids = new Set(Object.values(hass.entities || {}).filter((e) => e.device_id && !e.disabled_by && steer(e)).map((e) => e.device_id));
  return [...ids].map((d) => ({ id: d, name: hass.devices?.[d]?.name_by_user || hass.devices?.[d]?.name || d }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The controls for the popup: a cross over the picture and chips for light and siren, live through update(hass). */
function camControlEls(ctx, camId) {
  const c = camControls(ctx.hass, camId, ctx.settings?.s?.camControl);
  if (!c) return { pad: null, chips: null, update: () => {} };
  const press = (id) => ctx.hass.callService("button", "press", { entity_id: id });
  let pad = null;
  if (Object.keys(c.move).length || c.home) {
    const dirs = CAM_DIRS.filter((d) => c.move[d]).map((d) => {
      const b = h("button", { class: `hp-round ghost hp-rc-${d}`, "aria-label": t(`rc_${d}`) }, icon(`mdi:chevron-${d}`));
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        press(c.move[d]);
        // A Reolink camera keeps turning until it is told to stop: one tap is a short step.
        if (c.stop) setTimeout(() => press(c.stop), CAM_STEP_MS);
      });
      return b;
    });
    const home = c.home ? h("button", { class: "hp-round ghost hp-rc-ok", "aria-label": t("rc_home") }, icon("mdi:home-outline")) : null;
    home?.addEventListener("click", (e) => { e.stopPropagation(); press(c.home); });
    pad = h("div", { class: "hp-rc-pad hp-cam-pad" }, ...dirs, home);
  }
  const chips = [];
  const updaters = [];
  for (const id of c.lights) {
    const b = h("button", { class: "hp-chip hp-cam-ctl" }, icon("mdi:light-flood-down"), h("span", {}, t("cam_light")));
    b.addEventListener("click", () => ctx.hass.callService("light", "toggle", { entity_id: id }));
    updaters.push((hs) => b.classList.toggle("active", hs.states[id]?.state === "on"));
    chips.push(b);
  }
  for (const id of c.sirens) {
    const label = h("span", {}, t("cam_siren"));
    const b = h("button", { class: "hp-chip hp-cam-ctl siren" }, icon("mdi:alarm-light-outline"), label);
    // Switching it on takes two taps (a siren is loud); off takes one.
    twoTap(b, () => ctx.hass.callService("siren", ctx.hass.states[id]?.state === "on" ? "turn_off" : "turn_on", { entity_id: id }),
      t("pk_tap_again"), () => ctx.hass.states[id]?.state !== "on");
    updaters.push((hs) => b.classList.toggle("active", hs.states[id]?.state === "on"));
    chips.push(b);
  }
  // Presets (Reolink): one chip each, the current one lit.
  if (c.presets) {
    for (const opt of ctx.hass.states[c.presets]?.attributes.options || []) {
      const b = h("button", { class: "hp-chip hp-cam-ctl" }, icon("mdi:map-marker-outline"), h("span", {}, opt));
      b.addEventListener("click", () => ctx.hass.callService("select", "select_option", { entity_id: c.presets, option: opt }));
      updaters.push((hs) => b.classList.toggle("active", hs.states[c.presets]?.state === opt));
      chips.push(b);
    }
  }
  const update = (hs) => updaters.forEach((u) => u(hs));
  update(ctx.hass);
  return { pad, chips: chips.length ? h("div", { class: "hp-cam-ctls" }, ...chips) : null, update };
}

export function openCamera(ctx, entityId) {
  const hass = ctx.hass;
  if (!hass.states[entityId]) return;
  const visible = () => {
    const all = ctx.securityItems ? ctx.securityItems() : ctx.model.security;
    const cams = all.filter((id) => id.startsWith("camera.") && ctx.hass.states[id]);
    return cams.includes(entityId) ? cams : [entityId, ...cams];
  };
  let current = entityId;
  const areaName = (id) => ctx.model.areaById.get(ctx.model.areaOf[id])?.name;

  // Zoom (#134): the picture sits in its own layer that moves and scales, the frame stays put.
  const zin = h("div", { class: "hp-zoom-in" });
  const view = h("div", { class: "hp-cam-view" }, zin);
  const zoom = attachZoom(view, zin);
  const full = h("button", { class: "hp-round ghost", "aria-label": t("fullscreen"), title: t("fullscreen") }, icon("mdi:fullscreen"));
  const sheet = openSheet(ctx, { title: "", subtitle: "", cls: "camera", actions: full });
  full.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else view.requestFullscreen?.().catch(() => {});
  });
  const picks = h("div", { class: "hp-cam-picks" });
  const more = h("button", { class: "hp-btn ghost" }, icon("mdi:dots-horizontal"), t("more_in_ha"));
  more.addEventListener("click", () => {
    sheet.close();
    openMoreInfo(ctx.root, current);
  });
  // Pan/tilt over the picture, floodlight and siren below it: from the camera's own device.
  const stage = h("div", { class: "hp-cam-stage" }, view);
  const ctlBox = h("div", { class: "hp-cam-ctlbox" });
  let controls = { update: () => {} };
  sheet.body.append(stage, ctlBox, picks, h("div", { class: "hp-sheet-actions" }, more));

  let player = null;
  let snapTimer = null;
  const show = async (id) => {
    current = id;
    const st = ctx.hass.states[id];
    sheet.head.querySelector(".hp-sheet-title").textContent = entityName(ctx.hass, id, areaName(id));
    sheet.head.querySelector(".hp-sheet-sub")?.remove();
    const sub = areaName(id);
    if (sub) sheet.head.querySelector(".hp-sheet-titles").append(h("div", { class: "hp-sheet-sub" }, sub));
    clearInterval(snapTimer);
    zoom.reset();
    zin.replaceChildren(h("div", { class: "hp-cam-loading" }, icon("mdi:cctv"), t("loading")));
    // A still picture right away, the live stream on top as soon as it runs.
    const still = h("img", { class: "hp-cam-still", alt: "" });
    const url = snapshotUrl(st);
    if (url) still.src = url;
    still.onload = () => view.querySelector(".hp-cam-loading")?.remove();
    zin.append(still);
    snapTimer = setInterval(() => {
      const u = snapshotUrl(ctx.hass.states[current]);
      if (u && u !== still.src) still.src = u;
    }, SNAPSHOT_EVERY);

    player?.stop();
    player = null;
    if (st && st.state !== "unavailable") {
      player = liveVideo(ctx, id, { controls: true });
      zin.append(player);
    } else if (st?.state === "unavailable") {
      zin.append(h("div", { class: "hp-cam-loading" }, icon("mdi:cctv-off"), t("unavailable")));
    }
    picks.querySelectorAll(".hp-chip").forEach((b) => b.classList.toggle("active", b.dataset.id === id));
    stage.querySelector(".hp-cam-pad")?.remove();
    controls = camControlEls(ctx, id);
    if (controls.pad) stage.append(controls.pad);
    ctlBox.replaceChildren(...(controls.chips ? [controls.chips] : []));
  };

  const cams = visible();
  if (cams.length > 1) {
    for (const id of cams) {
      const b = h("button", { class: "hp-chip", dataset: { id } }, icon("mdi:cctv"), entityName(ctx.hass, id, areaName(id)));
      b.addEventListener("click", () => show(id));
      picks.append(b);
    }
  }

  sheet.updaters.push((hs) => {
    player?.update(hs);
    controls.update(hs);
  });
  const close = sheet.close;
  sheet.close = once(() => {
    clearInterval(snapTimer);
    player?.stop();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    zoom.reset();
    zin.replaceChildren();
    close();
  });
  show(entityId);
}

/** Security page: a tap on a camera opens its live picture over the whole screen. Swipe or arrows for the next camera. */
export function openCameraFull(ctx, entityId, list = [entityId], { title: heading = "", subtitle = "", actions = [], limit = 10 * 60 * 1000, cls = "", sound = false } = {}) {
  if (!ctx.hass.states[entityId]) return;
  const cams = list.includes(entityId) ? list : [entityId, ...list];
  let idx = cams.indexOf(entityId);
  const areaName = (id) => ctx.model.areaById.get(ctx.model.areaOf[id])?.name;
  const zin = h("div", { class: "hp-zoom-in" });
  const stage = h("div", { class: "hp-camfull-stage" }, zin);
  const zoom = attachZoom(stage, zin);
  const title = h("div", { class: "hp-camfull-name" });
  const closeBtn = h("button", { class: "hp-round", "aria-label": t("cam_close"), title: t("cam_close") }, icon("mdi:close"));
  const prev = h("button", { class: "hp-round hp-camfull-nav prev", "aria-label": "‹" }, icon("mdi:chevron-left"));
  const next = h("button", { class: "hp-round hp-camfull-nav next", "aria-label": "›" }, icon("mdi:chevron-right"));
  const root = h("div", { class: `hp-camfull ${cls}`, role: "dialog", "aria-modal": "true", tabindex: "-1" },
    stage, h("div", { class: "hp-camfull-bar" }, h("i", { class: "hp-live-dot" }), heading ? h("div", { class: "hp-camfull-heading" }, h("b", {}, heading), title) : title, closeBtn),
    actions.length ? h("div", { class: "hp-camfull-actions" }, actions) : null,
    cams.length > 1 ? prev : null, cams.length > 1 ? next : null);

  let player = null;
  let snapTimer = null;
  let idle = null;
  // Fork da casa: com mais de uma câmera (e sem botões de campainha ou babá), as outras ficam numa faixa
  // embaixo, em fotos que se renovam a cada 10 s; um toque numa delas troca a câmera grande.
  const useStrip = cams.length > 1 && !actions.length;
  const strip = h("div", { class: "hp-camfull-strip" });
  const thumbs = new Map();
  const thumb = (id) => {
    if (thumbs.has(id)) return thumbs.get(id);
    const img = h("img", { class: "hp-cam-still", alt: "" });
    const b = h("button", { class: "hp-camfull-thumb", dataset: { id } }, img, h("span", {}, camLabel(ctx.hass, id, () => entityName(ctx.hass, id, areaName(id)))));
    b.refresh = () => {
      const st = ctx.hass.states[id];
      b.classList.toggle("unavail", !st || st.state === "unavailable");
      const u = snapshotUrl(st);
      if (u && img.getAttribute("src") !== u) img.src = u;
    };
    b.addEventListener("click", (e) => { e.stopPropagation(); show(cams.indexOf(id)); wake(); });
    thumbs.set(id, b);
    return b;
  };
  const drawStrip = () => {
    if (!useStrip) return;
    const els = cams.filter((_, j) => j !== idx).map(thumb);
    strip.replaceChildren(...els);
    els.forEach((b) => b.refresh());
    strip.scrollLeft = 0;
  };
  let thumbTimer = null;
  if (useStrip) {
    root.classList.add("has-strip");
    root.append(strip);
    thumbTimer = setInterval(() => strip.childNodes.forEach((b) => b.refresh?.()), SNAPSHOT_EVERY);
  }
  // Pan, tilt, presets, light and siren of the camera on show (#80), over the picture; they fade with the bar.
  const ctlBox = h("div", { class: "hp-camfull-ctl" });
  root.append(ctlBox);
  let controls = null;
  const show = (i) => {
    idx = (i + cams.length) % cams.length;
    const id = cams[idx];
    const st = ctx.hass.states[id];
    title.textContent = subtitle || camLabel(ctx.hass, id, () => entityName(ctx.hass, id, areaName(id)));
    controls = camControlEls(ctx, id);
    ctlBox.replaceChildren(...[controls.pad, controls.chips].filter(Boolean));
    player?.stop();
    player = null;
    clearInterval(snapTimer);
    const still = h("img", { class: "hp-cam-still", alt: "" });
    const url = snapshotUrl(st);
    if (url) still.src = url;
    zoom.reset();
    zin.replaceChildren(still);
    snapTimer = setInterval(() => {
      const u = snapshotUrl(ctx.hass.states[id]);
      if (u && u !== still.src) still.src = u;
    }, SNAPSHOT_EVERY);
    if (st && st.state !== "unavailable") {
      const p = liveVideo(ctx, id, { muted: !sound });
      player = p;
      p.onPlay = () => api.onPlay?.();
      zin.append(p);
      // HA's player puts its picture at the top; centre it like the still underneath.
      let tries = 0;
      const fit = setInterval(() => {
        const m = findMedia(p) || findMedia(p.shadowRoot);
        if (m) Object.assign(m.style, { objectFit: "contain", width: "100%", height: "100%" });
        if (player !== p || ++tries > 20) clearInterval(fit);
      }, 500);
    }
    drawStrip();
  };
  // Controls fade out after a few seconds; any touch brings them back.
  const wake = () => {
    root.classList.remove("calm");
    clearTimeout(idle);
    idle = setTimeout(() => root.classList.add("calm"), 4000);
  };
  const api = {
    update(hass) { player?.update(hass); controls?.update(hass); },
    // Sound, for the view that asked for it (the baby monitor).
    setMuted(on) { return player ? player.setMuted(on) : Promise.resolve(false); },
    muted() { return player ? player.muted() : true; },
    hasAudio() { return player ? player.hasAudio() : null; },
    playing() { return !!player?.playing(); },
    // Only once, like the popups: a tap while it fades out must not close a second time.
    close: once(() => {
      clearInterval(snapTimer);
      clearInterval(thumbTimer);
      clearTimeout(idle);
      clearTimeout(api._limit);
      zoom.reset();
      player?.stop();
      ctx.sheets.delete(api);
      document.removeEventListener("keydown", onKey, true);
      root.classList.remove("open");
      // Taps go through right away, the view itself stays for the fade.
      root.classList.add("closing");
      setTimeout(() => root.remove(), 200);
    }),
  };
  const onKey = (e) => {
    if (e.key === "Escape") api.close();
    else if (e.key === "ArrowRight") show(idx + 1);
    else if (e.key === "ArrowLeft") show(idx - 1);
    else return;
    e.stopPropagation();
  };
  closeBtn.addEventListener("click", (e) => { e.stopPropagation(); api.close(); });
  prev.addEventListener("click", (e) => { e.stopPropagation(); show(idx - 1); wake(); });
  next.addEventListener("click", (e) => { e.stopPropagation(); show(idx + 1); wake(); });
  let sx = null;
  root.addEventListener("pointerdown", (e) => { sx = e.clientX; wake(); });
  root.addEventListener("pointerup", (e) => {
    if (sx === null || e.target.closest(".hp-camfull-actions, .hp-camfull-strip")) return;
    const dx = e.clientX - sx;
    sx = null;
    // Zoomed in, a finger moves the picture; a pinch is no swipe either (#134).
    if (zoom.scale() > 1 || zoom.pinched()) return;
    if (Math.abs(dx) > 60 && cams.length > 1) show(idx + (dx < 0 ? 1 : -1));
  });
  document.addEventListener("keydown", onKey, true);
  ctx.layer.append(root);
  ctx.sheets.add(api);
  // A live stream left open on a wall tablet would run all day: close after 10 minutes (doorbell: 2).
  api._limit = setTimeout(() => api.close(), limit);
  show(idx);
  wake();
  requestAnimationFrame(() => root.classList.add("open"));
  return api;
}
