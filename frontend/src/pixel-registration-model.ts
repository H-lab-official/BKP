import type { PixelArea } from "./imports";

const pixelSite = "https://pplightstick.bkppentertainment.com";

export const registrationStatusLabels = {
  burned: "ลงทะเบียนแล้ว",
  pending: "ยังไม่ลงทะเบียน",
  unknown: "ไม่มีสถานะจากเว็บเดิม",
};

export function parseRegistrationTag(input: string): string {
  const value = input.trim();
  let encoded = value;
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) {
    const url = new URL(value);
    if (url.origin !== pixelSite || !url.hash.startsWith("#/pixel/")) {
      throw new Error("ใช้ลิงก์หน้า Pixel ของ BKPP หรือกรอก Tag โดยตรง");
    }
    encoded = url.hash.slice("#/pixel/".length);
  }
  let tag: string;
  try {
    tag = /%[a-f\d]{2}/i.test(encoded)
      ? decodeURIComponent(encoded).trim()
      : encoded;
  } catch {
    throw new Error("อ่าน Tag จากลิงก์ไม่ได้ กรุณาคัดลอกลิงก์ใหม่");
  }
  if (!tag || tag.length > 200 || /[\u0000-\u001f\u007f]/.test(tag)) {
    throw new Error("กรอก Tag งานหรือวางลิงก์หน้า Pixel");
  }
  return tag;
}

export function registrationURL(tag: string): string {
  return `${pixelSite}/#/pixel/${encodeURIComponent(tag)}`;
}

type RegistrationArea = Omit<PixelArea, "seatPixelItem"> & {
  seatPixelItem: (PixelArea["seatPixelItem"][number] & { isBurn?: boolean })[];
};

export function registrationSnapshot(data: unknown, tag: string) {
  if (!data || typeof data !== "object") {
    throw new Error("เว็บเดิมส่งข้อมูล Pixel ในรูปแบบที่อ่านไม่ได้");
  }
  const list = Array.isArray(data) ? data : (data as { data?: unknown }).data;
  if (!Array.isArray(list)) throw new Error("เว็บเดิมไม่ได้ส่งรายการโซน Pixel");
  const rows = (list as RegistrationArea[]).flatMap((zone) => {
    if (
      !zone ||
      typeof zone.area !== "string" ||
      !Array.isArray(zone.seatPixelItem)
    ) {
      throw new Error("เว็บเดิมส่งข้อมูลโซนไม่ครบ");
    }
    return zone.seatPixelItem.map((seat) => {
      if (!seat || typeof seat !== "object")
        throw new Error("เว็บเดิมส่งข้อมูลที่นั่งไม่ครบ");
      const status =
        seat.isBurn === true
          ? "burned"
          : seat.isBurn === false
            ? "pending"
            : "unknown";
      return {
        area: zone.area,
        row: String(seat.row ?? ""),
        column: String(seat.column ?? ""),
        channel: seat.pixelChannel,
        pixel: seat.pixelId,
        status,
      } as const;
    });
  });
  const counts = { burned: 0, pending: 0, unknown: 0 };
  const zones = new Map<
    string,
    { total: number; burned: number; pending: number; unknown: number }
  >();
  for (const row of rows) {
    counts[row.status]++;
    const zone = zones.get(row.area) ?? {
      total: 0,
      burned: 0,
      pending: 0,
      unknown: 0,
    };
    zone.total++;
    zone[row.status]++;
    zones.set(row.area, zone);
  }
  return {
    tag,
    rows,
    counts,
    zones: [...zones].sort(([a], [b]) =>
      a.localeCompare(b, undefined, { numeric: true }),
    ),
  };
}

export function registrationCSV(rows: readonly (readonly unknown[])[]): string {
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        row
          .map((value) => {
            const text = String(value ?? "");
            // Preserve untrusted text as plain text in spreadsheet apps.
            const cell = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text)
              ? "'" + text
              : text;
            return '"' + cell.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n") +
    "\r\n"
  );
}
