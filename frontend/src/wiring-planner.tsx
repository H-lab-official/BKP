import { H8Connections } from "./h8-connections";
import { useEffect, useRef, useState } from "react";
import { Download, Plus, Save, Trash2, Undo2 } from "lucide-react";
import { api, downloadJSON } from "./api";
import { Button, Field } from "./ui";
import type { Zone } from "./types";
import type { SharedControllerPlan } from "./controller-draft";
import { controllerPlan } from "./controller-overlay";
import { placements, tiers, VenueStage } from "./venue-layout";
import { arrangeH8 } from "./wiring-topology";
import { h8U } from "./venue-print-model";
import { arenaHeights, arenaWiring } from "./wiring-arena";
import {
  cableLength,
  capacityProblem,
  emptyWiring,
  minimumHubs,
  readWiring,
  type Point,
  type WiringDraft,
} from "./wiring-model";

const key = "seatcollab.wiring:" + controllerPlan.taskId;
const rowKey = (id: string) => id;
function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.1,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  min: number;
  max: number;
  step?: number;
}) {
  return (
    <Field label={label}>
      <input
        type="number"
        aria-label={label}
        value={value ?? ""}
        placeholder="ยังไม่ทราบ"
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const v = e.target.value === "" ? null : Number(e.target.value);
          if (
            v === null ||
            (Number.isFinite(v) &&
              v >= min &&
              v <= max &&
              (step !== 1 || Number.isInteger(v)))
          )
            onChange(v);
        }}
      />
    </Field>
  );
}
export function WiringPlanner({ zones }: { zones: Zone[] }) {
  const [draft, setDraft] = useState<WiringDraft>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw
        ? readWiring(
            raw,
            controllerPlan.taskId,
            new Set(controllerPlan.controllers.map((c) => c.id)),
            new Set(zones.map((z) => z.area)),
          )
        : emptyWiring(controllerPlan.taskId);
    } catch {
      return emptyWiring(controllerPlan.taskId);
    }
  });
  const [shared, setShared] = useState<SharedControllerPlan | null>(null),
    [sourceLoaded, setSourceLoaded] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState("");
  const [view, setView] = useState<"top" | "3d">("top"),
    [area, setArea] = useState(zones[0]?.area || ""),
    [hubId, setHubId] = useState(draft.hubs[0]?.id || ""),
    [controllerId, setControllerId] = useState(
      controllerPlan.controllers[0].id,
    ),
    [routeId, setRouteId] = useState(""),
    [editingPath, setEditingPath] = useState(false),
    [yaw, setYaw] = useState(25),
    [pitch, setPitch] = useState(45);
  const svg = useRef<SVGSVGElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    drag = useRef<{ id: number; hub: string; dx: number; dy: number } | null>(
      null,
    );
  const [focusZone, setFocusZone] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [expanded]);
  const [beforeArena, setBeforeArena] = useState<WiringDraft | null>(null);
  useEffect(() => {
    let active = true;
    const load = () =>
      api<{ plan: SharedControllerPlan | null }>(
        `/controller-plans/${controllerPlan.taskId}`,
      )
        .then((r) => {
          if (active) {
            setShared(r.plan);
            setSourceLoaded(true);
          }
        })
        .catch((e) => {
          if (active) {
            setError(e.message);
            setSourceLoaded(false);
          }
        });
    void load();
    window.addEventListener("controller-plan-updated", load);
    return () => {
      active = false;
      window.removeEventListener("controller-plan-updated", load);
    };
  }, []);
  const controllers = controllerPlan.controllers.map((c) => ({
    ...c,
    ...(shared?.data.overrides[c.id] || {}),
  }));
  const seats = zones.reduce(
    (s, z) =>
      s +
      z.zone_data.items.filter((i) => !i.ignore && i.status !== "removed")
        .length,
    0,
  );
  const demand =
    draft.demand === "controllers"
      ? controllers.length
      : draft.demand === "seats"
        ? seats
        : null;
  const minimum =
    demand === null ? null : minimumHubs(demand, draft.ports, draft.perPort);
  const selectedHub = draft.hubs.find((h) => h.id === hubId),
    selectedRoute = draft.routes.find((r) => r.id === routeId),
    selectedZone = zones.find((z) => z.area === area),
    level = draft.levels[area] || { base: null, rowRise: null };
  const controller = controllers.find((c) => c.id === controllerId)!;
  function change(fn: (d: WiringDraft) => WiringDraft) {
    setDraft((d) => fn(d));
    setSaved("");
  }
  function field<K extends keyof WiringDraft>(name: K, value: WiringDraft[K]) {
    change((d) => ({ ...d, [name]: value }));
  }
  function hubPosition(patch: Partial<Point>) {
    if (selectedHub)
      change((d) => ({
        ...d,
        routes: d.routes.map((r) =>
          r.hub === hubId ? { ...r, surveyed: false } : r,
        ),
        hubs: d.hubs.map((h) =>
          h.id === hubId
            ? {
                ...h,
                lanSurveyed: false,
                position: { ...h.position, ...patch },
              }
            : h,
        ),
      }));
  }
  function moveNetwork(id: string, patch: Partial<Point>) {
    change((d) => ({
      ...d,
      networkHubs: d.networkHubs?.map((n) =>
        n.id === id ? { ...n, position: { ...n.position, ...patch } } : n,
      ),
      hubs: d.hubs.map((h) =>
        h.networkHub === id ? { ...h, lanSurveyed: false } : h,
      ),
    }));
  }
  function routePatch(patch: Partial<WiringDraft["routes"][number]>) {
    if (selectedRoute)
      change((d) => ({
        ...d,
        routes: d.routes.map((r) =>
          r.id === routeId ? { ...r, ...patch } : r,
        ),
      }));
  }
  function endpoint(id: string): Point {
    const c = controllers.find((c) => c.id === id)!;
    return { ...c.position, z: draft.controllerHeights[id] ?? null };
  }
  function points(r: WiringDraft["routes"][number]) {
    const hub = draft.hubs.find((h) => h.id === r.hub)!;
    return [hub.position, ...r.via, endpoint(r.controller)];
  }
  function issue(r: WiringDraft["routes"][number]) {
    const length = cableLength(
      points(r),
      draft.metersPerUnit,
      draft.slackPercent,
    );
    return (
      capacityProblem(draft, r) ||
      (!sourceLoaded || !shared ? "ยังไม่โหลดแผนทีม" : null) ||
      (length === null ? "ขาดสเกลหรือความสูง" : null) ||
      (draft.maxCable === null ? "ยังไม่ระบุสายยาวสูงสุด" : null) ||
      (length !== null && draft.maxCable !== null && length > draft.maxCable
        ? "สายเกินระยะสูงสุด"
        : null) ||
      (!r.surveyed ? "ยังไม่ตรวจทางผ่านจริง" : null)
    );
  }
  function project(p: { x: number; y: number; z?: number | null }) {
    if (view === "top") return { x: p.x, y: p.y };
    const angle = (yaw * Math.PI) / 180,
      tilt = (pitch * Math.PI) / 180,
      x = p.x - 600,
      y = p.y - 385;
    return {
      x: 600 + (x * Math.cos(angle) - y * Math.sin(angle)) * 0.9,
      y:
        400 +
        (x * Math.sin(angle) + y * Math.cos(angle)) * Math.sin(tilt) * 0.9 -
        ((p.z ?? 0) / (draft.metersPerUnit || 0.1)) * Math.cos(tilt),
    };
  }
  function poly(points: { x: number; y: number; z?: number | null }[]) {
    return points
      .map((p) => {
        const v = project(p);
        return `${v.x},${v.y}`;
      })
      .join(" ");
  }
  const corners = placements
    .flatMap<Point>((p) => {
      const z = draft.levels[p.area]?.base ?? 0;
      const far =
        z +
        Math.max(
          0,
          (zones.find((v) => v.area === p.area)?.zone_data.row || 1) - 1,
        ) *
          (draft.levels[p.area]?.rowRise || 0);
      return [
        { x: p.x, y: p.y, z },
        { x: p.x + p.w, y: p.y, z },
        { x: p.x + p.w, y: p.y + p.h, z: far },
        { x: p.x, y: p.y + p.h, z: far },
      ];
    })
    .concat(
      draft.hubs.map((h) => h.position),
      (draft.networkHubs || []).map((n) => n.position),
      draft.hubs.flatMap((h) => h.lanVia || []),
      controllers.map((c) => endpoint(c.id)),
      draft.routes.flatMap((r) => r.via),
    )
    .map(project);
  const minX = Math.min(-40, ...corners.map((p) => p.x - 50)),
    maxX = Math.max(1240, ...corners.map((p) => p.x + 50)),
    minY = Math.min(-30, ...corners.map((p) => p.y - 50)),
    maxY = Math.max(800, ...corners.map((p) => p.y + 50));
  function cursor(event: { clientX: number; clientY: number }) {
    const el = svg.current!;
    const p = el.createSVGPoint();
    p.x = event.clientX;
    p.y = event.clientY;
    const matrix = el.getScreenCTM();
    return matrix ? p.matrixTransform(matrix.inverse()) : p;
  }
  function selectArea(area: string) {
    setArea(area);
  }
  return (
    <section
      aria-label="วางแผน Wiring"
      className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#111b29] ${expanded ? "fixed inset-2 z-50" : ""}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 px-4 py-3">
        <div>
          <h2 className="font-semibold">Wiring · วางอุปกรณ์และสำรวจแนวสาย</h2>
          <p className="mt-1 text-xs text-slate-300">
            ร่างบนเครื่องนี้ · ไม่แก้แผน RF หรือ Pixel · ผังยังไม่ใช่มาตราส่วนจริง
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            aria-pressed={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "ออกจากเต็มจอ Wiring" : "เต็มจอ Wiring"}
          </Button>
          <Button
            onClick={() => {
              try {
                localStorage.setItem(key, JSON.stringify(draft));
                window.dispatchEvent(new Event("wiring-draft-updated"));
                setSaved("บันทึกร่างบนเครื่องนี้แล้ว");
                setError("");
              } catch {
                setError("บันทึกร่างไม่ได้ กรุณาดาวน์โหลด JSON");
              }
            }}
          >
            <Save size={14} />
            บันทึกร่าง
          </Button>
          <Button
            onClick={() => downloadJSON(draft, "between-my-lips-wiring.json")}
          >
            <Download size={14} />
            ส่งออกร่าง
          </Button>
          <Button onClick={() => fileInput.current?.click()}>
            เปิดร่าง JSON
          </Button>
          <input
            ref={fileInput}
            hidden
            type="file"
            accept=".json"
            aria-label="เปิดร่าง Wiring JSON"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                if (file.size > 4 * 1024 * 1024)
                  throw new Error("ไฟล์ต้องไม่เกิน 4 MB");
                const next = readWiring(
                  await file.text(),
                  controllerPlan.taskId,
                  new Set(controllers.map((c) => c.id)),
                  new Set(zones.map((z) => z.area)),
                );
                setDraft(next);
                setHubId(next.hubs[0]?.id || "");
                setRouteId("");
                setEditingPath(false);
                setSaved("เปิดร่างแล้ว ยังไม่บันทึกบนเครื่อง");
                setError("");
              } catch (e) {
                setError((e as Error).message);
              } finally {
                e.target.value = "";
              }
            }}
          />
        </div>
      </header>
      {(error || saved) && (
        <p
          role={error ? "alert" : "status"}
          className={`px-4 py-2 text-sm ${error ? "text-rose-300" : "text-emerald-300"}`}
        >
          {error || saved}
        </p>
      )}
      {draft.elevationBasis === "arena-concept" && (
        <p
          role="status"
          className="border-b border-amber-500/30 bg-amber-300/5 px-4 py-2 text-xs text-amber-200"
        >
          ระดับ Arena จำลอง · ค่าที่ตั้งขึ้นเพื่อวางแผน ไม่ใช่ระดับจริงของสถานที่ ·
          เมตรบนผังและทางเดินสายยังต้องตรวจแยก
        </p>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_320px] lg:overflow-hidden">
        <div className="flex min-h-[480px] min-w-0 flex-col p-3 lg:min-h-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Button
              aria-pressed={view === "top"}
              onClick={() => setView("top")}
            >
              2D · วางตำแหน่ง
            </Button>
            <Button
              aria-pressed={view === "3d"}
              onClick={() => {
                setView("3d");
                setEditingPath(false);
              }}
            >
              3D จำลอง
            </Button>
            <Button
              disabled={view !== "top"}
              aria-pressed={focusZone && view === "top"}
              onClick={() => setFocusZone((v) => !v)}
            >
              {focusZone ? "ดูผังทั้งหมด" : "ขยายโซนที่เลือก"}
            </Button>
            <span className="text-xs text-slate-300">
              น้ำเงิน: H8 · เหลือง: แนวที่เลือก · สีส้ม: ยังไม่ทราบระดับ
            </span>
          </div>
          {view === "3d" && (
            <div className="mb-2 flex flex-wrap gap-3 text-xs">
              <label>
                หมุนผัง
                <input
                  aria-label="หมุนผัง Wiring 3D"
                  type="range"
                  min="-180"
                  max="180"
                  value={yaw}
                  onChange={(e) => setYaw(Number(e.target.value))}
                />
              </label>
              <label>
                มุมก้ม
                <input
                  aria-label="มุมก้ม Wiring 3D"
                  type="range"
                  min="15"
                  max="80"
                  value={pitch}
                  onChange={(e) => setPitch(Number(e.target.value))}
                />
              </label>
              <span>แสดงระดับที่ไม่ทราบเป็น 0 เพื่อดูภาพเท่านั้น ไม่ใช้คำนวณสาย</span>
            </div>
          )}
          {editingPath && (
            <p role="status" className="mb-2 text-sm text-amber-200">
              คลิกผังเพื่อเพิ่มจุดเลี้ยวให้ {routeId} แล้วระบุความสูงของแต่ละจุดในรายการ
            </p>
          )}
          <svg
            ref={svg}
            viewBox={
              view === "top" && focusZone
                ? (() => {
                    const p = placements.find((p) => p.area === area);
                    return p
                      ? `${p.x - 25} ${p.y - 25} ${p.w + 50} ${p.h + 50}`
                      : "0 0 1200 770";
                  })()
                : `${view === "top" ? 0 : minX} ${view === "top" ? 0 : minY} ${view === "top" ? 1200 : maxX - minX} ${view === "top" ? 770 : maxY - minY}`
            }
            className="min-h-0 w-full flex-1 select-none"
            style={{ touchAction: "none" }}
            aria-label={view === "top" ? "ผัง Wiring 2D" : "ผัง Wiring 3D จำลอง"}
            onPointerDown={(e) => {
              if (view !== "top" || e.button !== 0) return;
              const id = (e.target as Element)
                .closest("[data-wiring-hub]")
                ?.getAttribute("data-wiring-hub");
              if (!id) return;
              const h =
                draft.hubs.find((h) => h.id === id) ||
                draft.networkHubs?.find((h) => h.id === id);
              if (!h) return;
              const p = cursor(e);
              drag.current = {
                id: e.pointerId,
                hub: id,
                dx: h.position.x - p.x,
                dy: h.position.y - p.y,
              };
              if (draft.hubs.some((h) => h.id === id)) setHubId(id);
              svg.current?.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const s = drag.current;
              if (!s || s.id !== e.pointerId) return;
              const p = cursor(e);
              const patch = {
                x: Math.max(0, Math.min(1200, p.x + s.dx)),
                y: Math.max(0, Math.min(770, p.y + s.dy)),
              };
              if (draft.networkHubs?.some((n) => n.id === s.hub)) {
                moveNetwork(s.hub, patch);
                return;
              }
              change((d) => ({
                ...d,
                routes: d.routes.map((r) =>
                  r.hub === s.hub ? { ...r, surveyed: false } : r,
                ),
                hubs: d.hubs.map((h) =>
                  h.id === s.hub
                    ? {
                        ...h,
                        lanSurveyed: false,
                        position: {
                          ...h.position,
                          x: Math.max(0, Math.min(1200, p.x + s.dx)),
                          y: Math.max(0, Math.min(770, p.y + s.dy)),
                        },
                      }
                    : h,
                ),
              }));
            }}
            onPointerUp={(e) => {
              drag.current = null;
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                e.currentTarget.releasePointerCapture(e.pointerId);
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onClick={(e) => {
              if (
                view !== "top" ||
                !editingPath ||
                !selectedRoute ||
                (e.target as Element).closest("[data-wiring-hub]")
              )
                return;
              const p = cursor(e);
              if (p.x >= 0 && p.x <= 1200 && p.y >= 0 && p.y <= 770)
                routePatch({
                  via: [...selectedRoute.via, { x: p.x, y: p.y, z: null }],
                  surveyed: false,
                });
            }}
          >
            {view === "top" ? (
              <VenueStage />
            ) : (
              <g pointerEvents="none">
                <polygon
                  points={poly([
                    { x: 188, y: 349, z: 0 },
                    { x: 1012, y: 349, z: 0 },
                    { x: 1012, y: 411, z: 0 },
                    { x: 188, y: 411, z: 0 },
                  ])}
                  fill="#cbd5e1"
                />
                <text
                  {...project({ x: 500, y: 380, z: 0 })}
                  fontSize="18"
                  fill="#142235"
                >
                  RUNWAY · ระดับยังไม่สำรวจ
                </text>
              </g>
            )}
            {[...placements]
              .sort(
                (a, b) =>
                  project({ x: a.x, y: a.y }).y - project({ x: b.x, y: b.y }).y,
              )
              .map((p) => {
                const l = draft.levels[p.area],
                  z = l?.base ?? 0,
                  active = area === p.area,
                  color = tiers.find((t) => t.letter === p.area[0])!.color,
                  c = [
                    { x: p.x, y: p.y, z },
                    { x: p.x + p.w, y: p.y, z },
                    { x: p.x + p.w, y: p.y + p.h, z },
                    { x: p.x, y: p.y + p.h, z },
                  ];
                return (
                  <g
                    key={p.area}
                    role="button"
                    tabIndex={0}
                    aria-label={`ระดับโซน ${p.area}`}
                    onClick={() => selectArea(p.area)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        selectArea(p.area);
                      }
                    }}
                    className="cursor-pointer"
                  >
                    {view === "3d" && z !== 0 && (
                      <polygon
                        points={poly([
                          c[3],
                          c[2],
                          { ...c[2], z: 0 },
                          { ...c[3], z: 0 },
                        ])}
                        fill={color}
                        fillOpacity=".2"
                        stroke={color}
                      />
                    )}
                    <polygon
                      points={poly(c)}
                      fill={color}
                      fillOpacity={active ? 0.35 : 0.13}
                      stroke={
                        l?.base === null || !l
                          ? "#f59e0b"
                          : active
                            ? "#fde68a"
                            : color
                      }
                      strokeWidth={active ? 3 : 1}
                    />
                    {view === "3d" &&
                      l?.base !== null &&
                      l?.base !== undefined &&
                      (l.rowRise || 0) > 0 &&
                      Array.from(
                        {
                          length:
                            zones.find((v) => v.area === p.area)?.zone_data
                              .row || 1,
                        },
                        (_, r) => {
                          const rows =
                            zones.find((v) => v.area === p.area)?.zone_data
                              .row || 1;
                          const y = p.y + (r * p.h) / rows,
                            height = z + r * (l.rowRise || 0);
                          return (
                            <g key={r} pointerEvents="none">
                              <polygon
                                points={poly([
                                  { x: p.x, y, z: height },
                                  { x: p.x + p.w, y, z: height },
                                  {
                                    x: p.x + p.w,
                                    y: y + p.h / rows,
                                    z: height,
                                  },
                                  { x: p.x, y: y + p.h / rows, z: height },
                                ])}
                                fill={color}
                                fillOpacity={active ? 0.35 : 0.15}
                                stroke={color}
                                strokeWidth=".6"
                              />
                              {r > 0 && (
                                <polygon
                                  points={poly([
                                    { x: p.x, y, z: height },
                                    { x: p.x + p.w, y, z: height },
                                    {
                                      x: p.x + p.w,
                                      y,
                                      z: height - (l.rowRise || 0),
                                    },
                                    { x: p.x, y, z: height - (l.rowRise || 0) },
                                  ])}
                                  fill={color}
                                  fillOpacity=".25"
                                  stroke={color}
                                  strokeWidth=".5"
                                />
                              )}
                            </g>
                          );
                        },
                      )}
                    <text
                      {...project({ x: p.x + 5, y: p.y + 12, z })}
                      fontSize="10"
                      fill="#f1f5f9"
                    >
                      {p.area}
                      {l?.base !== null && l?.base !== undefined
                        ? ` · ${l.base}m`
                        : " · ?"}
                    </text>
                  </g>
                );
              })}
            {selectedZone &&
              (() => {
                const p = placements.find((p) => p.area === area);
                if (!p) return null;
                const columns = selectedZone.zone_data.column,
                  rows = selectedZone.zone_data.row;
                return selectedZone.zone_data.items
                  .filter((i) => !i.ignore && i.status !== "removed")
                  .map((item, index) => {
                    const pos = item.pos ?? item.idIndex,
                      r = Math.floor(pos / columns),
                      c = pos % columns,
                      point = project({
                        x: p.x + ((c + 0.5) * p.w) / columns,
                        y: p.y + ((r + 0.5) * p.h) / rows,
                        z:
                          level.base === null
                            ? 0
                            : level.base + r * (level.rowRise ?? 0),
                      });
                    return (
                      <circle
                        key={index}
                        cx={point.x}
                        cy={point.y}
                        r="1.5"
                        fill="#e2e8f0"
                        pointerEvents="all"
                      >
                        <title>{item.name} · ตำแหน่งอ้างอิงกริด ไม่ใช่ระยะจริง</title>
                      </circle>
                    );
                  });
              })()}
            {draft.routes
              .filter((r) => showAll || r.hub === hubId || r.id === routeId)
              .map((r) => (
                <polyline
                  key={r.id}
                  data-testid="wiring-route"
                  points={poly(points(r))}
                  fill="none"
                  stroke={
                    r.id === routeId
                      ? "#fcd34d"
                      : issue(r)
                        ? "#fb923c"
                        : "#6ee7b7"
                  }
                  strokeWidth={r.id === routeId ? 4 : 2}
                  strokeDasharray={r.surveyed ? undefined : "6 4"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRouteId(r.id);
                    setHubId(r.hub);
                    setControllerId(r.controller);
                  }}
                  className="cursor-pointer"
                >
                  <title>
                    {r.id} · {issue(r) || "ข้อมูลตามค่าที่ระบุครบ"}
                  </title>
                </polyline>
              ))}
            {controllers.map((c) => {
              const p = project(endpoint(c.id));
              return (
                <g
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Wiring ${c.id} Channel ${c.channel} ${c.areas.join("/")}`}
                  onClick={() => setControllerId(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setControllerId(c.id);
                    }
                  }}
                  className="cursor-pointer"
                >
                  <title>
                    {c.id} · Channel {c.channel} · {c.areas.join("/")}
                  </title>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={c.id === controllerId ? 7 : 4}
                    fill={c.id === controllerId ? "#fcd34d" : "#cbd5e1"}
                  />
                  {c.id === controllerId && (
                    <text x={p.x + 8} y={p.y} fontSize="12" fill="#fcd34d">
                      {c.id}
                    </text>
                  )}
                </g>
              );
            })}
            {draft.hubs
              .filter((h) => showAll || h.id === hubId)
              .map((h) => {
                const n = draft.networkHubs?.find((n) => n.id === h.networkHub);
                if (!n) return null;
                const length = cableLength(
                  [h.position, ...(h.lanVia || []), n.position],
                  draft.metersPerUnit,
                  draft.slackPercent,
                );
                return (
                  <polyline
                    key={"lan-" + h.id}
                    points={poly([h.position, ...(h.lanVia || []), n.position])}
                    fill="none"
                    stroke={
                      length !== null &&
                      draft.maxLan != null &&
                      length > draft.maxLan
                        ? "#f87171"
                        : "#38bdf8"
                    }
                    strokeWidth="3"
                    strokeDasharray="10 5"
                  >
                    <title>
                      {h.id} → {n.id} ·{" "}
                      {length === null
                        ? "ยังไม่ทราบระยะ"
                        : length.toFixed(2) + " ม."}{" "}
                      · แนวร่าง ต้องสำรวจทางเดินสาย
                    </title>
                  </polyline>
                );
              })}
            {draft.networkHubs?.map((n) => {
              const p = project(n.position);
              return (
                <g
                  key={n.id}
                  data-wiring-hub={n.id}
                  data-testid="wiring-network-hub"
                  className={view === "top" ? "cursor-move" : ""}
                >
                  <rect
                    x={p.x - 30}
                    y={p.y - 15}
                    width="60"
                    height="30"
                    rx="5"
                    fill="#075985"
                    stroke="#7dd3fc"
                    strokeWidth="2"
                  />
                  <text
                    x={p.x}
                    y={p.y + 4}
                    textAnchor="middle"
                    fill="white"
                    fontSize="12"
                    pointerEvents="none"
                  >
                    {n.id}
                  </text>
                  <title>Hub {n.id} · ลากย้ายในมุมมอง 2D</title>
                </g>
              );
            })}
            {draft.hubs.map((h) => {
              const p = project(h.position);
              return (
                <g
                  key={h.id}
                  data-testid="wiring-hub"
                  data-wiring-hub={h.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`ย้าย ${h.id}`}
                  onClick={() => setHubId(h.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setHubId(h.id);
                    }
                  }}
                  className={view === "top" ? "cursor-move" : "cursor-pointer"}
                >
                  <rect
                    x={p.x - 25}
                    y={p.y - 12}
                    width="50"
                    height="24"
                    rx="4"
                    fill="#183749"
                    stroke={hubId === h.id ? "#fde68a" : "#7dd3fc"}
                    strokeWidth="2"
                  />
                  <text
                    x={p.x}
                    y={p.y + 4}
                    textAnchor="middle"
                    fontSize="11"
                    fill="#e0f2fe"
                    pointerEvents="none"
                  >
                    {h.id}
                  </text>
                </g>
              );
            })}
          </svg>
          <p className="mt-2 text-xs text-slate-300">
            แสดงเก้าอี้เฉพาะโซน {area} ตามกริดในไฟล์ · 3D จำลองเพื่อดูต่างระดับ
            ไม่ใช่โมเดลสำรวจจริง · H8 ลากได้ใน 2D
          </p>
        </div>
        <aside
          aria-label="ตั้งค่า Wiring"
          className="space-y-5 overflow-y-auto border-t border-slate-700 p-4 text-sm lg:border-l lg:border-t-0"
        >
          <section className="space-y-3">
            <h3 className="font-semibold">สเปก H8 และจำนวนขั้นต่ำ</h3>
            <p className="text-xs text-amber-200">
              สเปกที่ยืนยัน: H8 8 ช่อง จัดอัตโนมัติใช้ 6 ช่องต่อกล่อง ช่อง 7–8 ต่อเพิ่มเองได้
            </p>
            <Button
              disabled={!sourceLoaded || !shared}
              onClick={() => {
                if (
                  draft.hubs.length &&
                  !confirm("จัด H8 และแนวสายใหม่แทนร่างเดิม?")
                )
                  return;
                setBeforeArena(draft);
                const next = arrangeH8(
                  arenaWiring(draft, zones, controllers),
                  controllers,
                );
                setDraft(next);
                setHubId(next.hubs[0]?.id || "");
                setRouteId("");
                setEditingPath(false);
                setSaved("");
                setView("3d");
              }}
            >
              จัด H8 ตามสองฝั่ง Runway
            </Button>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
              />
              แสดงสายทุก H8
            </label>
            <p className="text-xs text-slate-300">
              เส้นฟ้า: LAN เข้า Hub · เส้นส้ม: H8 ไป Controller · เริ่มต้นแสดงสายของ H8
              ที่เลือก
            </p>
            {draft.physicalPorts && (
              <p>
                มี {draft.availableH8 ?? "?"} H8 · รองรับ{" "}
                {(draft.availableH8 || 0) * (draft.ports || 0)} Controller ·
                เหลือ{" "}
                {Math.max(
                  0,
                  (draft.availableH8 || 0) * (draft.ports || 0) -
                    controllers.length,
                )}{" "}
                ช่องใช้งาน
              </p>
            )}
            <NumberField
              label="จำนวน H8 ที่มี"
              value={draft.availableH8 ?? null}
              min={0}
              max={500}
              step={1}
              onChange={(v) => field("availableH8", v ?? undefined)}
            />
            <Field label="ปลายสายที่ต้องนับ">
              <select
                aria-label="ปลายสายที่ต้องนับ"
                value={draft.demand}
                onChange={(e) =>
                  field("demand", e.target.value as WiringDraft["demand"])
                }
              >
                <option value="">เลือกชนิดปลายสาย</option>
                <option value="controllers">
                  Controller · {controllers.length} เครื่อง
                </option>
                <option value="seats">
                  เก้าอี้ / แท่งไฟ · {seats.toLocaleString()} ตัว
                </option>
              </select>
            </Field>
            <NumberField
              label="ช่องใช้งานต่อ H8"
              value={draft.ports}
              min={1}
              max={draft.physicalPorts ?? 1024}
              step={1}
              onChange={(v) => field("ports", v)}
            />
            <NumberField
              label="ปลายสายต่อพอร์ต"
              value={draft.perPort}
              min={1}
              max={100000}
              step={1}
              onChange={(v) => field("perPort", v)}
            />
            <p role="status">
              {minimum === null
                ? "ยังคำนวณไม่ได้: ต้องเลือกปลายสายและกรอกความจุ"
                : `ขั้นต่ำตามความจุ ${minimum} H8 · วางในร่าง ${draft.hubs.length} เครื่อง`}
            </p>
            {minimum !== null &&
              draft.availableH8 !== undefined &&
              draft.availableH8 < minimum && (
                <p role="alert" className="text-rose-300">
                  H8 ที่มีไม่พอความจุ: ต้องเพิ่มอย่างน้อย {minimum - draft.availableH8}{" "}
                  เครื่อง
                </p>
              )}
            <p className="text-xs text-slate-300">
              ขั้นต่ำ = ปัดขึ้น(จำนวนปลายสาย ÷ พอร์ต ÷ ความจุต่อพอร์ต) ยังไม่รวมข้อจำกัดระยะ
              สายจริง ทางเดิน และต่างระดับ
            </p>
          </section>
          <section className="space-y-3 border-t border-slate-700 pt-4">
            <h3 className="font-semibold">ระยะจริงและสาย</h3>
            <NumberField
              label="สาย LAN ยาวสูงสุดต่อแนว (เมตร)"
              value={draft.maxLan ?? null}
              min={0.01}
              max={100000}
              onChange={(v) => field("maxLan", v)}
            />
            {draft.networkHubs?.map((n) => (
              <div
                key={n.id}
                className="space-y-2 rounded border border-sky-800 p-2"
              >
                <strong>Hub {n.id}</strong>
                {(["x", "y", "z"] as const).map((axis) => (
                  <NumberField
                    key={axis}
                    label={`${n.id} ${axis.toUpperCase()}${axis === "z" ? " (เมตร)" : ""}`}
                    value={n.position[axis]}
                    min={axis === "z" ? -50 : 0}
                    max={axis === "x" ? 1200 : axis === "y" ? 770 : 200}
                    onChange={(v) => {
                      if (v !== null || axis === "z")
                        moveNetwork(n.id, { [axis]: v });
                    }}
                  />
                ))}
              </div>
            ))}
            <NumberField
              label="เมตรต่อหน่วยผัง (ต้องสำรวจ)"
              value={draft.metersPerUnit}
              min={0.0001}
              max={100}
              step={0.0001}
              onChange={(v) => field("metersPerUnit", v)}
            />
            <p className="text-xs text-amber-200">
              ภาพเดิมไม่ใช่มาตราส่วนจริง ค่าเดียวใช้ได้เมื่อปรับผังให้มีสเกลสม่ำเสมอแล้ว
              ระยะสายที่แสดงเป็นเพียงประมาณการ
            </p>
            <NumberField
              label="ความยาวสายสูงสุดต่อช่วง (เมตร)"
              value={draft.maxCable}
              min={0.01}
              max={100000}
              onChange={(v) => field("maxCable", v)}
            />
            <NumberField
              label="เผื่อสาย (%)"
              value={draft.slackPercent}
              min={0}
              max={100}
              onChange={(v) => field("slackPercent", v ?? 0)}
            />
          </section>
          <section className="space-y-3 border-t border-slate-700 pt-4">
            <h3 className="font-semibold">ระดับโซนและการวางเก้าอี้</h3>
            <Button
              onClick={() => {
                if (
                  Object.values(draft.levels).some((l) => l.base !== null) &&
                  !confirm("แทนระดับโซนด้วยชุด Arena สมมุติ? ยกเลิกกลับก่อนเปลี่ยนได้")
                )
                  return;
                setBeforeArena(structuredClone(draft));
                setDraft(arenaWiring(draft, zones, controllers));
                setSaved("");
                setView("3d");
                setError("");
              }}
            >
              ใช้ระดับ Arena จำลอง
            </Button>
            {beforeArena && (
              <Button
                onClick={() => {
                  setDraft(beforeArena);
                  setBeforeArena(null);
                  setSaved("");
                }}
              >
                ยกเลิกชุด Arena ล่าสุด
              </Button>
            )}
            <div className="text-xs text-slate-300">
              <p className="mb-1">ค่าตั้งต้นสมมุติ: พื้นโซน / สูงขึ้นต่อแถว (เมตร)</p>
              {Object.entries(arenaHeights).map(([tier, v]) => (
                <p key={tier}>
                  {tier} · {v.base.toFixed(2)} / +{v.rowRise.toFixed(2)}
                </p>
              ))}
            </div>
            <Field label="เลือกโซน Wiring">
              <select
                aria-label="เลือกโซน Wiring"
                value={area}
                onChange={(e) => setArea(e.target.value)}
              >
                {zones.map((z) => (
                  <option key={z.area}>{z.area}</option>
                ))}
              </select>
            </Field>
            <NumberField
              label="ระดับพื้นโซน (เมตร)"
              value={level.base}
              min={-50}
              max={200}
              onChange={(v) =>
                change((d) => ({
                  ...d,
                  levels: { ...d.levels, [area]: { ...level, base: v } },
                }))
              }
            />
            <NumberField
              label="สูงขึ้นต่อแถว (เมตร)"
              value={level.rowRise}
              min={0}
              max={5}
              step={0.01}
              onChange={(v) =>
                change((d) => ({
                  ...d,
                  levels: { ...d.levels, [area]: { ...level, rowRise: v } },
                }))
              }
            />
            <p className="text-xs text-slate-300">
              0 = ยืนยันว่าราบ · เว้นว่าง = ยังไม่ทราบ ทิศทางแถวอ้างอิงกริด
              ต้องเทียบกับเก้าอี้หน้างาน
            </p>
          </section>
          <section className="space-y-3 border-t border-slate-700 pt-4">
            <h3 className="font-semibold">ตำแหน่งอุปกรณ์</h3>
            <Button
              onClick={() => {
                const id = "H8-" + crypto.randomUUID().slice(0, 6);
                change((d) => ({
                  ...d,
                  hubs: [
                    ...d.hubs,
                    { id, position: { x: 600, y: 80, z: null } },
                  ],
                }));
                setHubId(id);
              }}
            >
              <Plus size={14} />
              วาง H8 เพิ่ม
            </Button>
            <Field label="เลือก H8">
              <select
                aria-label="เลือก H8"
                value={hubId}
                onChange={(e) => {
                  setHubId(e.target.value);
                  setRouteId("");
                  setEditingPath(false);
                }}
              >
                <option value="">เลือก H8</option>
                {draft.hubs.map((h) => (
                  <option key={h.id}>{h.id}</option>
                ))}
              </select>
            </Field>
            {selectedHub && (
              <>
                <H8Connections
                  key={hubId}
                  data={draft}
                  hubId={hubId}
                  controllers={controllers}
                  disabled={!sourceLoaded || !shared}
                  onChange={(next) => {
                    change(() => next);
                    setRouteId("");
                    setEditingPath(false);
                  }}
                />
                <Field label="Hub ปลายทาง LAN">
                  <select
                    aria-label="Hub ปลายทาง LAN"
                    value={selectedHub.networkHub || ""}
                    onChange={(e) =>
                      change((d) => ({
                        ...d,
                        hubs: d.hubs.map((h) =>
                          h.id === hubId
                            ? {
                                ...h,
                                networkHub: e.target.value || undefined,
                                lanSurveyed: false,
                              }
                            : h,
                        ),
                      }))
                    }
                  >
                    <option value="">ยังไม่เลือก</option>
                    {draft.networkHubs?.map((n) => (
                      <option key={n.id}>{n.id}</option>
                    ))}
                  </select>
                </Field>
                <p className="text-xs text-sky-200">
                  LAN {selectedHub.id} → {selectedHub.networkHub || "?"}:{" "}
                  {(() => {
                    const n = draft.networkHubs?.find(
                      (n) => n.id === selectedHub.networkHub,
                    );
                    const length = n
                      ? cableLength(
                          [
                            selectedHub.position,
                            ...(selectedHub.lanVia || []),
                            n.position,
                          ],
                          draft.metersPerUnit,
                          draft.slackPercent,
                        )
                      : null;
                    return length === null
                      ? "ยังไม่ทราบระยะ (ต้องมีสเกลและระดับครบ)"
                      : `${length.toFixed(2)} ม. · ${draft.maxLan == null ? "ยังไม่ทราบระยะสูงสุด" : length > draft.maxLan ? "เกินระยะสูงสุด" : "อยู่ในระยะที่ตั้ง"}`;
                  })()}{" "}
                  · แนวร่างยังไม่สำรวจ
                </p>
                <NumberField
                  label="H8 ตำแหน่ง X"
                  value={selectedHub.position.x}
                  min={0}
                  max={1200}
                  onChange={(v) => v !== null && hubPosition({ x: v })}
                />
                <NumberField
                  label="H8 ตำแหน่ง Y"
                  value={selectedHub.position.y}
                  min={0}
                  max={770}
                  onChange={(v) => v !== null && hubPosition({ y: v })}
                />
                <NumberField
                  label="H8 ระดับความสูง (เมตร)"
                  value={selectedHub.position.z}
                  min={-50}
                  max={200}
                  onChange={(v) => hubPosition({ z: v })}
                />
                <Button
                  onClick={() => {
                    if (!confirm("ลบ H8 นี้และแนวสายที่เชื่อมในร่าง?")) return;
                    change((d) => ({
                      ...d,
                      hubs: d.hubs.filter((h) => h.id !== hubId),
                      routes: d.routes.filter((r) => r.hub !== hubId),
                    }));
                    setHubId("");
                    setRouteId("");
                    setEditingPath(false);
                  }}
                >
                  <Trash2 size={14} />
                  ลบ H8 ในร่าง
                </Button>
              </>
            )}
            <Field label="เลือก Controller Wiring">
              <select
                aria-label="เลือก Controller Wiring"
                value={controllerId}
                onChange={(e) => setControllerId(e.target.value)}
              >
                {controllers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id} · {c.areas.join("/")}
                  </option>
                ))}
              </select>
            </Field>
            <p className="text-xs">
              อ้างอิงตำแหน่ง{" "}
              {shared ? `แผนทีม V${shared.version}` : "ต้นแบบ (ยังไม่โหลดแผนทีม)"}: X{" "}
              {controller.position.x.toFixed(1)} / Y{" "}
              {controller.position.y.toFixed(1)}
            </p>
            <NumberField
              label="Controller ระดับความสูง (เมตร)"
              value={draft.controllerHeights[controllerId] ?? null}
              min={-50}
              max={200}
              onChange={(v) =>
                change((d) => ({
                  ...d,
                  controllerHeights: {
                    ...d.controllerHeights,
                    [controllerId]: v,
                  },
                }))
              }
            />
          </section>
          <section className="space-y-3 border-t border-slate-700 pt-4">
            <h3 className="font-semibold">แนวสายหลัก H8 → Controller</h3>
            <p className="text-xs text-slate-300">
              เส้นนี้เป็นแนววางแผน ต้องยืนยันชนิดสาย/topology กับสเปก H8 ก่อนใช้จริง
            </p>
            <Button
              disabled={!selectedHub || !shared || !sourceLoaded}
              onClick={() => {
                const id = "WIRE-" + crypto.randomUUID().slice(0, 6);
                change((d) => ({
                  ...d,
                  routes: [
                    ...d.routes,
                    {
                      id,
                      hub: hubId,
                      controller: controllerId,
                      port: 1,
                      via: [],
                      surveyed: false,
                    },
                  ],
                }));
                setRouteId(id);
              }}
            >
              <Plus size={14} />
              เพิ่มแนวสายที่เลือก
            </Button>
            <Field label="เลือกแนวสาย">
              <select
                aria-label="เลือกแนวสาย"
                value={routeId}
                onChange={(e) => {
                  setRouteId(e.target.value);
                  setEditingPath(false);
                }}
              >
                <option value="">เลือกแนวสาย</option>
                {draft.routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.hub} → {r.controller}
                  </option>
                ))}
              </select>
            </Field>
            {selectedRoute && (
              <>
                <NumberField
                  label="ช่องที่ (1–8) ของ H8"
                  value={selectedRoute.port}
                  min={1}
                  max={1024}
                  step={1}
                  onChange={(v) =>
                    v !== null && routePatch({ port: v, surveyed: false })
                  }
                />
                <Button
                  disabled={view !== "top"}
                  aria-pressed={editingPath}
                  onClick={() => setEditingPath((v) => !v)}
                >
                  {editingPath ? "หยุดเพิ่มจุดเลี้ยว" : "คลิกวางจุดเลี้ยวบนผัง"}
                </Button>
                {selectedRoute.via.map((p, i) => (
                  <div key={i} className="space-y-2">
                    <NumberField
                      label={`จุดเลี้ยว ${i + 1} ความสูง (เมตร)`}
                      value={p.z}
                      min={-50}
                      max={200}
                      onChange={(v) =>
                        routePatch({
                          via: selectedRoute.via.map((p, j) =>
                            i === j ? { ...p, z: v } : p,
                          ),
                          surveyed: false,
                        })
                      }
                    />
                    <p className="text-xs text-slate-300">
                      X {p.x.toFixed(1)} / Y {p.y.toFixed(1)}
                    </p>
                  </div>
                ))}
                <Button
                  disabled={!selectedRoute.via.length}
                  onClick={() =>
                    routePatch({
                      via: selectedRoute.via.slice(0, -1),
                      surveyed: false,
                    })
                  }
                >
                  <Undo2 size={14} />
                  ลบจุดเลี้ยวล่าสุด
                </Button>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={selectedRoute.surveyed}
                    onChange={(e) => routePatch({ surveyed: e.target.checked })}
                  />
                  ตรวจทางผ่าน/ต่างระดับหน้างานแล้ว
                </label>
                <p className="text-xs text-amber-200">
                  {issue(selectedRoute) ||
                    "ข้อมูลตามค่าที่ระบุครบ ไม่ใช่ผลตรวจมาตรฐานอุปกรณ์"}
                </p>
                <Button
                  onClick={() => {
                    change((d) => ({
                      ...d,
                      routes: d.routes.filter((r) => r.id !== routeId),
                    }));
                    setRouteId("");
                    setEditingPath(false);
                  }}
                >
                  <Trash2 size={14} />
                  ลบแนวสาย
                </Button>
              </>
            )}
          </section>
        </aside>
      </div>
      <div className="max-h-40 shrink-0 overflow-auto border-t border-slate-700">
        <table aria-label="สรุปแนวสาย Wiring">
          <thead>
            <tr>
              <th>แนวสาย</th>
              <th>ความยาวประมาณพร้อมเผื่อ</th>
              <th>สถานะข้อมูล</th>
            </tr>
          </thead>
          <tbody>
            {draft.routes.map((r) => {
              const length = cableLength(
                points(r),
                draft.metersPerUnit,
                draft.slackPercent,
              );
              return (
                <tr key={rowKey(r.id)}>
                  <td>
                    <button
                      className="text-sky-200 underline"
                      onClick={() => {
                        setRouteId(r.id);
                        setHubId(r.hub);
                        setControllerId(r.controller);
                      }}
                    >
                      {r.hub} {h8U(draft.hubs, r.hub, r.port)} → {r.controller}
                      <span className="ml-2 text-xs text-slate-400">
                        {controllers
                          .find((c) => c.id === r.controller)
                          ?.areas.join(" / ")}
                      </span>
                    </button>
                  </td>
                  <td>
                    {length === null
                      ? "— ยังขาดข้อมูล"
                      : `${length.toFixed(2)} เมตร`}
                  </td>
                  <td>{issue(r) || "ข้อมูลตามค่าที่ระบุครบ"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!draft.routes.length && (
          <p className="px-4 py-3 text-sm text-slate-300">
            ยังไม่มีแนวสาย · วาง H8 แล้วเลือก Controller เพื่อเริ่มสำรวจ
          </p>
        )}
      </div>
    </section>
  );
}
