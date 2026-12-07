// After a restart of Home Assistant (A166, #54). HausPanel is an integration, so it registers its panels
// only once it is loaded, which on a slow start comes well after Home Assistant's own page is back. Until
// then the page has no HausPanel: Home Assistant shows its spinner and, once it reports itself running,
// sends the page to its own overview, and nothing ever brings the dashboard back. This watcher lives with
// the page, not with the panel: it notes where the page was when the connection dropped, and when the
// panel is registered again it goes back there, or reloads once if the panel's address stays empty.

const WAIT_MAX = 15 * 60 * 1000;
const POLL_MS = 3000;
const GRACE_MS = 4000;

/** The panels drawn on the page right now, to tell whether Home Assistant brought one back by itself. */
export const LIVE = new Set();

/**
 * What to do while waiting for the panel after a restart; no browser needed.
 * want: the address the page was on when the connection dropped (null: it was not on this panel);
 * back: the panel is registered again; path: the address now; left: the first other address the page
 * landed on (Home Assistant's own redirect), null while it stayed; rendered: a panel is drawn;
 * settled: the panel has been back for a moment, so Home Assistant had its chance to draw it.
 * Returns "wait", "back" (go to want), "reload" or "stop".
 */
export function restartStep({ want, back, path, left, rendered, settled, elapsed }) {
  if (!want || elapsed > WAIT_MAX) return "stop";
  const pathOf = (u) => String(u || "").split(/[?#]/)[0].replace(/\/+$/, "");
  const here = pathOf(path) === pathOf(want);
  // Someone went somewhere else on their own: leave them there.
  if (!here && left && pathOf(path) !== pathOf(left)) return "stop";
  if (!back) return "wait";
  if (!here) return "back";
  if (rendered) return "stop";
  return settled ? "reload" : "wait";
}

const armed = new WeakMap();

/** Watches the connection for this panel's address (e.g. "hauspanel"); once per connection and panel. */
export function watchRestart(conn, urlPath) {
  if (!conn?.addEventListener || !urlPath) return;
  const seen = armed.get(conn) || new Set();
  if (seen.has(urlPath)) return;
  seen.add(urlPath);
  armed.set(conn, seen);
  const onPanel = () => location.pathname.replace(/\/+$/, "").split("/")[1] === urlPath;
  let want = null;
  let since = 0;
  let timer = 0;
  conn.addEventListener("disconnected", () => {
    if (timer || !onPanel()) return;
    want = `${location.pathname}${location.search}${location.hash}`;
    since = Date.now();
  });
  conn.addEventListener("ready", () => {
    if (!want || timer) return;
    let left = null;
    let backAt = 0;
    const tick = async () => {
      if (!left && !onPanel()) left = location.pathname;
      let back = false;
      try {
        const panels = await conn.sendMessagePromise({ type: "get_panels" });
        back = !!panels?.[urlPath];
      } catch {
        back = false;
      }
      if (back && !backAt) backAt = Date.now();
      const step = restartStep({ want, back, path: location.pathname, left, rendered: [...LIVE].some((el) => el.isConnected),
        settled: !!backAt && Date.now() - backAt >= GRACE_MS, elapsed: Date.now() - since });
      if (step === "wait") { timer = setTimeout(tick, back ? 1000 : POLL_MS); return; }
      timer = 0;
      const to = want;
      want = null;
      if (step === "back") {
        history.replaceState(null, "", to);
        window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: true } }));
      } else if (step === "reload") {
        location.reload();
      }
    };
    timer = setTimeout(tick, 1000);
  });
}
