import { useRef, useState, useEffect, useMemo, type PointerEvent } from "react";
import type { Zone, SeatItem, Lock, Selection } from "./types";
import { positioned } from "./seat-position";
export { positioned } from "./seat-position";
export function selectedItems(
  zone: Zone,
  selection: Selection | null,
): SeatItem[] {
  if (!selection) return [];
  const cols = Number(zone.zone_data.column) || 1;
  return [...positioned(zone)]
    .filter(([pos]) => {
      const r = Math.floor(pos / cols),
        c = pos % cols;
      return (
        r >= selection.r1 &&
        r <= selection.r2 &&
        c >= selection.c1 &&
        c <= selection.c2
      );
    })
    .sort(([a], [b]) => a - b)
    .map(([, it]) => it);
}
const fill = (it: SeatItem) =>
  it.status === "removed" || it.ignore
    ? "#432334"
    : it.status === "booked"
      ? "#806321"
      : "#243e4b";
export function MiniGrid({ zone }: { zone: Zone }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const cols = Math.max(1, Number(zone.zone_data.column) || 1),
      rows = Math.max(1, Number(zone.zone_data.row) || 1);
    const scale = Math.min(210 / cols, 120 / rows, 10);
    const width = cols * scale,
      height = rows * scale;
    canvas.width = 440;
    canvas.height = 270;
    ctx.scale(2, 2);
    ctx.clearRect(0, 0, 220, 135);
    const x = (220 - width) / 2,
      y = (135 - height) / 2;
    for (const [pos, it] of positioned(zone)) {
      ctx.fillStyle = fill(it);
      ctx.fillRect(
        x + (pos % cols) * scale,
        y + Math.floor(pos / cols) * scale,
        Math.max(0.5, scale - 0.7),
        Math.max(0.5, scale - 0.7),
      );
    }
  }, [zone]);
  return (
    <canvas
      ref={ref}
      className="h-[135px] w-full object-contain"
      aria-label={`ผังโซน ${zone.area}`}
    />
  );
}
export function SeatGrid({
  zone,
  zoom,
  selection,
  onSelection,
  locks,
  clientId,
  onActivate,
}: {
  zone: Zone;
  zoom: number;
  selection: Selection | null;
  onSelection: (selection: Selection | null) => void;
  locks: Lock[];
  clientId: string;
  onActivate: (item: SeatItem) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 700, h: 500 });
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const anchor = useRef<{ r: number; c: number } | null>(null);
  const map = useMemo(() => positioned(zone), [zone]);
  const columns = Math.max(1, Number(zone.zone_data.column) || 1),
    rows = Math.max(1, Number(zone.zone_data.row) || 1);
  const padding = 36;
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setSize({ w: el.clientWidth, h: el.clientHeight }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const ratio = window.devicePixelRatio || 1;
    el.width = size.w * ratio;
    el.height = size.h * ratio;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = "#101722";
    ctx.fillRect(0, 0, size.w, size.h);
    const lockMap = new Map(
      locks
        .filter((l) => l.area === zone.area && l.client_id !== clientId)
        .map((l) => [l.item_key, l]),
    );
    const r1 = Math.max(0, Math.floor((scroll.y - padding) / zoom)),
      r2 = Math.min(rows, Math.ceil((scroll.y + size.h) / zoom));
    const c1 = Math.max(0, Math.floor((scroll.x - padding) / zoom)),
      c2 = Math.min(columns, Math.ceil((scroll.x + size.w) / zoom));
    ctx.font = "10px Segoe UI";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let c = c1; c < c2; c++) {
      ctx.fillStyle = "#65738e";
      ctx.fillText(String(c + 1), padding + c * zoom - scroll.x + zoom / 2, 16);
    }
    for (let r = r1; r < r2; r++) {
      ctx.fillStyle = "#65738e";
      ctx.fillText(
        zone.zone_data.rowLabels?.[r] || String(r + 1),
        16,
        padding + r * zoom - scroll.y + zoom / 2,
      );
      for (let c = c1; c < c2; c++) {
        const it = map.get(r * columns + c);
        if (!it) continue;
        const x = padding + c * zoom - scroll.x,
          y = padding + r * zoom - scroll.y;
        const selected =
          selection &&
          r >= selection.r1 &&
          r <= selection.r2 &&
          c >= selection.c1 &&
          c <= selection.c2;
        ctx.fillStyle = lockMap.has(String(it.idIndex))
          ? "#5d427c"
          : selected
            ? "#a17b28"
            : fill(it);
        ctx.beginPath();
        ctx.roundRect(
          x + 1.5,
          y + 1.5,
          zoom - 3,
          zoom - 3,
          Math.min(4, zoom / 5),
        );
        ctx.fill();
        if (selected) {
          ctx.strokeStyle = "#fcd46b";
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        if (zoom >= 24) {
          ctx.fillStyle = selected ? "#fff5ce" : "#c1d5dd";
          ctx.font = `${zoom >= 40 ? 11 : 9}px Segoe UI`;
          ctx.fillText(
            String(it.seatNo ?? it.name?.split(",").pop() ?? ""),
            x + zoom / 2,
            y + zoom / 2,
            zoom - 5,
          );
        }
      }
    }
  }, [
    zone,
    zoom,
    selection,
    locks,
    clientId,
    scroll,
    size,
    map,
    columns,
    rows,
  ]);
  function cell(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      r: Math.max(
        0,
        Math.min(
          rows - 1,
          Math.floor((event.clientY - rect.top + scroll.y - padding) / zoom),
        ),
      ),
      c: Math.max(
        0,
        Math.min(
          columns - 1,
          Math.floor((event.clientX - rect.left + scroll.x - padding) / zoom),
        ),
      ),
    };
  }
  function select(to: { r: number; c: number }) {
    const from = anchor.current;
    if (from)
      onSelection({
        r1: Math.min(from.r, to.r),
        r2: Math.max(from.r, to.r),
        c1: Math.min(from.c, to.c),
        c2: Math.max(from.c, to.c),
      });
  }
  return (
    <div
      ref={viewport}
      className="relative h-full min-h-80 min-w-0 overflow-auto rounded-xl border border-slate-800 bg-[#101722]"
      onScroll={(event) =>
        setScroll({
          x: event.currentTarget.scrollLeft,
          y: event.currentTarget.scrollTop,
        })
      }
    >
      <div
        style={{
          width: Math.max(size.w, columns * zoom + padding * 2),
          height: Math.max(size.h, rows * zoom + padding * 2),
        }}
      >
        <canvas
          ref={canvas}
          style={{
            width: size.w,
            height: size.h,
            position: "sticky",
            left: 0,
            top: 0,
            touchAction: "none",
          }}
          tabIndex={0}
          role="img"
          aria-label={`ผังโซน ${zone.area} ${rows} แถว ${columns} คอลัมน์ ลากเลือกที่นั่ง หรือใช้ช่องเลือกแถวและคอลัมน์ในแถบแก้ไข`}
          onKeyDown={(event) => {
            if (event.key === "Escape") onSelection(null);
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const to = cell(event);
            if (!event.shiftKey || !anchor.current) anchor.current = to;
            select(to);
            const item = map.get(to.r * columns + to.c);
            if (item) onActivate(item);
          }}
          onPointerMove={(event) => {
            if (event.buttons === 1 && anchor.current) select(cell(event));
          }}
          onPointerUp={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
          }}
        />
      </div>
    </div>
  );
}
