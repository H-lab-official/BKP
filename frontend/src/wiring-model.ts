export type Point = { x: number; y: number; z: number | null };
export interface WiringDraft {
  format: "seat-collab-wiring";
  version: 1;
  sideBasis?: "runway";
  elevationBasis?: "unverified" | "arena-concept";
  physicalPorts?: number;
  availableH8?: number;
  maxLan?: number | null;
  networkHubs?: { id: string; position: Point }[];
  taskId: string;
  metersPerUnit: number | null;
  ports: number | null;
  perPort: number | null;
  demand: "controllers" | "seats" | "";
  maxCable: number | null;
  slackPercent: number;
  levels: Record<string, { base: number | null; rowRise: number | null }>;
  controllerHeights: Record<string, number | null>;
  hubs: {
    id: string;
    position: Point;
    networkHub?: string;
    lanVia?: Point[];
    lanSurveyed?: boolean;
  }[];
  routes: {
    id: string;
    hub: string;
    controller: string;
    port: number;
    via: Point[];
    surveyed: boolean;
  }[];
}
export const emptyWiring = (taskId: string): WiringDraft => ({
  format: "seat-collab-wiring",
  version: 1,
  elevationBasis: "unverified",
  taskId,
  metersPerUnit: null,
  ports: null,
  perPort: null,
  demand: "",
  maxCable: null,
  slackPercent: 0,
  levels: {},
  controllerHeights: {},
  hubs: [],
  routes: [],
});
const finite = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const optional = (v: unknown, min: number, max: number) =>
  v === null || finite(v, min, max);
const point = (p: Point) =>
  p && finite(p.x, 0, 1200) && finite(p.y, 0, 770) && optional(p.z, -50, 200);
