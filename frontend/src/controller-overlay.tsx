import { controllerTag } from "./venue-print-model";
import { lineCoordinates, type LineMode } from "./venue-routing";
import plan from "./data/controller-plan.json";
import { useEffect, useState } from "react";
import type { Controller, ControllerRisk } from "./controller-model";
import type { Zone } from "./types";

export const controllerPlan = plan;
export function controllerRiskPeers(id: string, risks: ControllerRisk[]) {
  return risks.filter((r) => r.a === id || r.b === id);
}

export function ControllerMarkers({
  selectedId,
  pairIndex,
  showRisks,
  search,
  onSelect,
  controllers,
  risks,
  lineMode = "direct",
}: {
  lineMode?: LineMode;
  selectedId: string;
  pairIndex: number | null;
  showRisks: boolean;
  search: string;
  onSelect: (id: string) => void;
  controllers: Controller[];
  risks: ControllerRisk[];
}) {
  const byId = new Map(controllers.map((c) => [c.id, c]));
  const pair = pairIndex === null ? null : risks[pairIndex];
  const selected = byId.get(selectedId);
  const related = new Set(
    controllerRiskPeers(selectedId, risks).flatMap((r) => [r.a, r.b]),
  );
  const riskIds = new Set(risks.flatMap((r) => [r.a, r.b]));
  const shownRisks = showRisks
    ? pair
      ? [pair]
      : selected
        ? controllerRiskPeers(selectedId, risks)
        : risks
    : [];
  return (
    <g aria-label="แผน Controller ร่าง 70 เครื่อง">
      <g pointerEvents="none" aria-label="เส้นคู่เสี่ยง">
        {shownRisks.map((r) => {
          const a = byId.get(r.a)!,
            b = byId.get(r.b)!;
          return (
            <polyline
              fill="none"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={lineCoordinates([a.position, b.position], lineMode)}
              key={`${r.a}-${r.b}`}
              data-testid="controller-risk-link"

              stroke={pair ? "#fbbf24" : "#fb7185"}
              strokeWidth={selected || pair ? 2.8 : 1.2}
              strokeDasharray="5 4"
              opacity={selected || pair ? 0.95 : 0.45}
            />
          );
        })}
      </g>
      {controllers.map((c) => {
        const active =
          c.id === selectedId || pair?.a === c.id || pair?.b === c.id;
        const risky = riskIds.has(c.id);
        const match =
          !search ||
          c.areas.some((a) => a.toLowerCase().includes(search.toLowerCase())) ||
          c.id.toLowerCase().includes(search.toLowerCase()) ||
          String(c.channel) === search;
        return (
          <g
            key={c.id}
            role="button"
            tabIndex={0}
            aria-label={`${c.id} Channel ${c.channel} ดูแล ${c.areas.join(" ")} ${c.devices} ตัว${risky ? " มีคู่เสี่ยง" : ""}`}
            aria-pressed={active}
            data-testid="controller-marker"
            data-controller-id={c.id}
            className="controller-marker cursor-grab"
            opacity={
              !match
                ? 0.15
                : selectedId && !active && !related.has(c.id)
                  ? 0.45
                  : 1
            }
            onClick={(e) => {
              e.stopPropagation();
              onSelect(c.id);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onSelect(c.id);
              }
            }}
          >
            <title>
              {c.id} · Channel {c.channel} · {c.devices}/170 ตัว ·{" "}
              {c.areas.join(" + ")}
              {risky ? " · มีคู่เสี่ยงที่ต้องตรวจตำแหน่ง" : ""}
            </title>
            <rect
              x={c.position.x - 43}
              y={c.position.y - 13}
              width="86"
              height="26"
              rx="5"
              fill={
                active ? "#713f12" : risky && showRisks ? "#4c182a" : "#102d3c"
              }
              stroke={
                active ? "#fde68a" : risky && showRisks ? "#fb7185" : "#67e8f9"
              }
              strokeWidth={active ? 2.5 : 1.3}
            />
            <text
              x={c.position.x}
              y={c.position.y - 1}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fill={active ? "#fef3c7" : "#f1f5f9"}
              pointerEvents="none"
            >
              {controllerTag(c)}
            </text>
            <text
              x={c.position.x}
              y={c.position.y + 9}
              textAnchor="middle"
              fontSize="7.5"
              fill="#cbd5e1"
              pointerEvents="none"
            >
              {c.devices} ตัว · {c.areas.join("/")}
            </text>
          </g>
        );
      })}
    </g>
  );
}

