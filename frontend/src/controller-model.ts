export interface ControllerPoint {
  x: number;
  y: number;
}
export interface Controller {
  id: string;
  channel: number;
  devices: number;
  spare: number;
  areas: string[];
  zoneLoads: Record<string, number>;
  blockAreas: string[];
  position: ControllerPoint;
}
export interface ControllerRisk {
  a: string;
  b: string;
  gap: number;
  distance: number;
}
export interface ControllerDraft {
  autoResult?: {
    before: number;
    after: number;
    radius: number;
    uniqueChannels: number;
    optimal: boolean;
  };
  nearRadius: number;
  overrides: Record<string, { channel: number; position: ControllerPoint }>;
}
export const initialControllerDraft = (): ControllerDraft => ({
  nearRadius: 200,
  overrides: {},
});
export function calculateControllerRisks(
  controllers: Controller[],
  radius: number,
): ControllerRisk[] {
  const risks: ControllerRisk[] = [];
  for (let i = 0; i < controllers.length; i++)
    for (let j = i + 1; j < controllers.length; j++) {
      const a = controllers[i],
        b = controllers[j];
      const distance = Math.hypot(
        a.position.x - b.position.x,
        a.position.y - b.position.y,
      );
      const gap = Math.abs(a.channel - b.channel);
      if (distance <= radius && gap < 10)
        risks.push({ a: a.id, b: b.id, gap, distance });
    }
  return risks;
}
export function readControllerDraft(
  text: string | null,
  ids: Set<string>,
): ControllerDraft {
  const fallback = initialControllerDraft();
  if (!text) return fallback;
  try {
    const value = JSON.parse(text);
    if (
      !value ||
      !Number.isFinite(value.nearRadius) ||
      value.nearRadius < 20 ||
      value.nearRadius > 600 ||
      !value.overrides ||
      typeof value.overrides !== "object"
    )
      return fallback;
    for (const [id, entry] of Object.entries(value.overrides)) {
      const item = entry as {
        channel?: number;
        position?: ControllerPoint;
      } | null;
      if (
        !ids.has(id) ||
        !item ||
        !Number.isInteger(item.channel) ||
        item.channel! < 1 ||
        // อุปกรณ์รองรับ 1–72 แต่ยังต้องอ่านแผนเก่าถึง 80 ได้ ไม่งั้นตำแหน่งที่บันทึกไว้หายทั้งแผน
        item.channel! > 80 ||
        !item.position ||
        !Number.isFinite(item.position.x) ||
        !Number.isFinite(item.position.y) ||
        item.position.x < 43 ||
        item.position.x > 1157 ||
        item.position.y < 13 ||
        item.position.y > 757
      )
        return fallback;
    }
    const report = value.autoResult;
    const validReport =
      report &&
      [report.before, report.after, report.radius, report.uniqueChannels].every(
        Number.isFinite,
      ) &&
      Number.isInteger(report.before) &&
      report.before >= 0 &&
      Number.isInteger(report.after) &&
      report.after >= 0 &&
      report.after <= report.before &&
      report.radius === value.nearRadius &&
      Number.isInteger(report.uniqueChannels) &&
      report.uniqueChannels >= 0 &&
      report.uniqueChannels <= 80 &&
      typeof report.optimal === "boolean" &&
      report.optimal === (report.after === 0);
    return {
      nearRadius: value.nearRadius,
      overrides: value.overrides,
      ...(validReport ? { autoResult: report } : {}),
    };
  } catch {
    return fallback;
  }
}
