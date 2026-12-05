import { lineCoordinates, type LineMode } from "./venue-routing";
import { useEffect, useState } from "react";
import { controllerPlan } from "./controller-overlay";
import {
  readWiring,
  emptyWiring,
  type WiringDraft,
  type Point,
} from "./wiring-model";
import { wiringScope } from "./wiring-scope";
export { wiringScope } from "./wiring-scope";
import type { Zone } from "./types";
export const wiringStorageKey = "seatcollab.wiring:" + controllerPlan.taskId;
export function useVenueWiring(zones: Zone[]) {
  const [data, setData] = useState<WiringDraft>(() =>
    emptyWiring(controllerPlan.taskId),
  );
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const areasKey = zones
    .map((z) => z.area)
    .sort()
    .join("|");
  useEffect(() => {
    const load = () => {
      try {
        const raw = localStorage.getItem(wiringStorageKey);
        setData(
          raw
            ? readWiring(
                raw,
                controllerPlan.taskId,
                new Set(controllerPlan.controllers.map((c) => c.id)),
                new Set(areasKey.split("|")),
              )
            : emptyWiring(controllerPlan.taskId),
        );
        setError("");
        setDirty(false);
      } catch {
        setError("เปิดร่าง Wiring ไม่ได้ กรุณาตรวจไฟล์ในหน้า Wiring / 3D");
      }
    };
    load();
    window.addEventListener("wiring-draft-updated", load);
    const storage = (e: StorageEvent) => {
      if (e.key === wiringStorageKey) load();
    };
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("wiring-draft-updated", load);
      window.removeEventListener("storage", storage);
    };
  }, [areasKey]);
  function change(fn: (d: WiringDraft) => WiringDraft) {
    setData(fn);
    setDirty(true);
  }
  function move(id: string, position: Partial<Point>) {
    change((d) => ({
      ...d,
      hubs: d.hubs.map((h) =>
        h.id === id
          ? {
              ...h,
              position: { ...h.position, ...position },
              lanSurveyed: false,
            }
          : h.networkHub === id
            ? { ...h, lanSurveyed: false }
            : h,
      ),
      networkHubs: d.networkHubs?.map((n) =>
        n.id === id ? { ...n, position: { ...n.position, ...position } } : n,
      ),
      routes: d.routes.map((r) =>
        r.hub === id ? { ...r, surveyed: false } : r,
      ),
    }));
  }
  function save() {
    try {
      localStorage.setItem(wiringStorageKey, JSON.stringify(data));
      setDirty(false);
      setError("");
      window.dispatchEvent(new Event("wiring-draft-updated"));
    } catch {
      setError("บันทึก Wiring ไม่ได้ กรุณาส่งออก JSON ในหน้า Wiring / 3D");
    }
  }
  return { data, change, move, save, dirty, error };
}
export type WiringLayers = {
  zones: boolean;
  h8: boolean;
  hubs: boolean;
  controllerCables: boolean;
  lan: boolean;
};
export const initialWiringLayers: WiringLayers = {
  zones: true,
  h8: true,
  hubs: true,
  controllerCables: false,
  lan: false,
};
export function VenueWiringMarkers({
  data,
  filtered,
  layers,
  selected,
  onSelect,
  lineMode,
}: {
  lineMode: LineMode;
  data: WiringDraft;
  filtered: ReturnType<typeof wiringScope>;
  layers: WiringLayers;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const hubs = new Map(data.hubs.map((h) => [h.id, h]));
  const coords = (points: { x: number; y: number }[]) =>
    lineCoordinates(points, lineMode);
  const marker = (id: string, p: Point, network: boolean) => (
    <g
      key={id}
      data-venue-wiring-id={id}
      data-testid={network ? "venue-lan-hub" : "venue-h8"}
      role="button"
      tabIndex={0}
      aria-label={`Wiring ${id}`}
      aria-pressed={selected === id}
      className="cursor-grab"
      onClick={(e) => {
        e.stopPropagation();
        onSelect(id);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          onSelect(id);
        }
      }}
    >
      <title>
        {id} · ระดับ {p.z ?? "?"} ม. · ลากย้ายได้ บันทึกเฉพาะเครื่องนี้
      </title>
      <rect
        x={p.x - 28}
        y={p.y - 10}
        width="56"
        height="20"
        rx="4"
        fill={selected === id ? "#854d0e" : network ? "#075985" : "#164e63"}
        stroke={selected === id ? "#fde68a" : "#7dd3fc"}
        strokeWidth="1.6"
      />
      <text
        x={p.x}
        y={p.y + 3.5}
        textAnchor="middle"
        fontSize="9.5"
        fontWeight="700"
        fill="white"
        pointerEvents="none"
      >
        {id}
      </text>
    </g>
  );
  return (
    <g aria-label="Wiring บนผังเวที">
      <g pointerEvents="none">
        {layers.controllerCables &&
          filtered.routes.map((r) => {
            const h = hubs.get(r.hub);
            const c = filtered.controllers.find((c) => c.id === r.controller);
            return h && c ? (
              <polyline
                key={r.id}
                data-testid="venue-controller-cable"
                points={coords([h.position, ...r.via, c.position])}
                fill="none"
                strokeLinejoin="round"
                strokeLinecap="round"
                stroke={h.id === selected ? "#fde68a" : "#fb923c"}
                strokeWidth={h.id === selected ? 2.5 : 1.5}
                strokeDasharray="5 4"
                opacity={selected && h.id !== selected ? 0.35 : 0.85}
              />
            ) : null;
          })}
        {layers.lan &&
          filtered.hubs.map((h) => {
            const n = data.networkHubs?.find((n) => n.id === h.networkHub);
            return n ? (
              <polyline
                key={h.id}
                data-testid="venue-lan-cable"
                points={coords([h.position, ...(h.lanVia || []), n.position])}
                fill="none"
                strokeLinejoin="round"
                strokeLinecap="round"
                stroke="#38bdf8"
                strokeWidth="2"
                strokeDasharray="9 5"
                opacity="0.8"
              />
            ) : null;
          })}
      </g>
      {layers.hubs &&
        filtered.networks.map((n) => marker(n.id, n.position, true))}
      {layers.h8 && filtered.hubs.map((h) => marker(h.id, h.position, false))}
    </g>
  );
}
