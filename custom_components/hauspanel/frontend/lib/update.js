// After an update: a note when this screen still runs the old code (reload), or when Home Assistant
// still runs the old version and needs a restart (admins only). Checked at start and every hour.
import { h, icon } from "./util.js";
import { t } from "./i18n.js";

const HOUR = 3600e3;
const MINUTE = 60e3;
const IDLE = 60e3;
const dismissed = (v) => { try { return sessionStorage.getItem("hauspanel.update.dismissed") === v; } catch { return false; } };
const dismiss = (v) => { try { sessionStorage.setItem("hauspanel.update.dismissed", v); } catch { /* private mode */ } };

/** The version of the code this screen really runs, from the address it was loaded from
 *  (`/hauspanel_static/<version>-<hash>/hauspanel.js`). The panel's config carries the version Home Assistant runs now,
 *  which is newer when a page (like the Companion app) lived through the update with the old code still defined.
 *  For the `dev` build or an address we don't know, the config's version stands. Exported for the tests. */
export function codeVersion(url, fallback = "") {
  const m = /\/hauspanel_static\/([^/?#]+)\//.exec(String(url || ""));
  const build = m ? decodeURIComponent(m[1]) : "";
  const v = /^(\d+\.\d+\.\d+[^-]*)-[0-9a-f]+$/.exec(build);
  return v ? v[1] : fallback;
}

/** Fork da casa: a build inteira ("1.35.1-17fdcec4") de um endereço `/hauspanel_static/<build>/…`. */
export function codeBuild(url) {
  const m = /\/hauspanel_static\/([^/?#]+)\//.exec(String(url || ""));
  return m ? decodeURIComponent(m[1]) : "";
}

/** Fork da casa: a build que o Home Assistant serve agora, pelo endereço do painel registrado.
 *  As releases da casa (v1.35.1-casa.N) mantêm a versão; só o hash da build muda. */
export function servedBuild(panels) {
  for (const p of Object.values(panels || {})) {
    const b = codeBuild(p?.config?._panel_custom?.module_url);
    if (b) return b;
  }
  return "";
}

/** Fork da casa: "reload" quando a tela roda uma build diferente da servida, mesmo com a versão igual. */
export function buildState(mine, served) {
  if (!mine || !served || mine === served) return null;
  return { kind: "reload", version: served };
}

/** What to say, from the versions: "reload", "restart" or nothing. Exported for the tests. */
export function updateState(shown, { running, installed } = {}, isAdmin = false) {
  if (!running) return null;
  if (shown && running !== shown) return { kind: "reload", version: running };
  if (installed && installed !== running && isAdmin) return { kind: "restart", version: installed };
  return null;
}

export function startUpdateCheck(ctx, root) {
  const bar = h("div", { class: "hp-update", hidden: true, role: "status" });
  root.append(bar);
  let armed = false;
  const show = (state) => {
    if (!state || dismissed(`${state.kind}:${state.version}`)) { bar.hidden = true; return; }
    const reload = state.kind === "reload";
    const act = h("button", { class: "hp-update-btn" }, t(reload ? "update_reload_btn" : "update_restart_btn"));
    act.addEventListener("click", () => {
      if (reload) { location.reload(); return; }
      // A restart takes Home Assistant away for a minute: the first tap asks.
      if (!armed) { armed = true; act.textContent = t("scene_confirm"); setTimeout(() => { armed = false; act.textContent = t("update_restart_btn"); }, 4000); return; }
      ctx.hass.callService("homeassistant", "restart");
      bar.hidden = true;
    });
    const close = h("button", { class: "hp-update-close", "aria-label": t("cam_close") }, icon("mdi:close"));
    close.addEventListener("click", () => { dismiss(`${state.kind}:${state.version}`); bar.hidden = true; });
    bar.replaceChildren(icon(reload ? "mdi:refresh" : "mdi:restart"),
      h("span", {}, t(reload ? "update_reload" : "update_restart", { v: state.version })), act, close);
    bar.hidden = false;
  };
  // Fork da casa: uma tela parada (como a da Echo Show na parede) recarrega sozinha com a build nova;
  // quem está mexendo vê a barra e decide. Parada = um minuto sem toque, clique ou tecla.
  let lastUse = Date.now();
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(ev, () => { lastUse = Date.now(); }, { passive: true, capture: true });
  const mine = codeBuild(import.meta.url);
  let lastWs = 0;
  const check = async () => {
    const b = buildState(mine, servedBuild(ctx.hass?.panels));
    if (b) {
      if (Date.now() - lastUse >= IDLE) { location.reload(); return; }
      show(b);
      return;
    }
    if (Date.now() - lastWs < HOUR) return;
    lastWs = Date.now();
    try {
      const v = await ctx.hass.callWS({ type: "hauspanel/version" });
      show(updateState(ctx.version, v, !!ctx.hass.user?.is_admin));
    } catch {
      // An older HausPanel still running in Home Assistant doesn't know the question yet.
    }
  };
  setTimeout(check, 5000);
  return setInterval(check, MINUTE);
}
