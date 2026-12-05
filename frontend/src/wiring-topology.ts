import type { WiringDraft } from "./wiring-model";
type Controller = { id: string; position: { x: number; y: number } };
// Planning heuristic on schematic coordinates. Distances/aisles are not certified.
export function arrangeH8(
  draft: WiringDraft,
  controllers: Controller[],
): WiringDraft {
  // Runway occupies y=349..411; its centre is the side boundary.
  const halves = [
    controllers.filter((c) => c.position.y < 380),
    controllers.filter((c) => c.position.y >= 380),
  ];
  const hubs: WiringDraft["hubs"] = [],
    routes: WiringDraft["routes"] = [];
  for (let side = 0; side < 2; side++) {
    let remaining = [...halves[side]],
      groupNo = 0;
    while (remaining.length) {
      const seed = [...remaining].sort(
        (a, b) => a.position.y - b.position.y || a.position.x - b.position.x,
      )[0];
      const distance = (a: Controller, b: Controller) =>
        Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) +
        Math.abs(
          (draft.controllerHeights[a.id] ?? 0) -
            (draft.controllerHeights[b.id] ?? 0),
        ) *
          40;
      const group = [...remaining]
        .sort(
          (a, b) =>
            distance(seed, a) - distance(seed, b) || a.id.localeCompare(b.id),
        )
        .slice(0, 6);
      const taken = new Set(group.map((c) => c.id));
      remaining = remaining.filter((c) => !taken.has(c.id));
      const anchor = [...group].sort(
        (a, b) =>
          group.reduce((s, c) => s + distance(a, c), 0) -
          group.reduce((s, c) => s + distance(b, c), 0),
      )[0];
      const id = `H8-${side === 0 ? "T" : "B"}${String(++groupNo).padStart(2, "0")}`;
      hubs.push({
        id,
        position: {
          x: Math.max(
            0,
            Math.min(
              1200,
              anchor.position.x + (anchor.position.x < 600 ? 60 : -60),
            ),
          ),
          y:
            side === 0
              ? Math.min(337, anchor.position.y + 10)
              : Math.max(423, anchor.position.y + 10),
          z: draft.controllerHeights[anchor.id] ?? null,
        },
        networkHub: side === 0 ? "LAN-TOP" : "LAN-BOTTOM",
        lanVia: [],
        lanSurveyed: false,
      });
      group.forEach((c, index) =>
        routes.push({
          id: `${id}-P${index + 1}`,
          hub: id,
          controller: c.id,
          port: index + 1,
          via: [],
          surveyed: false,
        }),
      );
    }
  }
  return {
    ...draft,
    sideBasis: "runway",
    physicalPorts: 8,
    ports: 6,
    perPort: 1,
    demand: "controllers",
    availableH8: draft.availableH8 ?? 12,
    maxLan: draft.maxLan ?? null,
    hubs,
    routes,
    networkHubs: [
      { id: "LAN-TOP", position: { x: 600, y: 125, z: 0 } },
      { id: "LAN-BOTTOM", position: { x: 600, y: 630, z: 0 } },
    ],
  };
}
