import { placements } from "./venue-geometry.ts";
import type { Point, WiringDraft } from "./wiring-model";

// Scenario assumptions chosen for planning, not surveyed QSNCC/arena elevations.
export const arenaHeights: Record<string, { base: number; rowRise: number }> = {
  A: { base: 0, rowRise: 0 },
  B: { base: 0, rowRise: 0 },
  C: { base: 0, rowRise: 0 },
  D: { base: 0.6, rowRise: 0.18 },
  E: { base: 3, rowRise: 0.2 },
  F: { base: 4, rowRise: 0.22 },
  G: { base: 5, rowRise: 0.22 },
  H: { base: 6, rowRise: 0.25 },
};
export function arenaWiring(
  draft: WiringDraft,
  zones: { area: string; zone_data: { row: number } }[],
  controllers: {
    id: string;
    areas: string[];
    zoneLoads: Record<string, number | undefined>;
    position: { x: number; y: number };
  }[],
): WiringDraft {
  const levels = Object.fromEntries(
    zones.map((z) => [
      z.area,
      { ...(arenaHeights[z.area[0]] || { base: 0, rowRise: 0 }) },
    ]),
  );
  const heightAt = (point: { x: number; y: number }, forcedArea?: string) => {
    const p = forcedArea
      ? placements.find((p) => p.area === forcedArea)
      : placements.find(
          (p) =>
            point.x >= p.x &&
            point.x <= p.x + p.w &&
            point.y >= p.y &&
            point.y <= p.y + p.h,
        );
    if (!p) return 0;
    const rows = zones.find((z) => z.area === p.area)?.zone_data.row || 1;
    const row = Math.max(
      0,
      Math.min(rows - 1, Math.floor(((point.y - p.y) / p.h) * rows)),
    );
    const l = levels[p.area];
    return Number(((l?.base || 0) + row * (l?.rowRise || 0)).toFixed(3));
  };
  return {
    ...draft,
    elevationBasis: "arena-concept",
    levels,
    controllerHeights: Object.fromEntries(
      controllers.map((c) => {
        const primary = [...c.areas].sort(
          (a, b) => (c.zoneLoads[b] || 0) - (c.zoneLoads[a] || 0),
        )[0];
        return [c.id, heightAt(c.position, primary)];
      }),
    ),
    hubs: draft.hubs.map((h) => ({
      ...h,
      position: { ...h.position, z: heightAt(h.position) },
    })),
    routes: draft.routes.map((r) => ({
      ...r,
      via: r.via.map((p: Point) => ({ ...p, z: heightAt(p) })),
      surveyed: false,
    })),
  };
}
