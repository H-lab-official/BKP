import { ArrowLeft, Download, Maximize, Minimize } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { time } from "./api";
import { registrationStatusLabels } from "./pixel-registration-model";
import { PixelRegistrationViewport } from "./pixel-registration-viewport";
import {
  registrationPlanTag,
  type RegistrationMapSeat,
  type RegistrationVenueData,
} from "./registration-map-model";
import { Button, Field } from "./ui";
import { exportVenue } from "./venue-export";
import { tiers } from "./venue-geometry";

const registered = "#67e3b3";
const pending = "#384b64";
const unknown = "#233144";
const tierColors = new Map(tiers.map(({ letter, color }) => [letter, color]));
const presentationKey = `seatcollab.pixel-registration-presentation.v1:${registrationPlanTag}`;
const seatFilterKey = `seatcollab.pixel-registration-filter.v1:${registrationPlanTag}`;

type RegistrationCount = { burned: number; total: number };
const seatFilters = [
  ["all", "ทั้งหมด"],
  ["burned", registrationStatusLabels.burned],
  ["pending", registrationStatusLabels.pending],
] as const;
type SeatFilter = (typeof seatFilters)[number][0];

export function PixelRegistrationMap({
  data,
  area,
  seatPos,
  checkedAt,
  eventCount,
  zoneCount,
  stale,
  onArea,
  onSeat,
}: {
  data: RegistrationVenueData;
  area: string;
  seatPos: number | null;
  checkedAt: string;
  eventCount: RegistrationCount;
  zoneCount?: RegistrationCount;
  stale: boolean;
  onArea: (area: string) => void;
  onSeat: (pos: number) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const section = useRef<HTMLElement>(null);
  const fullScreenButton = useRef<HTMLButtonElement>(null);
  const [fullScreen, setFullScreen] = useState(() => {
    try {
      return localStorage.getItem(presentationKey) === "true";
    } catch {
      return false;
    }
  });
  const selectedMark = useRef<SVGGElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [seatFilter, setSeatFilter] = useState<SeatFilter>(() => {
    try {
      const stored = localStorage.getItem(seatFilterKey);
      return seatFilters.find(([value]) => value === stored)?.[0] ?? "all";
    } catch {
      return "all";
    }
  });
  const filter = fullScreen ? seatFilter : "all";
  const zone = data.zones.get(area);
  const selected = zone?.seats.find((seat) => seat.pos === seatPos);
  const zones = [...data.zones.values()].sort((a, b) =>
    a.area.localeCompare(b.area, undefined, { numeric: true }),
  );
  const matchingSeats = (seats: RegistrationMapSeat[]) =>
    filter === "all"
      ? seats
      : seats.filter((seat) => seat.registration?.status === filter);
  const zoneSeats = zone ? matchingSeats(zone.seats) : [];
  const overviewZones = zone
    ? []
    : zones.map((item) => {
        const visible = matchingSeats(item.seats);
        const registered = visible.filter(
          (seat) => seat.registration?.status === "burned",
        );
        return { ...item, visible, registered };
      });
  const visibleCount = zone
    ? zoneSeats.length
    : overviewZones.reduce((total, item) => total + item.visible.length, 0);
  const rows = new Map<number, { label: string; columns: number[] }>();
  for (const seat of zone?.seats ?? []) {
    const row = rows.get(seat.y);
    if (row) row.columns.push(seat.x);
    else rows.set(seat.y, { label: seat.row, columns: [seat.x] });
  }
  const columnGap = Math.min(
    2,
    ...[...rows.values()].flatMap(({ columns }) => {
      columns.sort((a, b) => a - b);
      return columns.slice(1).map((x, index) => x - columns[index]);
    }),
  );
  const scale = columnGap === 1 ? 15 : 10;
  const seatWidth = columnGap * scale - 2;
  const seatHeight = 22;
  const left = 43;
  const top = 45;
  const zoneWidth = zone ? (zone.maxX - zone.minX) * scale + left + 23 : 0;
  const zoneHeight = zone ? (zone.maxY - zone.minY) * scale + top + 43 : 0;
  const runwayAbove = Boolean(zone && zone.minY > data.runwayY);

  useEffect(() => {
    if (fullScreen) return;
    selectedMark.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [area, fullScreen, seatPos]);

  const changePresentation = useCallback((enabled: boolean) => {
    setFullScreen(enabled);
    try {
      localStorage.setItem(presentationKey, String(enabled));
    } catch {
      // The current presentation still works without browser storage.
    }
  }, []);

  const closeFullScreen = useCallback(() => {
    changePresentation(false);
    if (document.fullscreenElement === section.current)
      void document.exitFullscreen().catch(() => {});
    fullScreenButton.current?.focus({ preventScroll: true });
  }, [changePresentation]);

  useEffect(() => {
    const panel = section.current;
    if (!panel || !fullScreen) return;
    if (!panel.contains(document.activeElement))
      fullScreenButton.current?.focus({ preventScroll: true });
    const inertSiblings: HTMLElement[] = [];
    for (
      let node = panel;
      node.parentElement && node !== document.body;
      node = node.parentElement
    ) {
      for (const sibling of node.parentElement.children) {
        if (
          sibling === node ||
          !(sibling instanceof HTMLElement) ||
          sibling.inert
        )
          continue;
        sibling.inert = true;
        inertSiblings.push(sibling);
      }
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    let native = document.fullscreenElement === panel;
    const changed = () => {
      if (document.fullscreenElement === panel) native = true;
      else if (native) {
        native = false;
        if (!document.hidden) closeFullScreen();
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) closeFullScreen();
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("fullscreenchange", changed);
    return () => {
      for (const sibling of inertSiblings) sibling.inert = false;
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", escape);
      document.removeEventListener("fullscreenchange", changed);
    };
  }, [fullScreen, closeFullScreen]);

  function openFullScreen() {
    changePresentation(true);
    void section.current?.requestFullscreen?.().catch(() => {});
  }

  function changeSeatFilter(value: SeatFilter) {
    setSeatFilter(value);
    try {
      localStorage.setItem(seatFilterKey, value);
    } catch {
      // The current filter still works without browser storage.
    }
  }

  async function download() {
    if (!svg.current) return;
    setExportError("");
    setExporting(true);
    try {
      await exportVenue(
        svg.current,
        "png",
        `pixel-registration-${zone?.area ?? "venue"}-${checkedAt.slice(0, 19).replaceAll(":", "-")}Z`,
      );
    } catch {
      setExportError("ดาวน์โหลดภาพผังไม่สำเร็จ");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section
      ref={section}
      role={fullScreen ? "dialog" : undefined}
      aria-modal={fullScreen || undefined}
      aria-label="ผังติดตามการลงทะเบียน Pixel"
      className={
        fullScreen
          ? "fixed inset-0 z-[100] flex h-dvh w-full flex-col overflow-hidden bg-[#111b29]"
          : "space-y-2"
      }
    >
      <div
        className={`flex flex-wrap items-end justify-between gap-x-4 gap-y-2 ${fullScreen ? "shrink-0 px-3 py-2" : ""}`}
      >
        <div>
          {zone && (
            <Button
              variant="ghost"
              className="-ml-2 mb-1"
              onClick={() => onArea("")}
            >
              <ArrowLeft size={14} /> กลับผังรวม
            </Button>
          )}
          <h2 className="text-base font-semibold">
            {zone ? `ผังที่นั่งโซน ${zone.area}` : "ผังเวทีและโซนที่นั่ง"}
          </h2>
          {!fullScreen && (
            <p className="mt-0.5 text-xs text-slate-300">
              {zone
                ? `ลงทะเบียนแล้ว ${zone.seats.filter((seat) => seat.registration?.status === "burned").length.toLocaleString()} / ${zone.seats.length.toLocaleString()} ที่นั่ง · กดช่องสีเขียวเพื่อดู Channel / Pixel`
                : `MADRIX · ${data.zones.size} โซน · เลือกโซนเพื่อดูตำแหน่งรายที่นั่ง`}
            </p>
          )}
        </div>
        {fullScreen && (
          <dl
            aria-label="ยอดการลงทะเบียน Pixel"
            className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm tabular-nums"
          >
            <div>
              <dt className="text-xs text-slate-300">ลงทะเบียนทั้งงาน</dt>
              <dd>
                <strong className="text-emerald-300">
                  {eventCount.burned.toLocaleString()}
                </strong>{" "}
                / {eventCount.total.toLocaleString()} ที่นั่ง
              </dd>
            </div>
            {zone && zoneCount && (
              <div>
                <dt className="text-xs text-slate-300">
                  ลงทะเบียนโซน {zone.area}
                </dt>
                <dd>
                  <strong className="text-emerald-300">
                    {zoneCount.burned.toLocaleString()}
                  </strong>{" "}
                  / {zoneCount.total.toLocaleString()} ที่นั่ง
                </dd>
              </div>
            )}
            {stale && (
              <div>
                <dt className="sr-only">สถานะการอัปเดต</dt>
                <dd className="text-xs text-amber-200">
                  ดึงยอดไม่สำเร็จ · แสดงยอดล่าสุด
                </dd>
              </div>
            )}
          </dl>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Field label="เลือกโซนบนผัง">
            <select
              value={zone?.area ?? ""}
              onChange={(event) => onArea(event.target.value)}
            >
              <option value="">ผังรวม</option>
              {zones.map(({ area }) => (
                <option key={area}>{area}</option>
              ))}
            </select>
          </Field>
          {!fullScreen && (
            <Button busy={exporting} onClick={() => void download()}>
              <Download size={14} /> ดาวน์โหลดภาพ PNG
            </Button>
          )}
          <button
            ref={fullScreenButton}
            className="btn btn-default"
            onClick={fullScreen ? closeFullScreen : openFullScreen}
          >
            {fullScreen ? <Minimize size={15} /> : <Maximize size={15} />}
            {fullScreen ? "ออกจากเต็มจอ" : "เต็มจอผัง Pixel"}
          </button>
        </div>
      </div>
      {!fullScreen && exportError && (
        <p role="alert" className="text-sm text-rose-300">
          {exportError}
        </p>
      )}
      {!fullScreen && data.unmappedRows > 0 && (
        <p className="text-xs text-amber-200">
          จับคู่ตำแหน่งไม่ได้ {data.unmappedRows.toLocaleString()} รายการ ·
          ดูข้อมูลได้จากตาราง
        </p>
      )}
      <div
        className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 ${fullScreen ? "shrink-0 px-3 pb-2" : ""}`}
      >
        {fullScreen && (
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label="กรองสถานะที่นั่งบนผัง"
          >
            {seatFilters.map(([value, label]) => (
              <Button
                key={value}
                className="min-h-9"
                variant={filter === value ? "primary" : "default"}
                aria-pressed={filter === value}
                onClick={() => changeSeatFilter(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
        {filter !== "all" ? (
          <span role="status">
            {visibleCount
              ? `แสดง ${visibleCount.toLocaleString()} ที่นั่งบนผัง`
              : `ไม่มีที่นั่งตรงกับตัวกรองใน${zone ? `โซน ${zone.area}` : "ผังรวม"}`}
          </span>
        ) : (
          <>
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-emerald-300" />{" "}
              ลงทะเบียนแล้ว
            </span>
            {zone && (
              <>
                <span className="flex items-center gap-1.5">
                  <span
                    style={{ background: pending }}
                    className="size-2.5 rounded-sm border border-slate-500"
                  />
                  ยังไม่ลงทะเบียน
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    style={{ background: unknown }}
                    className="size-2.5 rounded-sm border border-slate-600"
                  />
                  ไม่มีข้อมูลสถานะ
                </span>
              </>
            )}
          </>
        )}
      </div>
      <PixelRegistrationViewport
        svg={svg}
        area={zone?.area ?? ""}
        fullScreen={fullScreen}
        viewport={
          zone
            ? [0, 0, zoneWidth, zoneHeight]
            : [-12, -8, data.width + 24, data.height + 20]
        }
        checkedAt={checkedAt}
      >
        {!zone ? (
          <>
            <rect
              x={-5}
              y={data.runwayY - 6}
              width={data.width + 10}
              height={12}
              rx="2"
              fill="#d8e3ec"
            />
            <text
              x={data.width / 2}
              y={data.runwayY}
              textAnchor="middle"
              dominantBaseline="central"
              fill="#203147"
              fontSize="5.5"
              fontWeight="700"
            >
              RUNWAY STAGE
            </text>
            <text
              x={data.width / 2}
              y={25}
              textAnchor="middle"
              fill="#b8c8da"
              fontSize="5.5"
              fontWeight="700"
            >
              FOH
            </text>
            {overviewZones.map(
              ({
                area,
                minX,
                minY,
                maxX,
                maxY,
                seats,
                visible,
                registered: active,
              }) => {
                const color = tierColors.get(area[0]) ?? "#b8c8da";
                const centerX = (minX + maxX) / 2;
                const centerY = (minY + maxY) / 2;
                const count =
                  filter === "pending" ? visible.length : active.length;
                const label = count ? `${area} · ${count}` : area;
                const labelWidth = Math.max(13, label.length * 3 + 4);
                return (
                  <g
                    key={area}
                    data-zone={area}
                    className="group cursor-pointer outline-none"
                    role="button"
                    tabIndex={0}
                    aria-label={`โซน ${area} ${filter === "pending" ? "ยังไม่ลงทะเบียน" : "ลงทะเบียน"} ${count} จาก ${seats.length} ที่นั่ง`}
                    onClick={() => onArea(area)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onArea(area);
                      }
                    }}
                  >
                    <rect
                      x={minX - 0.45}
                      y={minY - 1}
                      width={maxX - minX + 0.9}
                      height={maxY - minY + 2}
                      fill="transparent"
                    />
                    {filter !== "burned" && visible.length > 0 && (
                      <path
                        d={visible
                          .map(({ x, y }) => `M${x},${y}h.01`)
                          .join(" ")}
                        fill="none"
                        stroke={color}
                        strokeOpacity=".59"
                        strokeWidth="1"
                        strokeLinecap="round"
                      />
                    )}
                    <rect
                      x={centerX - labelWidth / 2}
                      y={centerY - 3.5}
                      width={labelWidth}
                      height={7}
                      rx="1.7"
                      fill="#111b29"
                      stroke={active.length ? registered : color}
                      strokeWidth=".35"
                      className="group-hover:stroke-white group-focus-visible:stroke-white"
                    />
                    <text
                      x={centerX}
                      y={centerY}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill={active.length ? registered : "#e4edf8"}
                      fontSize="4.8"
                      fontWeight="650"
                    >
                      {label}
                    </text>
                  </g>
                );
              },
            )}
            <g pointerEvents="none" aria-hidden="true">
              {overviewZones.flatMap(({ area, registered: active }) =>
                active.map((seat) => (
                  <circle
                    key={seat.pos}
                    data-registered-seat={`${area}-${seat.row}-${seat.number}`}
                    cx={seat.x}
                    cy={seat.y}
                    r="1.5"
                    fill={registered}
                    stroke="#0c302b"
                    strokeWidth=".35"
                  />
                )),
              )}
            </g>
            <text
              x={data.width}
              y={data.height + 8}
              textAnchor="end"
              fill="#b8c8da"
              fontSize="4.5"
            >
              {time(checkedAt)}
            </text>
          </>
        ) : (
          <>
            <text x={16} y={20} fill="#e4edf8" fontSize="13" fontWeight="700">
              {zone.area}
            </text>
            <text x={left + 8} y={20} fill="#b8c8da" fontSize="11">
              {time(checkedAt)}
            </text>
            <text
              x={zoneWidth - 14}
              y={runwayAbove ? 20 : zoneHeight - 13}
              textAnchor="end"
              fill="#b8c8da"
              fontSize="11"
              fontWeight="700"
            >
              {runwayAbove ? "↑ RUNWAY STAGE" : "↓ RUNWAY STAGE"}
            </text>
            {[...rows].map(([y, { label }]) => (
              <text
                key={y}
                x={left / 2}
                y={top + (y - zone.minY) * scale}
                textAnchor="middle"
                dominantBaseline="central"
                fill="#b8c8da"
                fontSize="11"
              >
                {label}
              </text>
            ))}
            {zoneSeats.map((seat) => {
              const x = left + (seat.x - zone.minX) * scale;
              const y = top + (seat.y - zone.minY) * scale;
              const burned = seat.registration?.status === "burned";
              const isSelected = seat === selected;
              const color = burned
                ? registered
                : seat.registration?.status === "pending"
                  ? pending
                  : unknown;
              const label = `แถว ${seat.row || "—"} ที่นั่ง ${seat.number || "—"}`;
              return (
                <g
                  key={seat.pos}
                  data-seat={`${seat.row}-${seat.number}`}
                  data-madrix-x={seat.x}
                  data-madrix-y={seat.y}
                  ref={isSelected ? selectedMark : undefined}
                  className={burned ? "venue-zone" : undefined}
                  role={burned ? "button" : undefined}
                  tabIndex={burned ? 0 : undefined}
                  aria-pressed={burned ? isSelected : undefined}
                  aria-label={burned ? `${label} ลงทะเบียนแล้ว` : undefined}
                  onClick={burned ? () => onSeat(seat.pos) : undefined}
                  onKeyDown={(event) => {
                    if (
                      burned &&
                      (event.key === "Enter" || event.key === " ")
                    ) {
                      event.preventDefault();
                      onSeat(seat.pos);
                    }
                  }}
                >
                  <title>{label}</title>
                  <rect
                    x={x - seatWidth / 2}
                    y={y - seatHeight / 2}
                    width={seatWidth}
                    height={seatHeight}
                    rx="3"
                    fill={color}
                    stroke={isSelected ? "#fde68a" : "none"}
                    strokeWidth="2"
                  />
                  <text
                    x={x}
                    y={y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={columnGap === 1 ? 8 : 10}
                    fill={burned ? "#0a2c25" : "#e4edf8"}
                    fontWeight={burned ? "700" : "400"}
                  >
                    {seat.number}
                  </text>
                </g>
              );
            })}
          </>
        )}
      </PixelRegistrationViewport>
      {zone && selected && (
        <p
          className={`flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-200 ${fullScreen ? "shrink-0 border-t border-slate-700/70 px-3 py-2" : ""}`}
          role="status"
        >
          <strong>
            โซน {zone.area} · แถว {selected.row} · ที่นั่ง {selected.number}
          </strong>
          {zoneSeats.includes(selected) ? (
            <>
              <span>
                Channel {selected.registration?.channel ?? "—"} / Pixel{" "}
                {selected.registration?.pixel ?? "—"}
              </span>
              <span
                className={
                  selected.registration?.status === "burned"
                    ? "text-emerald-300"
                    : "text-slate-300"
                }
              >
                {
                  registrationStatusLabels[
                    selected.registration?.status ?? "unknown"
                  ]
                }
              </span>
            </>
          ) : (
            <span className="text-slate-300">ที่นั่งที่เลือกอยู่นอกตัวกรอง</span>
          )}
        </p>
      )}
    </section>
  );
}
