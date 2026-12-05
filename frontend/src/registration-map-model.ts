import type { registrationSnapshot } from "./pixel-registration-model";

export const registrationPlanTag = "PP KRIT BETWEEN";

export type RegistrationRow = ReturnType<
  typeof registrationSnapshot
>["rows"][number];

export type RegistrationMapSeat = {
  pos: number;
  row: string;
  number: string;
  x: number;
  y: number;
  registration?: RegistrationRow;
};

type RegistrationMapZone = {
  area: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  seats: RegistrationMapSeat[];
};

type RegistrationVenueLayout = {
  width: number;
  height: number;
  runwayY: number;
  zones: Record<string, readonly (readonly (string | number)[])[]>;
};

function seatKey(area: string, row: string, number: string) {
  return [area, row, number]
    .map((part) => part.trim().toUpperCase())
    .join("\0");
}

export function registrationMapData(
  { width, height, runwayY, zones: layoutZones }: RegistrationVenueLayout,
  registrations: readonly RegistrationRow[],
) {
  const zones = new Map<string, RegistrationMapZone>();
  const positions = new Map<string, RegistrationMapSeat | null>();
  for (const [area, fixtures] of Object.entries(layoutZones)) {
    const seats = fixtures.map(([row, number, fixtureX, fixtureY]) => {
      const x = Number(fixtureX);
      const y = Number(fixtureY);
      const seat = {
        pos: (y - 1) * width + x - 1,
        row: String(row),
        number: String(number),
        x,
        y,
      };
      const key = seatKey(area, seat.row, seat.number);
      positions.set(key, positions.has(key) ? null : seat);
      return seat;
    });
    const xs = seats.map(({ x }) => x);
    const ys = seats.map(({ y }) => y);
    zones.set(area, {
      area,
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
      seats,
    });
  }

  const records = new Map<string, RegistrationRow | null>();
  for (const record of registrations) {
    const key = seatKey(record.area, record.row, record.column);
    records.set(key, records.has(key) ? null : record);
  }
  const seatsByRow = new Map<RegistrationRow, RegistrationMapSeat>();
  for (const [key, record] of records) {
    const seat = positions.get(key);
    if (!seat || !record) continue;
    seat.registration = record;
    seatsByRow.set(record, seat);
  }
  return {
    width,
    height,
    runwayY,
    zones,
    seatsByRow,
    unmappedRows: registrations.length - seatsByRow.size,
  };
}

export type RegistrationVenueData = ReturnType<typeof registrationMapData>;
