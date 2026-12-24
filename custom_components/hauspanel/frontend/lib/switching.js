// Switching many lights at once (a floor, a room, the whole home).
// One call for eleven lamps is too much for some integrations ("Device is busy"), and lamps then end up
// in the wrong state. So they go out a few at a time; lamps that didn't follow get a second try on their
// own, one at a time, and only what still hangs is named with "Try again".
import { entityName, isUnavailable } from "./util.js";
import { t } from "./i18n.js";
import { askBeforeSwitch } from "./domains.js";
import { lightsToTurnOn } from "./model.js";
import { toast } from "./dialogs.js";

export const BATCH = 3; // lamps per call
export const GAP_MS = 300; // pause between calls
export const SLOW_MS = 2000; // a call that hangs doesn't hold up the next ones longer than this
export const CHECK_MS = 5000; // after this, lamps not in the new state count as not reacting
export const AGAIN_MS = 1500; // short look after the second try, before anything is named

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Which call each lamp belongs to. Lights on and straight off again used to turn them all back on: the
 * first call waited out its CHECK_MS, found the lamps "not reacting" — they were off, because the second
 * call had just switched them off — and sent turn_on to each of them again (#123).
 *
 * So every call takes a number and claims its lamps. A later call claims them away, and the first call
 * then sends nothing more, offers no "Try again" and says nothing: it is no longer what anybody asked for.
 */
let callNo = 0;
const owner = new Map();

/** Claims these lamps for a new call and gives its number. */
function claim(ids) {
  callNo += 1;
  for (const id of ids) owner.set(id, callNo);
  return callNo;
}

/** Of these lamps, the ones still belonging to call `no` — the others have a newer command to follow. */
export const stillMine = (ids, no, map = owner) => ids.filter((id) => map.get(id) === no);

/** [a,b,c,d,e] in groups of n: [[a,b,c],[d,e]]. */
export function chunks(ids, n = BATCH) {
  const out = [];
  for (let i = 0; i < ids.length; i += n) out.push(ids.slice(i, i + n));
  return out;
}

/** The lamps that are not (yet) in the state the service asked for. Unavailable ones are left out: the tile already says so. */
export function stuckIds(hass, ids, service) {
  const want = service === "turn_on";
  return ids.filter((id) => {
    const st = hass.states[id];
    if (!st || isUnavailable(st)) return false;
    return (st.state === "on") !== want;
  });
}

/** "Floor lamp did not react" or "Floor lamp, Hall and 2 more did not react". */
export function failedText(hass, ids) {
  const names = ids.map((id) => entityName(hass, id));
  if (names.length === 1) return t("sw_failed_one", { name: names[0] });
  const shown = names.slice(0, 2).join(", ");
  return names.length > 2 ? t("sw_failed_more", { names: shown, n: names.length - 2 }) : t("sw_failed", { names: shown });
}

/**
 * One call. The fifth argument of hass.callService is notifyOnError (HA 2024.7 and newer): false keeps
 * Home Assistant's own error toast away, which lasts 10 s and covers ours with "Try again".
 * A call that hangs doesn't hold up the next ones longer than SLOW_MS.
 */
async function send(ctx, domain, service, group, wait) {
  const call = Promise.resolve(ctx.hass.callService(domain, service, { entity_id: group }, undefined, false)).catch(() => {});
  await Promise.race([call, wait(SLOW_MS)]);
}

/**
 * Turns lights on or off a few at a time. Lamps that didn't follow get a second try on their own, one at
 * a time; only what still hangs after that is named, with "Try again" (which sends one at a time as well).
 * `opts.wait`, `opts.check` and `opts.again` are there for the tests, `opts.one` skips the second round.
 */
export async function switchMany(ctx, domain, service, ids, { wait = sleep, check = CHECK_MS, again = AGAIN_MS, one = false } = {}) {
  if (!ids.length) return [];
  // This call now owns these lamps. A later one takes them over, and everything below then skips them.
  const no = claim(ids);
  const groups = one ? ids.map((id) => [id]) : chunks(ids);
  for (const [i, group] of groups.entries()) {
    if (i) await wait(GAP_MS);
    await send(ctx, domain, service, group, wait);
  }
  await wait(check);
  let stuck = stillMine(stuckIds(ctx.hass, ids, service), no);
  if (stuck.length && !one) {
    for (const [i, id] of stuck.entries()) {
      if (i) await wait(GAP_MS);
      await send(ctx, domain, service, [id], wait);
    }
    await wait(again);
    stuck = stillMine(stuckIds(ctx.hass, ids, service), no);
  }
  if (stuck.length) {
    toast(ctx, failedText(ctx.hass, stuck), {
      action: t("sw_retry"),
      ms: 9000,
      onAction: () => switchMany(ctx, domain, service, stuck, { one: true }),
    });
  }
  return stuck;
}

/**
 * Lights on or off; the usual way for the panel's group buttons. A device set to ask before switching
 * is left alone here: a room, floor or all-off button must not switch a PC off in passing, and there
 * is nothing to tap twice on a button that means "everything" (#115).
 */
export const switchLights = (ctx, ids, on) =>
  switchMany(ctx, "light", on ? "turn_on" : "turn_off", (on ? lightsToTurnOn(ctx.settings?.s, ids) : ids).filter((id) => !askBeforeSwitch(ctx, id)));