export function readWiring(
  raw: string,
  taskId: string,
  controllerIds: Set<string>,
  areas: Set<string>,
): WiringDraft {
  const d = JSON.parse(raw) as WiringDraft;
  if (
    !d ||
    d.format !== "seat-collab-wiring" ||
    d.version !== 1 ||
    d.taskId !== taskId ||
    !optional(d.metersPerUnit, 0.0001, 100) ||
    !optional(d.ports, 1, 1024) ||
    !optional(d.perPort, 1, 100000) ||
    !optional(d.maxCable, 0.01, 100000) ||
    !finite(d.slackPercent, 0, 100) ||
    !["", "controllers", "seats"].includes(d.demand)
  )
    throw new Error("รูปแบบร่าง Wiring ไม่ถูกต้อง");
  if (
    d.elevationBasis !== undefined &&
    !["unverified", "arena-concept"].includes(d.elevationBasis)
  )
    throw new Error("แหล่งข้อมูลระดับไม่ถูกต้อง");
  if (
    (d.ports !== null && !Number.isInteger(d.ports)) ||
    (d.perPort !== null && !Number.isInteger(d.perPort))
  )
    throw new Error("ความจุต้องเป็นจำนวนเต็ม");
  if (
    !d.levels ||
    typeof d.levels !== "object" ||
    Array.isArray(d.levels) ||
    !d.controllerHeights ||
    typeof d.controllerHeights !== "object" ||
    Array.isArray(d.controllerHeights) ||
    !Array.isArray(d.hubs) ||
    d.hubs.length > 500 ||
    !Array.isArray(d.routes) ||
    d.routes.length > 5000
  )
    throw new Error("ข้อมูล Wiring ไม่ครบหรือมากเกินไป");
  for (const [area, v] of Object.entries(d.levels))
    if (
      !areas.has(area) ||
      !v ||
      !optional(v.base, -50, 200) ||
      !optional(v.rowRise, 0, 5)
    )
      throw new Error("ระดับโซนไม่ถูกต้อง");
  for (const [id, z] of Object.entries(d.controllerHeights))
    if (!controllerIds.has(id) || !optional(z, -50, 200))
      throw new Error("ความสูง Controller ไม่ถูกต้อง");
  if (d.sideBasis !== undefined && d.sideBasis !== "runway")
    throw new Error("การแบ่งฝั่ง Wiring ไม่ถูกต้อง");
  const hubs = new Set<string>(),
    routes = new Set<string>();
  if (
    d.physicalPorts !== undefined &&
    (!finite(d.physicalPorts, 1, 1024) ||
      !Number.isInteger(d.physicalPorts) ||
      (d.ports !== null && d.ports > d.physicalPorts))
  )
    throw new Error("จำนวนพอร์ตจริงต้องไม่น้อยกว่าพอร์ตใช้งาน");
  if (
    d.availableH8 !== undefined &&
    (!finite(d.availableH8, 0, 500) || !Number.isInteger(d.availableH8))
  )
    throw new Error("จำนวน H8 ที่มีไม่ถูกต้อง");
  if (d.maxLan !== undefined && !optional(d.maxLan, 0.01, 100000))
    throw new Error("ระยะ LAN ไม่ถูกต้อง");
  const networkIds = new Set<string>();
  if (d.networkHubs !== undefined) {
    if (!Array.isArray(d.networkHubs) || d.networkHubs.length > 50)
      throw new Error("Hub LAN มากเกินไป");
    for (const h of d.networkHubs) {
      if (
        !h ||
        typeof h.id !== "string" ||
        !h.id ||
        h.id.length > 80 ||
        networkIds.has(h.id) ||
        !point(h.position)
      )
        throw new Error("Hub LAN ไม่ถูกต้อง");
      networkIds.add(h.id);
    }
  }
  for (const h of d.hubs) {
    if (
      !h ||
      typeof h.id !== "string" ||
      !h.id ||
      h.id.length > 80 ||
      hubs.has(h.id) ||
      !point(h.position)
    )
      throw new Error("ตำแหน่ง H8 ไม่ถูกต้อง");
    hubs.add(h.id);
    if (h.networkHub !== undefined && !networkIds.has(h.networkHub))
      throw new Error("ไม่พบ Hub LAN ของ H8");
    if (
      h.lanVia !== undefined &&
      (!Array.isArray(h.lanVia) ||
        h.lanVia.length > 200 ||
        !h.lanVia.every(point))
    )
      throw new Error("จุดเลี้ยว LAN ไม่ถูกต้อง");
    if (h.lanSurveyed !== undefined && typeof h.lanSurveyed !== "boolean")
      throw new Error("สถานะสำรวจ LAN ไม่ถูกต้อง");
  }
  for (const r of d.routes) {
    if (
      !r ||
      typeof r.id !== "string" ||
      !r.id ||
      routes.has(r.id) ||
      !hubs.has(r.hub) ||
      !controllerIds.has(r.controller) ||
      !finite(r.port, 1, 1024) ||
      !Number.isInteger(r.port) ||
      !Array.isArray(r.via) ||
      r.via.length > 200 ||
      !r.via.every(point) ||
      typeof r.surveyed !== "boolean"
    )
      throw new Error("แนวสายไม่ถูกต้อง");
    routes.add(r.id);
  }
  return d;
}
export function minimumHubs(
  demand: number,
  ports: number | null,
  perPort: number | null,
) {
  return ports &&
    perPort &&
    Number.isInteger(ports) &&
    Number.isInteger(perPort) &&
    ports > 0 &&
    perPort > 0 &&
    Number.isFinite(demand) &&
    demand >= 0
    ? Math.ceil(demand / (ports * perPort))
    : null;
}
export function cableLength(
  points: Point[],
  metersPerUnit: number | null,
  slackPercent = 0,
) {
  if (
    !metersPerUnit ||
    !Number.isFinite(metersPerUnit) ||
    metersPerUnit <= 0 ||
    points.length < 2 ||
    !finite(slackPercent, 0, 100) ||
    points.some((p) => !point(p) || p.z === null)
  )
    return null;
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    length += Math.hypot(
      (b.x - a.x) * metersPerUnit,
      (b.y - a.y) * metersPerUnit,
      b.z! - a.z!,
    );
  }
  return length * (1 + slackPercent / 100);
}
export function capacityProblem(
  draft: WiringDraft,
  route: WiringDraft["routes"][number],
) {
  if (draft.demand !== "controllers") return "ยังไม่ยืนยันว่าพอร์ตต่อ Controller";
  if (draft.ports === null || draft.perPort === null) return "ยังไม่ทราบสเปกพอร์ต";
  if (route.port > draft.ports) return "เลขพอร์ตเกินสเปก";
  if (
    draft.routes.filter((r) => r.hub === route.hub && r.port === route.port)
      .length > draft.perPort
  )
    return "ปลายสายเกินความจุพอร์ต";
  if (draft.routes.filter((r) => r.controller === route.controller).length > 1)
    return "Controller ถูกต่อซ้ำหลายแนว";
  return null;
}
