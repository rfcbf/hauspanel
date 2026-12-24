// Whether Home Assistant is really back. A request with a token sent while the connection is gone, or in the
// first moments after it returned, can come back as "401" and then counts as a failed login: after a few of
// them HA bans the screen's address, and everything behind the same proxy with it (cameras 1.22.2, A273).

export const RECONNECT_GRACE_MS = 5000;
const watched = new WeakSet();
let readyAt = 0;

/** The rule itself: connected, and back for longer than the grace time. Unknown connections count as ready. */
export const mayAsk = (connected, sinceReady) => typeof connected !== "boolean" || (connected && sinceReady > RECONNECT_GRACE_MS);

const pageConn = () => (typeof document !== "undefined" ? document.querySelector?.("home-assistant")?.hass?.connection : null);

/** False while HA is not connected, and for a moment after it is back (the states with the new tokens are still on their way). */
export function connectionReady(now = Date.now(), conn = pageConn()) {
  if (!conn || typeof conn.connected !== "boolean") return true;
  if (!watched.has(conn) && conn.addEventListener) {
    watched.add(conn);
    conn.addEventListener("ready", () => { readyAt = Date.now(); });
  }
  return mayAsk(conn.connected, now - readyAt);
}

/** Resolves once the connection may be used again; at once when it already may. */
export async function whenReady(ready = connectionReady, wait = 1000) {
  while (!ready()) await new Promise((r) => setTimeout(r, wait));
}

/** hass.callApi("GET", …) that waits for a fresh connection; `getHass` hands over the current hass by then. */
export async function getWhenReady(getHass, path) {
  await whenReady();
  return getHass().callApi("GET", path);
}
