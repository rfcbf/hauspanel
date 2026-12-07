// The door contacts of a room (A205, #142): binary sensors of class door that belong to no gate or garage
// door, for the head of the room popup and the room page, next to the windows.
import { linkedCover } from "./domains.js";

/** A room's door contacts from its entities: class door, not part of a gate or garage, not hidden. */
export function roomDoors(hass, ids, shown = () => true) {
  const cache = {};
  return (ids || []).filter((id) => typeof id === "string" && id.startsWith("binary_sensor.")
    && hass?.states?.[id]?.attributes?.device_class === "door" && shown(id) && !linkedCover(hass, id, cache));
}

/** How many of these doors stand open; an unavailable contact says nothing. */
export const doorsOpen = (hass, ids) => ids.filter((id) => hass?.states?.[id]?.state === "on").length;
