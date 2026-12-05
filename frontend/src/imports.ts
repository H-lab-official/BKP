import { api } from "./api";
import type {
  Zone,
  ZoneData,
  ExternalSeat,
  ExternalZone,
  SeatItem,
  Channel,
} from "./types";
export const defaults: Omit<ZoneData, "items"> = {
  row: 10,
  column: 10,
  rowFormat: "tb_asc",
  colFormat: "lr_asc",
  rowStart: "A",
  colStart: "1",
  rowLetterMode: "a",
  labelPattern: "{area},{row},{col}",
  alignment: "ltr",
  assignAlignment: "ltr",
  ignoreMode: "skip",
  nameIgnoreMode: "reserve",
  channels: [{ name: 1, min: 1, max: 170 }],
  channelsString: '[{"name":1,"min":1,"max":170}]',
  channelCount: 1,
  isHorizontal: true,
};
export function channelsOf(data: ZoneData): Channel[] {
  try {
    const parsed = JSON.parse(data.channelsString || "[]");
    if (Array.isArray(parsed) && parsed.length)
      return parsed.filter((c) => c && c.name != null);
  } catch {}
  return Array.isArray(data.channels)
    ? data.channels.filter((c) => c && c.name != null)
    : [];
}
export async function importZones(
  seatId: string,
  zoning: ExternalZone[],
  onProgress?: (count: number) => void,
) {
  const existing = await api<Zone[]>(
    `/zones?seat_id=${encodeURIComponent(seatId)}`,
  );
  let saved = 0;
  for (const [index, zone] of zoning.entries()) {
    const area = String(zone.area || "").toUpperCase();
    if (!area) continue;
    const old = existing.find((z) => z.area.toUpperCase() === area);
    const oldData = old?.zone_data;
    const byId = new Map(
      (oldData?.items || []).map((it) => [String(it.idIndex), it]),
    );
    const items: SeatItem[] = (zone.items || []).map((item, i) => {
      const original = byId.get(String(item.idIndex ?? i));
      return {
        ...item,
        idIndex: item.idIndex ?? i,
        name: item.name || `${area},${i + 1}`,
        seatNo: item.seatNo ?? original?.seatNo ?? null,
        status: item.ignore ? "removed" : original?.status || "free",
        channel: Number(item.channel) || 0,
        pixelId: Number(item.pixelId) || 0,
      };
    });
    const ch = oldData ? channelsOf(oldData) : channelsOf(zone as ZoneData);
    const data: ZoneData = {
      ...defaults,
      ...zone,
      ...oldData,
      area,
      row: Number(zone.row) || 0,
      column: Number(zone.column) || 0,
      items,
      tabOrder: oldData?.tabOrder ?? index,
      seatId: Number(seatId) || 0,
      model: zone.model || null,
      channels: ch,
      channelsString: JSON.stringify(ch),
      channelCount: ch.length,
      seatCount: items.filter((it) => !it.ignore).length,
    };
    await api("/zones", {
      seat_id: seatId,
      area,
      zone_data: data,
      ...(old ? { baseVersion: old.version } : {}),
    });
    saved++;
    onProgress?.(saved);
  }
  return saved;
}
export async function fetchSeat(id: string): Promise<ExternalSeat> {
  const result = await api<ExternalSeat | { data: ExternalSeat }>(
    `/proxy/seat?id=${encodeURIComponent(id)}`,
  );
  const seat = "data" in result ? result.data : result;
  if (!Array.isArray(seat.zoning)) throw new Error("API ไม่ได้ส่งรายการโซนกลับมา");
  return seat;
}
export interface PixelArea {
  area: string;
  burnId?: number;
  seatPixelItem: {
    row: string;
    column: string;
    pixelChannel: number;
    pixelId: number;
  }[];
}
export async function importPixels(seatId: string, areas: PixelArea[]) {
  const zoning: ExternalZone[] = [];
  for (const area of areas) {
    const pixels = area.seatPixelItem || [];
    if (!pixels.length) continue;
    const letters = [
      ...new Set(
        pixels.map((p) => String(p.row).toUpperCase()).filter(Boolean),
      ),
    ].sort();
    let column = 0;
    for (const p of pixels) column = Math.max(column, Number(p.column) || 0);
    if (!column || !letters.length) continue;
    if (column * letters.length > 500000)
      throw new Error("ขนาดกริด Pixel ใหญ่เกินไป");
    const items: SeatItem[] = Array.from(
      { length: column * letters.length },
      (_, i) => ({
        idIndex: i,
        name: `${area.area},${letters[Math.floor(i / column)]},${(i % column) + 1}`,
        seatNo: null,
        status: "removed",
        ignore: true,
        channel: 0,
        pixelId: 0,
      }),
    );
    const ranges = new Map<number, Channel>();
    for (const p of pixels) {
      const r = letters.indexOf(String(p.row).toUpperCase()),
        c = Number(p.column) - 1;
      const item = items[r * column + c];
      if (!item || r < 0 || c < 0 || c >= column) continue;
      Object.assign(item, {
        ignore: false,
        status: "free",
        channel: Number(p.pixelChannel) || 0,
        pixelId: Number(p.pixelId) || 0,
      });
      if (p.pixelChannel > 0) {
        const range = ranges.get(p.pixelChannel) || {
          name: p.pixelChannel,
          min: p.pixelId,
          max: p.pixelId,
        };
        range.min = Math.min(range.min, p.pixelId);
        range.max = Math.max(range.max, p.pixelId);
        ranges.set(p.pixelChannel, range);
      }
    }
    zoning.push({
      ...defaults,
      area: area.area,
      row: letters.length,
      column,
      items,
      burnId: area.burnId || 0,
      channels: [...ranges.values()],
      channelsString: JSON.stringify([...ranges.values()]),
    });
  }
  return importZones(seatId, zoning);
}
