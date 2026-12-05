import type { WiringDraft } from "./wiring-model";
// Change a single physical slot; an occupied destination swaps endpoints so none is silently lost.
export function connectH8Port(
  data: WiringDraft,
  hub: string,
  port: number,
  controller: string,
  validIds: Set<string>,
): WiringDraft {
  if (!data.hubs.some((h) => h.id === hub)) throw new Error("ไม่พบ H8");
  if (!Number.isInteger(port) || port < 1 || port > 8)
    throw new Error("H8 มีช่อง 1–8 เท่านั้น");
  if (controller && !validIds.has(controller))
    throw new Error("ไม่พบ Controller");
  const slot = data.routes.filter((r) => r.hub === hub && r.port === port);
  if (slot.length > 1) throw new Error("U นี้มีสายซ้ำ กรุณาแก้ใน Wiring / 3D ก่อน");
  const old = slot[0];
  if (old?.controller === controller || (!old && !controller)) return data;
  const elsewhere = controller
    ? data.routes.filter((r) => r.controller === controller)
    : [];
  if (elsewhere.length > 1)
    throw new Error("Controller นี้มีสายซ้ำ กรุณาแก้ใน Wiring / 3D ก่อน");
  const target = elsewhere[0];
  if (
    old &&
    data.routes.some((r) => r !== old && r.controller === old.controller)
  )
    throw new Error("Controller เดิมถูกต่อซ้ำ กรุณาแก้ใน Wiring / 3D ก่อน");
  let routes = data.routes.filter((r) => r !== old && r !== target);
  if (controller) {
    const used = new Set(routes.map((r) => r.id));
    let id = old?.id || `${hub}-P${port}`,
      suffix = 0;
    while (used.has(id)) id = `${hub}-P${port}-${++suffix}`;
    routes.push({ id, hub, port, controller, via: [], surveyed: false });
  }
  if (old && target)
    routes.push({
      ...target,
      controller: old.controller,
      via: [],
      surveyed: false,
    });
  // ร่างเดิมตั้งไว้ 6 ช่อง ขยายเมื่อใช้ช่อง 7–8 ไม่ให้ตัวตรวจความจุฟ้องเกินสเปก
  const ports = data.ports !== null && controller && port > data.ports ? 8 : data.ports;
  return { ...data, ports, routes };
}
