import type { SeatItem, Zone } from "./types";

export function positioned(zone: Zone): Map<number, SeatItem> {
  const items = zone.zone_data.items || [];
  const ids = items.map((item, i) => Number(item.idIndex ?? i));
  let min = Infinity;
  let max = -Infinity;
  for (const id of ids) {
    min = Math.min(min, id);
    max = Math.max(max, id);
  }
  const contiguous = max - min + 1 === items.length;
  return new Map(
    items.map((item, i) => [item.pos ?? (contiguous ? ids[i] - min : i), item]),
  );
}
