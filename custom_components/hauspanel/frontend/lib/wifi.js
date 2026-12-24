// Guest Wi-Fi card (A301, #213): a QR code a phone's camera joins the network with. The password comes from a
// helper (so it follows a password that changes) or is typed in. House setting guestWifi:
// { ssid, sec: "WPA"|"WEP"|"nopass", pwEntity, pw, hidden, showPw }.
import { h, icon, toggleSwitch } from "./util.js";
import { openSheet } from "./dialogs.js";
import { showChangeButtons } from "./editlock.js";
import { qrcodegen } from "./qrcode.js";
import { t } from "./i18n.js";

export const WIFI_KEY = "card:wifi";
const PW_DOMAINS = ["input_text", "text", "sensor"];
const GONE = new Set(["unknown", "unavailable", ""]);

/** The text a phone reads from the code: WIFI:T:WPA;S:name;P:password;H:true;; with \\ ; , : " escaped. */
export function wifiString({ ssid, sec = "WPA", pw = "", hidden = false }) {
  const esc = (v) => String(v ?? "").replace(/([\\;,:"])/g, "\\$1");
  return `WIFI:T:${sec};S:${esc(ssid)};${sec === "nopass" ? "" : `P:${esc(pw)};`}${hidden ? "H:true;" : ""};`;
}

/** What the card shows now, or null without a network name. `missing`: the helper has no password at the moment. */
export function wifiInfo(hass, cfg) {
  const ssid = String(cfg?.ssid || "").trim();
  if (!ssid) return null;
  const sec = ["WEP", "nopass"].includes(cfg.sec) ? cfg.sec : "WPA";
  let pw = "";
  if (sec !== "nopass") {
    const v = cfg.pwEntity ? hass?.states?.[cfg.pwEntity]?.state : cfg.pw;
    pw = GONE.has(v ?? "") ? "" : String(v);
  }
  const missing = sec !== "nopass" && !pw;
  return { ssid, sec, pw, missing, text: missing ? null : wifiString({ ssid, sec, pw, hidden: !!cfg.hidden }) };
}

/** The code's dark squares as one SVG path; a level or mask of its own only for the tests. */
export function qrMatrix(text, { mask = -1, boost = true } = {}) {
  const segs = qrcodegen.QrSegment.makeSegments(text);
  return qrcodegen.QrCode.encodeSegments(segs, qrcodegen.QrCode.Ecc.MEDIUM, 1, 40, mask, boost);
}

/** Always black on white with the four empty squares around it, also in the dark look: that is what cameras read. */
export function qrSvg(text) {
  const qr = qrMatrix(text);
  const n = qr.size + 8;
  let d = "";
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  const box = h("div", { class: "hp-qr" });
  box.innerHTML = `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#000" d="${d}"/></svg>`;
  return box;
}

/** The card for a page, a room or the favourites. */
export function wifiCard(ctx, { minus } = {}) {
  const code = h("div", { class: "hp-wifi-code" });
  const sub = h("div", { class: "hp-tile-state" });
  const name = h("div", { class: "hp-tile-name" });
  const el = h("div", { class: "hp-card hp-sumcard hp-wificard", dataset: { key: WIFI_KEY }, tabindex: "0", role: "button" },
    h("div", { class: "hp-wifi-text" }, h("div", { class: "hp-tile-icon" }, icon("mdi:wifi")), h("div", { class: "hp-tile-text" }, name, sub)), code);
  if (minus) el.append(minus);
  const open = () => { if (!ctx.editing) openWifi(ctx); };
  el.addEventListener("click", open);
  el.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
  let last = null;
  el.update = (hass) => {
    const i = wifiInfo(hass, ctx.settings.s.guestWifi);
    const sig = i ? `${i.ssid}|${i.text}` : "";
    if (sig === last) return;
    last = sig;
    name.textContent = i?.ssid || t("wifi_guest");
    sub.textContent = i?.missing ? t("wifi_no_pw") : t("wifi_scan");
    code.replaceChildren(...(i?.text ? [qrSvg(i.text)] : []));
  };
  el.update(ctx.hass);
  return el;
}

/** The code large, with the name and the password to type. */
export function openWifi(ctx) {
  const cfg = () => ctx.settings.s.guestWifi;
  const gear = showChangeButtons(ctx) && ctx.hass?.user?.is_admin
    ? h("button", { class: "hp-round ghost", "aria-label": t("settings"), title: t("settings") }, icon("mdi:cog-outline")) : null;
  const sheet = openSheet(ctx, { title: t("wifi_guest"), subtitle: t("wifi_scan"), cls: "small wifi", actions: gear });
  gear?.addEventListener("click", () => { sheet.close(); setupWifi(ctx, () => openWifi(ctx)); });
  let last = null;
  const update = (hass) => {
    const i = wifiInfo(hass, cfg());
    const sig = JSON.stringify([i, cfg()?.showPw]);
    if (sig === last) return;
    last = sig;
    const line = (label, v, cls = "") => h("div", { class: "hp-wifi-line" }, h("small", {}, label), h("b", { class: cls }, v));
    sheet.body.replaceChildren(...(!i ? [h("div", { class: "hp-empty" }, t("wifi_no_pw"))] : [
      i.text ? qrSvg(i.text) : h("div", { class: "hp-empty" }, t("wifi_no_pw")),
      line(t("wifi_name"), i.ssid),
      ...(i.pw && cfg()?.showPw !== false ? [line(t("wifi_pw"), i.pw, "pw")] : []),
    ]));
  };
  update(ctx.hass);
  sheet.updaters.push(update);
}

/** Sets the card up; `after` runs once it is stored. */
export function setupWifi(ctx, after) {
  const cur = { sec: "WPA", showPw: true, ...(ctx.settings.s.guestWifi || {}) };
  const sheet = openSheet(ctx, { title: t("wifi_guest"), cls: "small wifi-setup" });
  const nameOf = (id) => ctx.hass.states[id]?.attributes.friendly_name || id;
  const field = (label, el, hint) => h("label", { class: "hp-wifi-field" }, h("span", {}, label), el, hint ? h("small", { class: "hp-muted" }, hint) : null);
  const ssid = h("input", { class: "hp-input", type: "text", value: cur.ssid || "", autocapitalize: "off", autocomplete: "off" });
  const sec = h("select", { class: "hp-select" }, h("option", { value: "WPA" }, "WPA / WPA2 / WPA3"), h("option", { value: "WEP" }, "WEP"), h("option", { value: "nopass" }, t("wifi_open")));
  sec.value = cur.sec;
  const ids = Object.keys(ctx.hass.states).filter((id) => PW_DOMAINS.includes(id.split(".")[0]) && !["measurement", "total", "total_increasing"].includes(ctx.hass.states[id].attributes.state_class) && !ctx.hass.states[id].attributes.unit_of_measurement && !ctx.hass.states[id].attributes.device_class);
  // Text helpers first, then text sensors.
  ids.sort((a, b) => Number(a.startsWith("sensor.")) - Number(b.startsWith("sensor.")) || nameOf(a).localeCompare(nameOf(b)));
  const from = h("select", { class: "hp-select" }, h("option", { value: "" }, t("wifi_pw_typed")), ...ids.map((id) => h("option", { value: id }, `${nameOf(id)} (${id})`)));
  if (cur.pwEntity && !ids.includes(cur.pwEntity)) from.append(h("option", { value: cur.pwEntity }, cur.pwEntity));
  from.value = cur.pwEntity || "";
  const pw = h("input", { class: "hp-input", type: "text", value: cur.pw || "", autocapitalize: "off", autocomplete: "off", spellcheck: "false" });
  const pwRow = field(t("wifi_pw"), pw, t("wifi_pw_hint"));
  const fromRow = field(t("wifi_pw_from"), from);
  const check = () => { fromRow.hidden = sec.value === "nopass"; pwRow.hidden = sec.value === "nopass" || !!from.value; };
  sec.addEventListener("change", check);
  from.addEventListener("change", check);
  const flag = (key, label) => {
    const sw = toggleSwitch(!!cur[key], () => { cur[key] = !cur[key]; sw.classList.toggle("on", cur[key]); });
    return h("div", { class: "hp-set-row" }, h("div", { class: "hp-set-label" }, h("span", {}, label)), sw);
  };
  const ok = h("button", { class: "hp-btn primary" }, t("save"));
  ok.addEventListener("click", () => {
    const name = ssid.value.trim();
    if (!name) { ssid.focus(); return; }
    const next = { ssid: name, sec: sec.value, hidden: !!cur.hidden, showPw: !!cur.showPw };
    if (sec.value !== "nopass") { if (from.value) next.pwEntity = from.value; else next.pw = pw.value; }
    ctx.settings.update((x) => { x.guestWifi = next; });
    sheet.close();
    after?.();
  });
  sheet.body.append(field(t("wifi_name"), ssid), field(t("wifi_sec"), sec), fromRow, pwRow, flag("showPw", t("wifi_show_pw")), flag("hidden", t("wifi_hidden")),
    h("div", { class: "hp-sheet-actions" }, h("button", { class: "hp-btn ghost", onclick: () => sheet.close() }, t("cancel")), ok));
  check();
}

/** Adds the card somewhere: straight away when it is set up, after the small window otherwise. */
export function addWifi(ctx, add) {
  if (wifiInfo(ctx.hass, ctx.settings.s.guestWifi)) add();
  else setupWifi(ctx, add);
}
