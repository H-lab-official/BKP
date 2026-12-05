import { VenuePrint } from "./venue-print";
import { connectH8Port } from "./h8-connection-model";
import { type LineMode } from "./venue-routing";
import { H8Connections, H8Summary } from "./h8-connections";
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { Zone } from "./types";
import { useControllerDraft } from "./controller-draft";
import { ControllerHistory } from "./controller-history";
import {
  controllerPlan,
  ControllerMarkers,
  ControllerDetails,
} from "./controller-overlay";

import { placements, tiers, VenueStage } from "./venue-layout";
import {
  useVenueWiring,
  VenueWiringMarkers,
  wiringScope,
  initialWiringLayers,
} from "./venue-wiring";
import { arrangeH8 } from "./wiring-topology";
import { h8U } from "./venue-print-model";
import { arenaWiring } from "./wiring-arena";
import { exportVenue } from "./venue-export";
import {
  defaultVenueCamera,
  zoomVenueCamera,
  type VenueCamera,
} from "./venue-camera";

export { defaultVenueCamera, type VenueCamera } from "./venue-camera";

export function VenuePlan({
  zones,
  search,
  onOpen,
  camera,
  onCameraChange: setCamera,
  canRestore,
}: {
  zones: Zone[];
  search: string;
  onOpen: (id: number) => void;
  camera: VenueCamera;
  onCameraChange: Dispatch<SetStateAction<VenueCamera>>;
  canRestore: boolean;
}) {
  const wiring = useVenueWiring(zones);
  const [lineMode, setLineMode] = useState<LineMode>("direct");
  const [layers, setLayers] = useState(initialWiringLayers);
  const [wiringScopeId, setWiringScopeId] = useState("");
  const [wiringArea, setWiringArea] = useState("");
  const [wiringId, setWiringId] = useState("");
  const [connectionDrag, setConnectionDrag] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const [hoverPort, setHoverPort] = useState<number | null>(null);
  const [connectionMessage, setConnectionMessage] = useState("");
  const [hovered, setHovered] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [controllerMode, setControllerMode] = useState(true);
  const [showRisks, setShowRisks] = useState(true);
  const [controllerId, setControllerId] = useState("");
  const [riskIndex, setRiskIndex] = useState<number | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const sectionRef = useRef<HTMLElement>(null);
  const savedCamera = useRef(camera);
  function closePresentation() {
    setFullScreen(false);
    setCamera(savedCamera.current);
    if (document.fullscreenElement === sectionRef.current)
      void document.exitFullscreen();
  }
  useEffect(() => {
    if (!fullScreen) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePresentation();
    };
    const changed = () => {
      if (!document.fullscreenElement) closePresentation();
    };
    document.addEventListener("keydown", key);
    document.addEventListener("fullscreenchange", changed);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("fullscreenchange", changed);
    };
  }, [fullScreen]);
  async function output(format: "png" | "pdf") {
    if (!svgRef.current || exporting) return;
    setExporting(true);
    setExportError("");
    try {
      await exportVenue(
        svgRef.current,
        format,
        `between-my-lips-venue${controllerMode ? "-controllers" : ""}`,
      );
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  const {
    controllers,
    risks,
    draft,
    saveError,
    updateController,
    setNearRadius,
    reset,
    optimizing,
    optimizationError,
    autoAssign,
    undoAutoAssign,
    canUndoAuto,
    shared,
    sharedLoaded,
    baseVersion,
    saving,
    sharedError,
    remoteVersion,
    dirty,
    saveShared,
    restoreRevision,
    loadLatest,
  } = useControllerDraft();
  useEffect(() => {
    setRiskIndex(null);
  }, [controllers, draft.nearRadius]);
  const filteredWiring = wiringScope(
    wiring.data,
    controllers,
    wiringScopeId,
    wiringArea,
  );
  const visibleIds = new Set(filteredWiring.controllers.map((c) => c.id));
  const visibleRisks = risks.filter(
    (r) => visibleIds.has(r.a) && visibleIds.has(r.b),
  );
  const visiblePairIndex =
    riskIndex === null ? null : visibleRisks.indexOf(risks[riskIndex]);
  const wiringDevice =
    wiring.data.hubs.find((h) => h.id === wiringId) ||
    wiring.data.networkHubs?.find((h) => h.id === wiringId);
  const selectedController = controllers.find((c) => c.id === controllerId);
  const staleControllerPlan =
    Object.entries(controllerPlan.sourceVersions).some(
      ([area]) =>
        zones
          .find((z) => z.area === area)
          ?.zone_data.items.filter((i) => !i.ignore && i.status !== "removed")
          .length !==
        controllerPlan.controllers.reduce(
          (sum, c) =>
            sum +
            Number(
              (c.zoneLoads as Record<string, number | undefined>)[area] || 0,
            ),
          0,
        ),
    ) || zones.length !== Object.keys(controllerPlan.sourceVersions).length;
  function chooseController(id: string) {
    if (fullScreen) return;
    setControllerId(id);
    setRiskIndex(null);
  }
  const svgRef = useRef<SVGSVGElement>(null);
  const gesture = useRef<{
    id: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
    scale: number;
    controllerId?: string;
    connectionControllerId?: string;
    wiringId?: string;
    zoom: number;
  } | null>(null);
  const suppressClick = useRef(false);
  function connectionDrop(x: number, y: number) {
    const hit = document.elementFromPoint(x, y),
      slot = hit?.closest("[data-h8-port]");
    if (slot?.getAttribute("data-h8-id") === wiringId)
      return Number(slot.getAttribute("data-h8-port"));
    const id = hit
      ?.closest("[data-controller-id]")
      ?.getAttribute("data-controller-id");
    return (
      wiring.data.routes.find((r) => r.hub === wiringId && r.controller === id)
        ?.port ?? null
    );
  }

  function zoomBy(factor: number, point = { x: 0, y: 0 }) {
    setCamera((old) => zoomVenueCamera(old, factor, point));
  }
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const rect = svg!.getBoundingClientRect();
      const scale = Math.min(rect.width / 1200, rect.height / 770);
      zoomBy(Math.exp(-Math.max(-100, Math.min(100, event.deltaY)) * 0.002), {
        x: (event.clientX - rect.left - rect.width / 2) / scale,
        y: (event.clientY - rect.top - rect.height / 2) / scale,
      });
    }
    svg.addEventListener("wheel", wheel, { passive: false });
    return () => svg.removeEventListener("wheel", wheel);
  }, []);
  const byArea = new Map(zones.map((z) => [z.area.toUpperCase(), z]));
  const mapped = new Set(placements.map((p) => p.area));
  const extra = zones.filter((z) => !mapped.has(z.area.toUpperCase()));
  const selected = hovered ? byArea.get(hovered) : undefined;
  const count = (z: Zone) =>
    z.zone_data.items.filter((i) => !i.ignore && i.status !== "removed").length;
  return (
    <section
      ref={sectionRef}
      data-presentation={fullScreen}
      className={`venue-plan relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-700/50 bg-[#111b29] ${fullScreen ? "!fixed inset-0 z-[100] !h-dvh !w-screen !rounded-none" : ""}`}
      aria-label="ผังรวมเวทีและทุกโซน"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-700/40 px-3 py-2">
        <div className="flex gap-2">
          <button
            className="btn btn-default"
            onClick={() => {
              savedCamera.current = camera;
              setCamera(defaultVenueCamera);
              setFullScreen(true);
              void sectionRef.current?.requestFullscreen?.().catch(() => {});
            }}
          >
            เต็มจอผัง
          </button>
          <button
            className="btn btn-default"
            onClick={() => setPrintOpen(true)}
          >
            พิมพ์ / Export
          </button>
        </div>
        {exportError && (
          <p role="alert" className="text-xs text-rose-300">
            {exportError}
          </p>
        )}
        <div className="flex items-center gap-2" aria-label="ควบคุมมุมมองผัง">
          <button
            className="btn btn-default"
            aria-label="ซูมออกผังรวม"
            disabled={camera.zoom <= 0.5}
            onClick={() => zoomBy(1 / 1.25)}
          >
            −
          </button>
          <output
            aria-label="ระดับซูมผังรวม"
            className="min-w-12 text-center text-xs text-slate-300"
          >
            {Math.round(camera.zoom * 100)}%
          </output>
          <button
            className="btn btn-default"
            aria-label="ซูมเข้าผังรวม"
            disabled={camera.zoom >= 5}
            onClick={() => zoomBy(1.25)}
          >
            +
          </button>
          <button
            className="btn btn-default"
            onClick={() => setCamera({ zoom: 1, x: 0, y: 0 })}
          >
            พอดีหน้าจอ
          </button>
          <span className="hidden text-[11px] text-slate-400 lg:inline">
            ลากเพื่อเลื่อน · หมุนล้อเพื่อซูม
          </span>
        </div>
        <details name="venue-tools" className="text-xs">
          <summary className="btn btn-default cursor-pointer list-none">
            Channel / แผนทีม · {risks.length} คู่เสี่ยง{dirty ? " · ยังไม่บันทึก" : ""}
          </summary>
          <div className="absolute right-2 top-14 z-30 max-h-[calc(100%-72px)] w-[min(650px,calc(100%-16px))] overflow-y-auto rounded-lg border border-slate-600 bg-[#151f2f] p-2 shadow-xl">
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-700/40 px-4 py-2 text-[11px]">
              <button
                className={`btn ${controllerMode ? "btn-primary" : "btn-default"}`}
                aria-pressed={controllerMode}
                onClick={() => setControllerMode(!controllerMode)}
              >
                แผน 70 Controller
              </button>
              {controllerMode && (
                <>
                  <button
                    className="btn btn-primary"
                    disabled={optimizing || saving}
                    onClick={autoAssign}
                  >
                    {optimizing ? "กำลังจัด Channel…" : "จัด Channel อัตโนมัติ"}
                  </button>
                  {canUndoAuto && (
                    <button
                      className="btn btn-default"
                      disabled={optimizing || saving}
                      onClick={undoAutoAssign}
                    >
                      ย้อนการจัดอัตโนมัติ
                    </button>
                  )}
                  <span className="text-slate-400">
                    ใช้เลขซ้ำได้เมื่ออยู่นอกระยะใกล้
                  </span>
                  <span className="text-amber-200">
                    ร่าง · CH 1–72 · เว้นขั้นต่ำ 10 ·{" "}
                    <output
                      aria-label="จำนวนคู่เสี่ยง Controller"
                      aria-live="polite"
                    >
                      {risks.length}
                    </output>{" "}
                    คู่เสี่ยง
                  </span>
                  <select
                    aria-label="เลือก Controller"
                    value={controllerId}
                    onChange={(e) => chooseController(e.target.value)}
                    className="!max-w-56 !py-1 !text-[11px]"
                  >
                    <option value="">เลือกเครื่องบนผัง / รายการ</option>
                    {controllers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id} · CH {c.channel} · {c.areas.join("+")}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="เลือกคู่เสี่ยง Controller"
                    value={riskIndex ?? ""}
                    onChange={(e) => {
                      if (e.target.value === "") {
                        setRiskIndex(null);
                        return;
                      }
                      const i = Number(e.target.value);
                      setRiskIndex(i);
                      setControllerId(risks[i].a);
                      setShowRisks(true);
                    }}
                    className="!max-w-64 !py-1 !text-[11px]"
                  >
                    <option value="">ดูคู่เสี่ยง ({risks.length} คู่)</option>
                    {risks.map((r, i) => (
                      <option key={`${r.a}-${r.b}`} value={i}>
                        {r.a} ↔ {r.b} · ห่าง {r.gap}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1.5 text-rose-300">
                    <input
                      type="checkbox"
                      checked={showRisks}
                      onChange={(e) => setShowRisks(e.target.checked)}
                    />
                    แสดงคู่เสี่ยง
                  </label>
                  <label className="flex items-center gap-1.5 text-slate-300">
                    ระยะใกล้บนผัง
                    <input
                      aria-label="ระยะใกล้บนผัง"
                      disabled={optimizing || saving}
                      type="number"
                      min={20}
                      max={600}
                      step={10}
                      value={draft.nearRadius}
                      onChange={(e) => setNearRadius(Number(e.target.value))}
                      className="!w-20 !py-1 !text-[11px]"
                    />
                    <span className="text-slate-500">หน่วยผัง ไม่ใช่เมตร</span>
                  </label>
                  <button
                    className="btn btn-default !py-1"
                    disabled={optimizing || saving}
                    onClick={() => {
                      if (
                        confirm("คืนตำแหน่งและ Channel ของแผนทดลองนี้เป็นแผนเริ่มต้น?")
                      )
                        reset();
                    }}
                  >
                    คืนแผนเริ่มต้น
                  </button>
                  <span
                    className={saveError ? "text-rose-300" : "text-slate-500"}
                  >
                    {saveError
                      ? "บันทึกร่างบนเครื่องไม่ได้ อย่าเพิ่งปิดหน้านี้"
                      : dirty
                        ? "มีร่างยังไม่บันทึกให้ทีม · ร่างเก็บบนเครื่องนี้"
                        : "แผนตรงกับข้อมูลทีม · ไม่แก้ Pixel"}
                  </span>
                  {staleControllerPlan && (
                    <span role="status" className="text-amber-300">
                      ผังที่นั่งเปลี่ยนหลังคำนวณ กรุณาคำนวณแผนใหม่ก่อนใช้
                    </span>
                  )}
                  {optimizationError && (
                    <p role="alert" className="w-full text-rose-300">
                      {optimizationError}
                    </p>
                  )}
                  {draft.autoResult && (
                    <div
                      role="status"
                      aria-label="ผลจัด Channel อัตโนมัติ"
                      className="w-full rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-amber-100"
                    >
                      คู่เสี่ยงก่อน {draft.autoResult.before} → หลัง{" "}
                      {draft.autoResult.after} คู่ · ใช้{" "}
                      {draft.autoResult.uniqueChannels} เลข Channel · ระยะใกล้{" "}
                      {draft.autoResult.radius} หน่วยผัง
                      <span className="ml-2 text-slate-400">
                        {draft.autoResult.optimal
                          ? "ไม่มีคู่เสี่ยงตามเกณฑ์ที่ตั้ง"
                          : "ผลดีที่สุดที่ค้นพบ ยังมีคู่เสี่ยงให้ตรวจ · ไม่รับประกันค่าต่ำสุดทางคณิตศาสตร์"}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>
            {controllerMode && (
              <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-700/40 px-4 py-2 text-[11px]">
                <button
                  className="btn btn-primary"
                  disabled={!sharedLoaded || saving || optimizing || !dirty}
                  onClick={saveShared}
                >
                  {saving ? "กำลังบันทึก…" : "บันทึกแผนให้ทีม"}
                </button>
                <button
                  className="btn btn-default"
                  disabled={saving || optimizing}
                  onClick={loadLatest}
                >
                  โหลดแผนทีมล่าสุด
                </button>
                <button
                  className="btn btn-default"
                  disabled={saving}
                  onClick={() => setHistoryOpen(true)}
                >
                  ประวัติ / ย้อนแผน
                </button>
                <span className="text-slate-400">
                  {!sharedLoaded
                    ? "กำลังโหลดแผนทีม…"
                    : baseVersion
                      ? `ฐานร่าง V${baseVersion} · ล่าสุดโดย ${shared?.updated_by || ""}`
                      : "ยังไม่มีแผนทีม · บันทึกครั้งแรกเพื่อให้ทีมใช้ร่วมกัน"}
                </span>
                {remoteVersion && (
                  <span role="status" className="text-amber-300">
                    ทีมมี V{remoteVersion} ใหม่ ร่างของคุณยังอยู่ กรุณาโหลดล่าสุดก่อนบันทึก
                  </span>
                )}
                {sharedError && (
                  <p role="alert" className="w-full text-rose-300">
                    {sharedError}
                  </p>
                )}
              </div>
            )}
          </div>
        </details>
        <details name="venue-tools" className="text-xs">
          <summary className="btn btn-default cursor-pointer list-none">
            สรุป H8 → Controller
          </summary>
          <div
            className="absolute right-2 top-14 z-30 max-h-[calc(100%-72px)] w-[min(900px,calc(100%-16px))] overflow-y-auto rounded-lg border border-slate-600 bg-[#151f2f] p-4 shadow-xl"
            aria-label="สรุป H8 และ Controller ที่เชื่อมต่อ"
          >
            <H8Summary data={wiring.data} controllers={controllers} />
          </div>
        </details>
        <details name="venue-tools" className="text-xs">
          <summary className="btn btn-default cursor-pointer list-none text-sky-200">
            Filter · Controller {filteredWiring.controllers.length}/
            {controllers.length} · H8 {filteredWiring.hubs.length}/
            {wiring.data.hubs.length} · Hub {filteredWiring.networks.length}
            {wiring.dirty ? " · ยังไม่บันทึก" : ""}
          </summary>
          <div
            className="absolute right-2 top-14 z-30 flex max-h-[calc(100%-72px)] w-[min(680px,calc(100%-16px))] flex-wrap items-center gap-x-4 gap-y-3 overflow-y-auto rounded-lg border border-slate-600 bg-[#151f2f] p-4 shadow-xl"
            aria-label="Filter ชั้นข้อมูลผังรวม"
          >
            {(
              Object.entries({
                zones: "โซนที่นั่ง",
                h8: "H8",
                hubs: "Hub LAN",
                controllerCables: "สาย H8 → Controller",
                lan: "สาย LAN",
              }) as [keyof typeof layers, string][]
            ).map(([key, label]) => (
              <label key={key} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={layers[key]}
                  onChange={(e) =>
                    setLayers((v) => ({ ...v, [key]: e.target.checked }))
                  }
                />
                {label}
              </label>
            ))}
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={controllerMode}
                onChange={(e) => setControllerMode(e.target.checked)}
              />
              Controller / Channel
            </label>
            <label className="flex items-center gap-1.5 text-rose-300">
              <input
                type="checkbox"
                aria-label="Filter คู่เสี่ยง RF"
                checked={showRisks}
                onChange={(e) => setShowRisks(e.target.checked)}
              />
              คู่เสี่ยง RF (ชมพู)
            </label>
            <label className="flex items-center gap-2">
              รูปแบบเส้น
              <select
                aria-label="รูปแบบเส้นบนผัง"
                value={lineMode}
                onChange={(e) => setLineMode(e.target.value as LineMode)}
                className="!w-auto !py-1.5 !text-xs"
              >
                <option value="direct">เส้นตรง (ทับโซนได้)</option>
                <option value="aisles">อ้อมช่องว่าง (หลบโซน)</option>
              </select>
            </label>
            <p className="w-full text-xs text-slate-300">
              อ้อมช่องว่างเป็นแนวแสดงผลบนผัง เว้นช่วงเข้า–ออกอุปกรณ์ในโซน
              ไม่ใช้แทนระยะสายจริงหรือจุดเลี้ยวที่สำรวจ
            </p>
            <select
              aria-label="Filter ฝั่งหรือ H8"
              value={wiringScopeId}
              onChange={(e) => {
                setWiringScopeId(e.target.value);
                setControllerId("");
                setRiskIndex(null);
                setWiringId("");
              }}
              className="!w-auto !max-w-48 !py-1 !text-xs"
            >
              <option value="">สองฝั่ง Runway / ทุก H8</option>
              <option value="top">ฝั่งบน Runway (A4–A6)</option>
              <option value="bottom">ฝั่งล่าง Runway (A1–A3)</option>
              {wiring.data.hubs.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.id}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter โซนผังรวม"
              value={wiringArea}
              onChange={(e) => {
                setWiringArea(e.target.value);
                setControllerId("");
                setRiskIndex(null);
                setWiringId("");
              }}
              className="!w-auto !py-1 !text-xs"
            >
              <option value="">ทุกโซน</option>
              {zones.map((z) => (
                <option key={z.id} value={z.area}>
                  {z.area}
                </option>
              ))}
            </select>
            <button
              className="btn btn-default"
              onClick={() => {
                setLayers({
                  zones: true,
                  h8: true,
                  hubs: true,
                  controllerCables: true,
                  lan: true,
                });
                setControllerMode(true);
                setWiringScopeId("");
                setWiringArea("");
              }}
            >
              แสดงรวมทั้งหมด
            </button>
            <button
              className="btn btn-default"
              onClick={() => {
                setLayers(initialWiringLayers);
                setControllerMode(true);
                setWiringScopeId("");
                setWiringArea("");
                setWiringId("");
              }}
            >
              รีเซ็ต Filter
            </button>
            {wiring.data.hubs.length > 0 &&
              wiring.data.sideBasis !== "runway" && (
                <button
                  className="btn btn-default"
                  onClick={() => {
                    if (
                      confirm(
                        "จัดกลุ่ม H8 และ Hub ใหม่ โดยแบ่งฝั่งบน–ล่างจาก Runway Stage แทนร่างเดิม?",
                      )
                    ) {
                      wiring.change((d) => arrangeH8(d, controllers));
                      setWiringScopeId("");
                      setWiringId("");
                    }
                  }}
                >
                  จัดฝั่งตาม Runway ใหม่
                </button>
              )}
            {!wiring.data.hubs.length && (
              <button
                className="btn btn-default"
                disabled={!sharedLoaded}
                onClick={() => {
                  wiring.change((d) =>
                    arrangeH8(arenaWiring(d, zones, controllers), controllers),
                  );
                }}
              >
                สร้างร่าง H8 สองฝั่ง Runway
              </button>
            )}
            <button
              className="btn btn-default"
              disabled={!wiring.dirty}
              onClick={wiring.save}
            >
              บันทึก Wiring บนเครื่อง
            </button>
            <span
              className={wiring.dirty ? "text-amber-200" : "text-slate-400"}
            >
              {wiring.dirty
                ? "Wiring มีการแก้ไข ยังไม่บันทึก"
                : "Wiring: ร่างบนเครื่องนี้"}{" "}
              · ความสูง Arena จำลอง · ผังไม่ใช่มาตราส่วนจริง
            </span>
            {wiring.error && (
              <p role="alert" className="text-rose-300">
                {wiring.error}
              </p>
            )}
          </div>
        </details>
      </div>
      {printOpen && (
        <VenuePrint
          zones={zones}
          controllers={controllers}
          wiring={wiring.data}
          lineMode={lineMode}
          onClose={() => setPrintOpen(false)}
          onExport={(format) => void output(format)}
        />
      )}
      {historyOpen && (
        <ControllerHistory
          onClose={() => setHistoryOpen(false)}
          onRestore={restoreRevision}
          canRestore={canRestore}
          dirty={dirty}
          busy={saving || optimizing}
          currentVersion={baseVersion}
        />
      )}
      <div
        data-venue-canvas
        className="relative min-h-0 flex-1 overflow-hidden p-2"
      >
        <svg
          ref={svgRef}
          viewBox="0 0 1200 770"
          className={`mx-auto block h-full w-full select-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
          style={{ touchAction: "none" }}
          aria-label="ผัง BETWEEN MY LIPS พร้อม Runway Stage และโซน A1 ถึง H4"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            sectionRef.current
              ?.querySelectorAll("details[open]")
              .forEach((d) => d.removeAttribute("open"));
            const rect = event.currentTarget.getBoundingClientRect();
            const id = (event.target as Element)
              .closest("[data-controller-id]")
              ?.getAttribute("data-controller-id");
            const wiringTargetId = (event.target as Element)
              .closest("[data-venue-wiring-id]")
              ?.getAttribute("data-venue-wiring-id");
            const targetWiring = !fullScreen
              ? wiring.data.hubs.find((h) => h.id === wiringTargetId) ||
                wiring.data.networkHubs?.find((h) => h.id === wiringTargetId)
              : undefined;
            const targetController =
              id && !fullScreen
                ? controllers.find((c) => c.id === id)
                : undefined;
            if ((optimizing || saving) && targetController) return;
            if (
              targetController &&
              wiring.data.hubs.some((h) => h.id === wiringId)
            ) {
              if (!sharedLoaded) return;
              event.currentTarget.setPointerCapture(event.pointerId);
            }
            suppressClick.current = false;
            gesture.current = {
              id: event.pointerId,
              startX: event.clientX,
              startY: event.clientY,
              x:
                targetWiring?.position.x ??
                targetController?.position.x ??
                camera.x,
              y:
                targetWiring?.position.y ??
                targetController?.position.y ??
                camera.y,
              scale: Math.min(rect.width / 1200, rect.height / 770),
              controllerId: wiring.data.hubs.some((h) => h.id === wiringId)
                ? undefined
                : targetController?.id,
              connectionControllerId: wiring.data.hubs.some(
                (h) => h.id === wiringId,
              )
                ? targetController?.id
                : undefined,
              wiringId: targetWiring?.id,
              zoom: camera.zoom,
            };
          }}
          onPointerMove={(event) => {
            const start = gesture.current;
            if (!start || start.id !== event.pointerId) return;
            const dx = event.clientX - start.startX,
              dy = event.clientY - start.startY;
            if (!suppressClick.current && Math.hypot(dx, dy) < 5) return;
            suppressClick.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
            if (start.connectionControllerId) {
              setConnectionDrag({
                id: start.connectionControllerId,
                x: event.clientX,
                y: event.clientY,
              });
              setHoverPort(connectionDrop(event.clientX, event.clientY));
              return;
            }
            if (start.wiringId) {
              setWiringId(start.wiringId);
              wiring.move(start.wiringId, {
                x: Math.max(
                  0,
                  Math.min(1200, start.x + dx / start.scale / start.zoom),
                ),
                y: Math.max(
                  0,
                  Math.min(770, start.y + dy / start.scale / start.zoom),
                ),
              });
              return;
            }
            if (start.controllerId) {
              setControllerId(start.controllerId);
              updateController(start.controllerId, {
                position: {
                  x: Math.max(
                    43,
                    Math.min(1157, start.x + dx / start.scale / start.zoom),
                  ),
                  y: Math.max(
                    13,
                    Math.min(757, start.y + dy / start.scale / start.zoom),
                  ),
                },
              });
              return;
            }
            setCamera((old) => ({
              ...old,
              x: start.x + dx / start.scale,
              y: start.y + dy / start.scale,
            }));
          }}
          onPointerUp={(event) => {
            if (gesture.current?.id !== event.pointerId) return;
            const start = gesture.current;
            if (start.connectionControllerId && suppressClick.current) {
              const port = connectionDrop(event.clientX, event.clientY);
              if (port) {
                try {
                  const next = connectH8Port(
                    wiring.data,
                    wiringId,
                    port,
                    start.connectionControllerId,
                    new Set(controllers.map((c) => c.id)),
                  );
                  wiring.change(() => next);
                  setLayers((v) => ({ ...v, controllerCables: true }));
                  setConnectionMessage(
                    `เชื่อม ${start.connectionControllerId} กับ ${wiringId} ${h8U(wiring.data.hubs, wiringId, port)} แล้ว (สลับตัวเดิมถ้ามี)`,
                  );
                } catch (e) {
                  setConnectionMessage((e as Error).message);
                }
              } else
                setConnectionMessage(
                  "ไม่ได้เปลี่ยนสาย: วางทับช่อง U หรือตัวเดิมที่อยู่ใน H8 นี้",
                );
            }
            setConnectionDrag(null);
            setHoverPort(null);
            gesture.current = null;
            setDragging(false);
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => {
            gesture.current = null;
            suppressClick.current = false;
            setConnectionDrag(null);
            setHoverPort(null);
            setDragging(false);
          }}
          onClickCapture={(event) => {
            if (suppressClick.current) {
              event.preventDefault();
              event.stopPropagation();
              suppressClick.current = false;
            }
          }}
        >
          <g
            transform={`translate(${600 + camera.x} ${385 + camera.y}) scale(${camera.zoom}) translate(-600 -385)`}
            data-testid="venue-camera"
          >
            <VenueStage />
            {layers.zones &&
              placements.map((p) => {
                const zone = byArea.get(p.area);
                const color = tiers.find((t) => t.letter === p.area[0])!.color;
                const match =
                  !search ||
                  p.area.toLowerCase().includes(search.toLowerCase());
                return (
                  <g
                    key={p.area}
                    role="button"
                    tabIndex={zone ? 0 : -1}
                    aria-label={`แก้ไขโซน ${p.area} · ${zone ? count(zone).toLocaleString() : 0} ที่นั่ง`}
                    aria-disabled={!zone}
                    className={`venue-zone ${zone ? "" : "venue-zone-missing"}`}
                    opacity={
                      !match || (wiringArea && p.area !== wiringArea)
                        ? 0.22
                        : controllerMode &&
                            selectedController &&
                            !selectedController.areas.includes(p.area)
                          ? 0.35
                          : 1
                    }
                    onClick={() => zone && !fullScreen && onOpen(zone.id)}
                    onKeyDown={(event) => {
                      if (
                        zone &&
                        !fullScreen &&
                        (event.key === "Enter" || event.key === " ")
                      ) {
                        event.preventDefault();
                        onOpen(zone.id);
                      }
                    }}
                    onMouseEnter={() => setHovered(p.area)}
                    onMouseLeave={() => setHovered(null)}
                    onFocus={() => setHovered(p.area)}
                    onBlur={() => setHovered(null)}
                  >
                    <title>
                      {p.area} · {zone ? count(zone).toLocaleString() : 0} ที่นั่ง ·
                      กดเพื่อแก้ไข
                    </title>
                    <rect
                      x={p.x}
                      y={p.y}
                      width={p.w}
                      height={p.h}
                      rx="5"
                      fill={zone ? color : "#253447"}
                      fillOpacity={controllerMode ? 0.32 : 1}
                      stroke={
                        controllerMode &&
                        selectedController?.areas.includes(p.area)
                          ? "#fcd34d"
                          : color
                      }
                      strokeWidth={
                        controllerMode &&
                        selectedController?.areas.includes(p.area)
                          ? 3
                          : 1
                      }
                    />
                    <text
                      x={controllerMode ? p.x + 6 : p.x + p.w / 2}
                      y={
                        controllerMode
                          ? p.y + 12
                          : p.y + p.h / 2 + (p.h >= 70 && p.w > 60 ? -5 : 5)
                      }
                      textAnchor={controllerMode ? "start" : "middle"}
                      fill={controllerMode ? "#e2e8f0" : "#142235"}
                      fontSize={controllerMode ? 10 : p.h < 35 ? 13 : 18}
                      fontWeight="700"
                      pointerEvents="none"
                    >
                      {p.area}
                    </text>
                    {!controllerMode && p.h >= 70 && p.w > 60 && zone && (
                      <text
                        x={p.x + p.w / 2}
                        y={p.y + p.h / 2 + 17}
                        textAnchor="middle"
                        fill="#263c50"
                        fontSize="12"
                        pointerEvents="none"
                      >
                        {count(zone).toLocaleString()} ที่นั่ง
                      </text>
                    )}
                  </g>
                );
              })}

            {controllerMode && (
              <ControllerMarkers
                lineMode={lineMode}
                controllers={filteredWiring.controllers}
                risks={visibleRisks}
                selectedId={controllerId}
                pairIndex={
                  visiblePairIndex !== null && visiblePairIndex >= 0
                    ? visiblePairIndex
                    : null
                }
                showRisks={showRisks}
                search={search}
                onSelect={chooseController}
              />
            )}
            <VenueWiringMarkers
              data={wiring.data}
              lineMode={lineMode}
              filtered={filteredWiring}
              layers={layers}
              selected={wiringId}
              onSelect={(id) => {
                if (!fullScreen) {
                  setWiringId(id);
                  setControllerId("");
                }
              }}
            />
          </g>
        </svg>
        {!fullScreen && wiringDevice && (
          <div
            className="absolute bottom-3 right-3 z-10 flex max-h-[calc(100%-24px)] w-[min(440px,calc(100%-24px))] flex-wrap overflow-y-auto items-center gap-3 rounded border border-sky-900 bg-slate-950/95 px-3 py-2 text-xs"
            aria-label="รายละเอียดอุปกรณ์ Wiring"
          >
            <strong>{wiringId}</strong>
            {wiring.data.hubs.some((h) => h.id === wiringId) && (
              <button
                className="btn btn-default"
                onClick={() => {
                  setWiringScopeId("");
                  setWiringArea("");
                  setControllerMode(true);
                }}
              >
                แสดง Controller ทั้งหมด
              </button>
            )}
            <button
              className="btn btn-primary"
              disabled={!wiring.dirty}
              onClick={wiring.save}
            >
              บันทึก Wiring
            </button>
            <span>
              X {wiringDevice.position.x.toFixed(1)} / Y{" "}
              {wiringDevice.position.y.toFixed(1)} · ระดับ{" "}
              {wiringDevice.position.z ?? "?"} ม.
            </span>
            <span>
              {wiring.data.hubs.some((h) => h.id === wiringId)
                ? `ไป ${wiring.data.hubs.find((h) => h.id === wiringId)?.networkHub || "ยังไม่เลือก Hub"} · ${wiring.data.routes.filter((r) => r.hub === wiringId).length}/8 Controller`
                : "Hub รวม LAN"}
            </span>
            <button className="btn btn-default" onClick={() => setWiringId("")}>
              ปิดรายละเอียด Wiring
            </button>
            {wiring.data.hubs.some((h) => h.id === wiringId) && (
              <H8Connections
                key={wiringId}
                data={wiring.data}
                hubId={wiringId}
                dragEnabled
                hoverPort={hoverPort}
                controllers={controllers}
                disabled={!sharedLoaded}
                onChange={(next) => {
                  wiring.change(() => next);
                  setLayers((v) => ({ ...v, controllerCables: true }));
                }}
              />
            )}
            {connectionMessage && (
              <p role="status" className="text-amber-200">
                {connectionMessage}
              </p>
            )}
            <span className="text-slate-400">
              ลากอุปกรณ์บนผังเพื่อย้าย · แก้ U/จุดเลี้ยว/3D ในแท็บ Wiring / 3D
            </span>
          </div>
        )}
        {connectionDrag && (
          <div
            className="pointer-events-none fixed z-[200] rounded border border-amber-300 bg-slate-950 px-3 py-2 text-xs text-amber-100"
            style={{ left: connectionDrag.x + 12, top: connectionDrag.y + 12 }}
          >
            {connectionDrag.id} →{" "}
            {hoverPort ? `${wiringId} ${h8U(wiring.data.hubs, wiringId, hoverPort)}` : "วางทับช่องหรือตัวเดิมของ H8"}
          </div>
        )}
        {!fullScreen && !wiringDevice && controllerMode && controllerId && (
          <ControllerDetails
            optimizing={optimizing || saving}
            controllers={controllers}
            risks={risks}
            nearRadius={draft.nearRadius}
            onChannelChange={(id, channel) => updateController(id, { channel })}
            id={controllerId}
            pairIndex={riskIndex}
            zones={zones}
            onSelect={chooseController}
            onOpen={onOpen}
            onClose={() => {
              setControllerId("");
              setRiskIndex(null);
            }}
          />
        )}
      </div>
      {fullScreen && (
        <nav
          data-presentation-controls
          aria-label="เครื่องมือเต็มจอ เลื่อนเมาส์มุมขวาบนเพื่อแสดง กด Escape เพื่อออก"
          className="absolute right-2 top-2 z-10 flex gap-2 rounded-lg bg-slate-950/90 p-2 opacity-0 transition-opacity hover:opacity-100 focus-within:opacity-100"
        >
          <button
            className="btn btn-default"
            onClick={() => void output("png")}
            disabled={exporting}
          >
            PNG
          </button>
          <button
            className="btn btn-default"
            onClick={() => void output("pdf")}
            disabled={exporting}
          >
            PDF
          </button>
          <button className="btn btn-default" onClick={closePresentation}>
            ออกจากเต็มจอ
          </button>
        </nav>
      )}
      <div
        className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 border-t border-slate-700/40 px-3 py-1.5"
        aria-label="ราคาตามสีโซน"
      >
        {tiers.map((t) => (
          <span
            key={t.letter}
            className="flex items-center gap-2 text-[11px] text-slate-300"
          >
            <i className="size-3 rounded-sm" style={{ background: t.color }} />
            {t.letter} · {t.price.toLocaleString()} บาท
          </span>
        ))}
      </div>
      {extra.length > 0 && (
        <div className="border-t border-slate-700/40 p-4">
          <p className="mb-2 text-xs text-slate-400">โซนที่เพิ่มภายหลัง</p>
          <div className="flex flex-wrap gap-2">
            {extra.map((z) => (
              <button
                className="btn btn-default"
                key={z.id}
                onClick={() => onOpen(z.id)}
              >
                {z.area}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