export function ControllerDetails({
  id,
  pairIndex,
  zones,
  onSelect,
  onClose,
  onOpen,
  controllers,
  risks,
  nearRadius,
  onChannelChange,
  optimizing,
}: {
  id: string;
  pairIndex: number | null;
  zones: Zone[];
  onSelect: (id: string) => void;
  onClose: () => void;
  onOpen: (id: number) => void;
  controllers: Controller[];
  risks: ControllerRisk[];
  nearRadius: number;
  onChannelChange: (id: string, channel: number) => void;
  optimizing: boolean;
}) {
  const byId = new Map(controllers.map((c) => [c.id, c]));
  const controller = byId.get(id);
  const [channelText, setChannelText] = useState("");
  useEffect(() => {
    setChannelText(controller ? String(controller.channel) : "");
  }, [id, controller?.channel]);
  if (!controller) return null;
  const pair = pairIndex === null ? null : risks[pairIndex];
  const peers = pair ? [pair] : controllerRiskPeers(id, risks);
  const validChannel =
    /^\d+$/.test(channelText) &&
    Number(channelText) >= 1 &&
    Number(channelText) <= 72;
  return (
    <aside
      aria-label="รายละเอียด Controller"
      className="absolute right-3 top-3 z-10 max-h-[calc(100%_-_24px)] w-64 overflow-auto rounded-xl border border-amber-300/40 bg-[#121b2b]/95 p-4 shadow-xl backdrop-blur"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-amber-200">
            {controller.id} · CH {controller.channel}
          </h3>
          <p className="mt-1 text-xs text-slate-300">
            {controller.devices} / 170 ตัว · เหลือ {controller.spare}
          </p>
        </div>
        <button
          aria-label="ปิดรายละเอียด Controller"
          onClick={onClose}
          className="text-slate-400"
        >
          ✕
        </button>
      </div>
      <label className="mt-3 block text-xs text-slate-300">
        Channel (1–72)
        <input
          aria-label="แก้เลข Channel"
          disabled={optimizing}
          type="number"
          min={1}
          max={72}
          step={1}
          value={channelText}
          aria-invalid={!validChannel}
          className="mt-1 w-full"
          onChange={(event) => {
            const value = event.target.value;
            setChannelText(value);
            if (
              /^\d+$/.test(value) &&
              Number(value) >= 1 &&
              Number(value) <= 72
            )
              onChannelChange(id, Number(value));
          }}
        />
      </label>
      {!validChannel && (
        <p role="alert" className="mt-1 text-[11px] text-rose-300">
          ใช้เลขจำนวนเต็ม 1–72 · ค่าที่ไม่ถูกต้องยังไม่ถูกนำไปใช้
        </p>
      )}
      <p className="mt-2 text-[11px] text-slate-400">
        ตำแหน่ง X {Math.round(controller.position.x)} · Y{" "}
        {Math.round(controller.position.y)} · ลากเครื่องเพื่อย้าย
      </p>
      <p className="mt-3 text-[11px] text-slate-400">โซนที่ดูแล · กดเพื่อแก้ไขที่นั่ง</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {Object.entries(controller.zoneLoads).map(([area, load]) => {
          const zone = zones.find((z) => z.area === area);
          return (
            <button
              className="btn btn-default !px-2 !py-1"
              key={area}
              disabled={!zone}
              onClick={() => zone && onOpen(zone.id)}
            >
              {area} · {load} ตัว
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-[11px] text-amber-200/80">
        การแก้ตำแหน่งหรือ Channel ตรงนี้ไม่เปลี่ยน Pixel ของที่นั่ง ต้อง Preview และบันทึก
        Pixel ใหม่ในหน้าเชื่อมเว็บเดิม
      </p>
      <h4 className="mb-2 mt-4 text-xs font-medium text-rose-300">
        {pair ? "คู่เสี่ยงที่เลือก" : `คู่เสี่ยง ${peers.length} คู่`}
      </h4>
      {peers.length === 0 ? (
        <p className="text-[11px] text-slate-400">ไม่พบคู่ต่ำกว่า 10 ในแบบจำลองนี้</p>
      ) : (
        peers.map((r) => {
          const peer = byId.get(r.a === id ? r.b : r.a)!;
          return (
            <button
              className="mb-2 block w-full rounded-lg border border-rose-400/25 bg-rose-400/5 p-2 text-left text-[11px] text-rose-200"
              key={`${r.a}-${r.b}`}
              onClick={() => onSelect(peer.id)}
            >
              {peer.id} · CH {peer.channel}
              <br />
              ห่าง {r.gap} เลข · ระยะบนผัง {Math.round(r.distance)} ·{" "}
              {peer.areas.join(" + ")}
            </button>
          );
        })
      )}
      <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
        คู่เสี่ยงคำนวณใหม่จากตำแหน่งปัจจุบัน: ระยะไม่เกิน {nearRadius} หน่วยบนผัง และเลข
        Channel ห่างน้อยกว่า 10 · หน่วยนี้ไม่ใช่เมตรหรือผลวัด RF
      </p>
    </aside>
  );
}
