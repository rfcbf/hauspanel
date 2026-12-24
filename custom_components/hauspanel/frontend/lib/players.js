// Where each player stands, for the Media page (A285, #197): several players are often all called "Speaker".
import { entityName } from "./util.js";

/**
 * [{ id, name, room, label }] in the order of ids. Two players of the same name are told apart by their room in the
 * label ("Kitchen · Speaker"); every other one keeps its name, and `room` says where it is, or "" when the name does.
 */
export function playerLabels(hass, ids, roomOf) {
  const nameOf = (id) => hass.states[id]?.attributes?.friendly_name || entityName(hass, id) || id;
  const low = (x) => String(x || "").trim().toLowerCase();
  const count = new Map();
  for (const id of ids) count.set(low(nameOf(id)), (count.get(low(nameOf(id))) || 0) + 1);
  return ids.map((id) => {
    const name = nameOf(id);
    const room = roomOf(id) || "";
    if (!room || low(name).includes(low(room))) return { id, name, room: "", label: name };
    return count.get(low(name)) > 1 ? { id, name, room: "", label: `${room} · ${name}` } : { id, name, room, label: name };
  });
}
