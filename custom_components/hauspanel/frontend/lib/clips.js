// The last movements from a camera's own recordings, without Frigate (A239, #161). Many cameras keep clips on
// their SD card, and some integrations hand them to Home Assistant's media browser. Checked against the sources:
// Reolink (homeassistant/components/reolink/media_source.py): camera › resolution › day "2026/12/11" › (trigger
// "Motion", "Person" …) › clips titled "14:03:27 0:00:31"; Tapo Control (JurajNyiri/HomeAssistant-Tapo-Control,
// media_source.py): camera › day "2026-12-11" › clips titled "14:03:27-14:03:58". A folder is picked per camera
// (house setting camClips { [camera]: { id, title } }); from there HausPanel goes down to the newest day and takes
// its newest clips. A clip is resolved to an address only when it is tapped.

/** A date in a title ("2026/12/11", "2026-12-11"): { y, m, d } or null. */
export function titleDate(title) {
  const m = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(String(title || ""));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? { y, m: mo, d } : null;
}

/** The first time of day in a title ("14:03:27 0:00:31", "14:03-14:05"): seconds after midnight, or null. */
export function titleTime(title) {
  const m = /(?:^|[^\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(` ${String(title || "")}`);
  if (!m) return null;
  const [hh, mm, ss] = [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
  return hh < 24 && mm < 60 && ss < 60 ? hh * 3600 + mm * 60 + ss : null;
}

const dateKey = (x) => (x ? x.y * 10000 + x.m * 100 + x.d : -1);

/** The newest of a folder's sub-folders: by the date in its title, else by its title, the last one. */
export function newestFolder(children) {
  const folders = (children || []).filter((c) => c?.can_expand);
  if (!folders.length) return null;
  return [...folders].sort((a, b) => dateKey(titleDate(b.title)) - dateKey(titleDate(a.title)) || String(b.title || "").localeCompare(String(a.title || "")))[0];
}

/**
 * A folder's clips, newest first: [{ id, title, thumb, at }] with `at` a Date (the day's date and the title's
 * time) or null when the title has no time. `day` is the date from the folder above ({ y, m, d }); without it today.
 */
export function folderClips(children, day, now = new Date()) {
  const d = day || { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
  return (children || []).filter((c) => c?.can_play).map((c) => {
    const s = titleTime(c.title);
    const own = titleDate(c.title) || d;
    const at = s == null ? null : new Date(own.y, own.m - 1, own.d, Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60);
    return { id: c.media_content_id, title: c.title || "", thumb: c.thumbnail || null, at };
  }).sort((a, b) => (b.at?.getTime() ?? -1) - (a.at?.getTime() ?? -1) || b.title.localeCompare(a.title));
}

/** The clips folders picked per camera: [{ camera, id, title }]. */
export function clipSources(s) {
  return Object.entries(s?.camClips || {}).filter(([cam, v]) => cam.startsWith("camera.") && v && typeof v.id === "string" && v.id)
    .map(([camera, v]) => ({ camera, id: v.id, title: v.title || "" }));
}

/**
 * The newest clips under one picked folder: down to the newest day (at most `depth` levels), and where a day
 * splits by trigger (Reolink's "Motion", "Person"), into each of them. `browse(id)` is Home Assistant's
 * media_source/browse_media.
 */
export async function loadClips(browse, root, { limit = 6, depth = 3, now = new Date() } = {}) {
  let node = await browse(root);
  let day = titleDate(node?.title);
  for (let i = 0; i < depth && node; i++) {
    const kids = node.children || [];
    if (kids.some((c) => c.can_play)) break;
    const dated = kids.filter((c) => c.can_expand && titleDate(c.title));
    if (dated.length) {
      const next = newestFolder(dated);
      day = titleDate(next.title) || day;
      node = await browse(next.media_content_id);
      continue;
    }
    // Folders without a date under a day: triggers. Take the clips of each (a few at most).
    const folders = kids.filter((c) => c.can_expand).slice(0, 4);
    if (!folders.length) break;
    const parts = await Promise.all(folders.map((f) => browse(f.media_content_id).catch(() => null)));
    const all = parts.flatMap((p) => folderClips(p?.children, day, now));
    return all.sort((a, b) => (b.at?.getTime() ?? -1) - (a.at?.getTime() ?? -1)).slice(0, limit);
  }
  return folderClips(node?.children, day, now).slice(0, limit);
}

/** Every picked camera's newest clips, merged, newest first: [{ camera, id, title, thumb, at }]. */
export async function cameraClips(hass, s, { limit = 6 } = {}) {
  const browse = (id) => hass.callWS({ type: "media_source/browse_media", media_content_id: id });
  const lists = await Promise.all(clipSources(s).map((src) => loadClips(browse, src.id, { limit }).then((l) => l.map((c) => ({ ...c, camera: src.camera })), () => [])));
  return lists.flat().sort((a, b) => (b.at?.getTime() ?? -1) - (a.at?.getTime() ?? -1)).slice(0, limit);
}

/** The address to play a clip at, asked for only when it is tapped. */
export async function clipUrl(hass, id) {
  const r = await hass.callWS({ type: "media_source/resolve_media", media_content_id: id });
  return r?.url ? hass.hassUrl?.(r.url) || r.url : null;
}
