import { useEffect, useId, useRef, useState } from "react";
import type { RestorePreview } from "./restore-preview";
import { placements, tiers, VenueStage } from "./venue-layout";
import { Button } from "./ui";
type Row = RestorePreview["controllers"][number];
export const previewControllerKey = (row: Row) => `${row.seatId}:${row.id}`;

export function RestorePreviewMap({
  rows,
  selectedKey,
  onSelect,
  search,
}: {
  rows: Row[];
  selectedKey: string;
  onSelect: (key: string) => void;
  search: string;
}) {
  const [camera, setCamera] = useState({ zoom: 1, x: 0, y: 0 });
  const svg = useRef<SVGSVGElement>(null);
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    cx: number;
    cy: number;
    scale: number;
  } | null>(null);
  const arrow = useId().replace(/:/g, "");
  const selected = rows.find((r) => previewControllerKey(r) === selectedKey);
  function zoomBy(factor: number, x = 0, y = 0) {
    setCamera((old) => {
      const zoom = Math.max(0.5, Math.min(5, old.zoom * factor));
      const ratio = zoom / old.zoom;
      return { zoom, x: x - (x - old.x) * ratio, y: y - (y - old.y) * ratio };
    });
  }
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const scale = Math.min(rect.width / 1200, rect.height / 770);
      zoomBy(
        Math.exp(-Math.max(-100, Math.min(100, event.deltaY)) * 0.002),
        (event.clientX - rect.left - rect.width / 2) / scale,
        (event.clientY - rect.top - rect.height / 2) / scale,
      );
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const ordered = [
    ...rows.filter(
      (r) => !r.changed && previewControllerKey(r) !== selectedKey,
    ),
    ...rows.filter((r) => r.changed && previewControllerKey(r) !== selectedKey),
    ...(selected ? [selected] : []),
  ];
  return (
    <section
      aria-label="ผังรวม Preview ก่อน Restore"
      className="rounded-xl border border-slate-700 bg-[#111b29] p-3"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">ผังรวมก่อน → หลัง Restore</h3>
          <p className="text-xs text-slate-400">
            กดเครื่องเพื่อเทียบค่า · ลากพื้นผังเพื่อเลื่อน · หมุนล้อเพื่อซูม
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button aria-label="ซูมออก Preview" onClick={() => zoomBy(1 / 1.25)}>
            −
          </Button>
          <span className="text-xs" aria-label="ระดับซูม Preview">
            {Math.round(camera.zoom * 100)}%
          </span>
          <Button aria-label="ซูมเข้า Preview" onClick={() => zoomBy(1.25)}>
            +
          </Button>
          <Button onClick={() => setCamera({ zoom: 1, x: 0, y: 0 })}>
            พอดีผัง Preview
          </Button>
        </div>
      </div>
      <div className="mb-2 flex flex-wrap gap-3 text-[11px]">
        <span className="text-amber-300">● จะเปลี่ยน</span>
        <span className="text-emerald-300">● เพิ่มใหม่</span>
        <span className="text-slate-400">● ไม่เปลี่ยน</span>
        <span className="text-sky-300">
          ◌ ตำแหน่งเดิม · เส้นประ → ตำแหน่งหลัง Restore
        </span>
      </div>
      <svg
        ref={svg}
        viewBox="0 0 1200 770"
        aria-label="ผังเวทีและ Controller เปรียบเทียบก่อน Restore"
        className="block max-h-[58vh] w-full select-none cursor-grab"
        style={{ touchAction: "none" }}
        onPointerDown={(event) => {
          if (
            !event.isPrimary ||
            event.button !== 0 ||
            (event.target as Element).closest("[data-preview-controller]")
          )
            return;
          const rect = event.currentTarget.getBoundingClientRect();
          gesture.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            cx: camera.x,
            cy: camera.y,
            scale: Math.min(rect.width / 1200, rect.height / 770),
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = gesture.current;
          if (start?.id !== event.pointerId) return;
          setCamera((old) => ({
            ...old,
            x: start.cx + (event.clientX - start.x) / start.scale,
            y: start.cy + (event.clientY - start.y) / start.scale,
          }));
        }}
        onPointerUp={(event) => {
          gesture.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          gesture.current = null;
        }}
      >
        <defs>
          <marker
            id={arrow}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto"
          >
            <path d="M0 0 L10 5 L0 10 Z" fill="#7dd3fc" />
          </marker>
        </defs>
        <g
          transform={`translate(${600 + camera.x} ${385 + camera.y}) scale(${camera.zoom}) translate(-600 -385)`}
          data-testid="restore-preview-camera"
        >
          <VenueStage />
          {placements.map((p) => {
            const color = tiers.find((t) => t.letter === p.area[0])!.color;
            const active = selected?.areas.includes(p.area);
            return (
              <g key={p.area} pointerEvents="none">
                <rect
                  x={p.x}
                  y={p.y}
                  width={p.w}
                  height={p.h}
                  rx="4"
                  fill={color}
                  fillOpacity={active ? 0.3 : 0.12}
                  stroke={active ? "#fcd34d" : color}
                  strokeWidth={active ? 3 : 1}
                />
                <text x={p.x + 5} y={p.y + 11} fontSize="10" fill="#cbd5e1">
                  {p.area}
                </text>
              </g>
            );
          })}
          {ordered.map((r) => {
            const key = previewControllerKey(r),
              active = key === selectedKey;
            const match =
              !search ||
              `${r.id} ${r.seatId} ${r.areas.join(" ")}`
                .toLowerCase()
                .includes(search.toLowerCase());
            const color = active
              ? "#7dd3fc"
              : r.added
                ? "#6ee7b7"
                : r.changed
                  ? "#fcd34d"
                  : "#94a3b8";
            const label = `${r.id} ${r.added ? "เพิ่มใหม่" : r.changed ? "จะเปลี่ยน" : "ไม่เปลี่ยน"} Channel ${r.before?.channel ?? "ยังไม่มี"} เป็น ${r.after.channel} โซน ${r.areas.join(" ")}`;
            const select = () => onSelect(key);
            return (
              <g
                key={key}
                opacity={!match ? 0.12 : active || r.changed ? 1 : 0.5}
              >
                {r.before && r.positionChanged && (
                  <>
                    <line
                      data-testid="restore-preview-move"
                      x1={r.before.position.x}
                      y1={r.before.position.y}
                      x2={r.after.position.x}
                      y2={r.after.position.y}
                      stroke="#7dd3fc"
                      strokeWidth={active ? 3 : 1.5}
                      strokeDasharray="5 4"
                      markerEnd={`url(#${arrow})`}
                      pointerEvents="none"
                    />
                    <g
                      data-preview-controller={key}
                      data-testid="restore-preview-old-marker"
                      role="button"
                      tabIndex={0}
                      aria-label={`ตำแหน่งเดิม ${r.id}`}
                      onClick={select}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          select();
                        }
                      }}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={r.before.position.x}
                        cy={r.before.position.y}
                        r="11"
                        fill="#111b29"
                        stroke="#7dd3fc"
                        strokeWidth="2"
                        strokeDasharray="3 2"
                      />
                      <text
                        x={r.before.position.x}
                        y={r.before.position.y + 4}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#7dd3fc"
                      >
                        {r.before.channel}
                      </text>
                      <title>
                        {r.id} · ตำแหน่งเดิม · CH {r.before.channel}
                      </title>
                    </g>
                  </>
                )}
                <g
                  data-preview-controller={key}
                  data-testid="restore-preview-marker"
                  data-changed={r.changed}
                  role="button"
                  tabIndex={0}
                  aria-label={label}
                  aria-pressed={active}
                  onClick={select}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      select();
                    }
                  }}
                  className="cursor-pointer"
                >
                  <rect
                    x={r.after.position.x - 43}
                    y={r.after.position.y - 11}
                    width="86"
                    height="22"
                    rx="6"
                    fill={r.changed || active ? "#243344" : "#172333"}
                    stroke={color}
                    strokeWidth={active ? 3 : r.changed ? 2 : 1}
                  />
                  <text
                    x={r.after.position.x}
                    y={r.after.position.y + 4}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill={color}
                    pointerEvents="none"
                  >
                    C{r.id.replace("CTRL-", "")} ·{" "}
                    {r.channelChanged && r.before ? `${r.before.channel}→` : ""}
                    CH {r.after.channel}
                  </text>
                  <title>{label} · กดเทียบตำแหน่งและ Channel</title>
                </g>
              </g>
            );
          })}
        </g>
      </svg>
      <label className="mt-2 block text-xs">
        เลือก Controller เพื่อเปรียบเทียบ
        <select
          aria-label="เลือก Controller บนผัง Preview"
          value={selectedKey}
          onChange={(e) => onSelect(e.target.value)}
        >
          <option value="">เลือกเครื่องบนผัง / รายการ</option>
          {rows.map((r) => (
            <option
              key={previewControllerKey(r)}
              value={previewControllerKey(r)}
            >
              {r.id} · {r.areas.join("/")} ·{" "}
              {r.added ? "เพิ่มใหม่" : r.changed ? "จะเปลี่ยน" : "ไม่เปลี่ยน"}
            </option>
          ))}
        </select>
      </label>
      {selected ? (
        <div
          aria-label="รายละเอียด Controller บนผัง Preview"
          className="mt-3 rounded-lg border border-sky-300/30 p-3"
          aria-live="polite"
        >
          <h4 className="text-sm font-semibold text-sky-200">
            {selected.id} · {selected.areas.join(" / ")}
          </h4>
          <p className="mb-2 text-xs text-slate-400">
            {selected.added
              ? "เพิ่ม Controller ใหม่จากไฟล์"
              : selected.changed
                ? [
                    selected.channelChanged && "เปลี่ยน Channel",
                    selected.positionChanged && "ย้ายตำแหน่ง",
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "ตำแหน่งและ Channel ไม่เปลี่ยน"}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg bg-sky-300/5 p-3">
              <p className="text-xs text-sky-300">ปัจจุบัน (ก่อน Restore)</p>
              {selected.before ? (
                <>
                  <p>Channel {selected.before.channel}</p>
                  <p className="break-all text-xs">
                    X {selected.before.position.x} · Y{" "}
                    {selected.before.position.y}
                  </p>
                </>
              ) : (
                <p className="text-sm">ยังไม่มีแผน Controller ในฐานข้อมูล</p>
              )}
            </div>
            <div className="rounded-lg bg-amber-300/5 p-3">
              <p className="text-xs text-amber-300">จากไฟล์ (หลัง Restore)</p>
              <p>Channel {selected.after.channel}</p>
              <p className="break-all text-xs">
                X {selected.after.position.x} · Y {selected.after.position.y}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-xs text-slate-400">
          เลือก Controller บนผังเพื่อดูตำแหน่งและ Channel เดิมเทียบกับค่าใหม่ ·
          ผังนี้ใช้ตรวจสอบ ไม่มีการย้ายเครื่องหรือบันทึกข้อมูล
        </p>
      )}
    </section>
  );
}
