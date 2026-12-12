// The old MobilePanel address as Home Assistant's default dashboard (#113). The old /iphonepanel panel has no
// title so it stays out of the sidebar, but HA's sidebar always lists the default dashboard (ha-sidebar.ts,
// computePanels: a panel without a title is hidden unless it is the default). So the default moves to the new
// address when someone opens the old one. HA keeps the default per user (frontend user data, key "core",
// default_panel), for everyone (system data, same key, admins only) and, in older versions, in the browser
// (localStorage "defaultPanel", a JSON string).

/**
 * Which places name the old address and get the new one: ["user", "system", "local"]; the system default only
 * for an admin. A value is the dashboard's url path, so "iphonepanel" only, nothing else is touched.
 */
export function defaultPanelFixes({ user, system, local, from, isAdmin }) {
  const out = [];
  if (user === from) out.push("user");
  if (system === from && isAdmin) out.push("system");
  if (local === from) out.push("local");
  return out;
}

/** The address a panel is reached at: the MobilePanel moved from /iphonepanel to /mobilepanel (#113). */
export const panelPathOf = (panelId) => (panelId === "iphonepanel" ? "mobilepanel" : panelId);

/**
 * The start page switch (A227, #156): it saves the address the panel is reached at, and shows "on" for either
 * name of the MobilePanel, since an old default still says iphonepanel until the panel moves it.
 */
export function isStartPanel(value, panelId) {
  return !!value && (value === panelId || value === panelPathOf(panelId));
}

/** Reads the old JSON string from localStorage; anything unreadable counts as nothing. */
function readLocal() {
  try {
    const v = localStorage.getItem("defaultPanel");
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}

/** Moves the default dashboard from `from` to `to` wherever it names `from`. Whole records are kept (see A7). */
export async function moveDefaultPanel(hass, from, to) {
  if (!hass?.callWS) return [];
  const get = (scope) => hass.callWS({ type: `frontend/get_${scope}_data`, key: "core" }).then((r) => r?.value || {}, () => null);
  const [user, system] = await Promise.all([get("user"), get("system")]);
  const fixes = defaultPanelFixes({ user: user?.default_panel, system: system?.default_panel, local: readLocal(), from, isAdmin: !!hass.user?.is_admin });
  for (const f of fixes) {
    try {
      if (f === "local") localStorage.setItem("defaultPanel", JSON.stringify(to));
      else await hass.callWS({ type: `frontend/set_${f}_data`, key: "core", value: { ...(f === "user" ? user : system), default_panel: to } });
    } catch {
      // Not allowed or not there in this version: leave it.
    }
  }
  return fixes;
}
