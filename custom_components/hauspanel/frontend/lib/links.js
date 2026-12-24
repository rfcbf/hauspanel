// Links (#69): a tile or a tab that opens another Home Assistant dashboard or an address outside,
// for kiosk tablets. Kept in the house setting links: { [id]: { name, icon, url, tab } }; on a page
// or the favourites a link is the key "lnk:<id>".
import { h, icon } from "./util.js";
import { t } from "./i18n.js";
import { dressTile } from "./tilepic.js";

export const LINK_PREFIX = "lnk:";
export const isLinkKey = (k) => typeof k === "string" && k.startsWith(LINK_PREFIX);
export const linkOf = (s, key) => (isLinkKey(key) ? s?.links?.[key.slice(LINK_PREFIX.length)] || null : null);

/**
 * Where a link goes: a path inside Home Assistant (starts with one "/") → { kind: "ha", path },
 * an http or https address → { kind: "web", url }; anything else (javascript:, data:, "//host") → null.
 */
export function linkTarget(url) {
  const u = String(url ?? "").trim();
  if (!u) return null;
  if (u.startsWith("/") && !u.startsWith("//") && !/[\s\\]/.test(u)) return { kind: "ha", path: u };
  try {
    const { protocol } = new URL(u);
    return protocol === "http:" || protocol === "https:" ? { kind: "web", url: u } : null;
  } catch {
    return null;
  }
}

/** What a link shows under its name: the path, or the host of an address. */
export function linkSub(url) {
  const tg = linkTarget(url);
  if (!tg) return "–";
  if (tg.kind === "ha") return tg.path;
  try { return new URL(tg.url).host; } catch { return tg.url; }
}

/** The links in their order (by name), as [{ id, key, name, icon, url, tab }]. */
export function linkList(s) {
  return Object.entries(s?.links || {}).filter(([, l]) => l && linkTarget(l.url))
    .map(([id, l]) => ({ id, key: LINK_PREFIX + id, name: l.name || linkSub(l.url), icon: l.icon || "mdi:link-variant", url: l.url, tab: !!l.tab }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Opens a link: inside Home Assistant like its own navigation, outside in a new tab. */
export function openLink(link) {
  const tg = linkTarget(link?.url);
  if (!tg) return false;
  if (tg.kind === "ha") {
    history.pushState(null, "", tg.path);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  } else window.open(tg.url, "_blank", "noopener");
  return true;
}

/** A new id for a link. */
export const newLinkId = () => Math.random().toString(36).slice(2, 9);

/** A link tile on a page or the favourites: icon, name, where it goes; a tap opens it. */
export function linkTile(ctx, key, { container, variant = "tile" } = {}) {
  const l = linkOf(ctx.settings.s, key);
  const row = variant === "row";
  const el = h("div", { class: `hp-tile hp-${variant} hp-devtile hp-linktile`, dataset: { key, domain: "link" }, tabindex: "0", role: "button" });
  const iconBox = h("div", { class: "hp-tile-icon" }, icon(l?.icon || "mdi:link-variant"));
  const text = h("div", { class: "hp-tile-text" }, h("div", { class: "hp-tile-name" }, l?.name || t("link")), h("div", { class: "hp-tile-state" }, linkSub(l?.url)));
  if (row) el.append(iconBox, text);
  else el.append(h("div", { class: "hp-tile-top" }, iconBox), text);
  const minus = h("button", { class: "hp-edit-minus", "aria-label": t("hide"), title: t("hide") }, icon("mdi:minus"));
  minus.addEventListener("pointerdown", (e) => e.stopPropagation());
  minus.addEventListener("click", (e) => { e.stopPropagation(); ctx.hideItem(container, key); });
  el.append(minus);
  if (!row) dressTile(ctx, el, key, l?.name || t("link"));
  el.addEventListener("click", () => { if (!ctx.editing) openLink(linkOf(ctx.settings.s, key)); });
  el.addEventListener("keydown", (e) => { if (e.key === "Enter" && !ctx.editing) openLink(linkOf(ctx.settings.s, key)); });
  el.update = () => {};
  return el;
}

/**
 * Asks for a name and where to go, and keeps the new link. Gives back its key ("lnk:<id>"), or null
 * when cancelled or when the address is neither a Home Assistant path nor http/https.
 */
export async function createLink(ctx, { tab = false } = {}) {
  const name = (await ctx.prompt(t("link_name"), ""))?.trim();
  if (!name) return null;
  const url = (await ctx.prompt(t("link_url"), "/"))?.trim();
  if (!url) return null;
  if (!linkTarget(url)) {
    ctx.toast?.(t("link_bad"));
    return null;
  }
  const id = newLinkId();
  ctx.settings.update((x) => { x.links = { ...(x.links || {}), [id]: { name, icon: "mdi:link-variant", url, ...(tab ? { tab: true } : {}) } }; });
  return LINK_PREFIX + id;
}
