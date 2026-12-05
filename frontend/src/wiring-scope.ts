import type { Controller } from "./controller-model";
import type { WiringDraft } from "./wiring-model";
export function wiringScope(
  data: WiringDraft,
  controllers: Controller[],
  scope: string,
  area: string,
) {
  const byId = new Map(controllers.map((c) => [c.id, c]));
  const hubs = data.hubs.filter(
    (h) =>
      (!scope ||
        (scope === "top"
          ? byId.size > 0 &&
            data.routes.some(
              (r) =>
                r.hub === h.id &&
                (byId.get(r.controller)?.position.y ?? Infinity) < 380,
            )
          : scope === "bottom"
            ? byId.size > 0 &&
              data.routes.some(
                (r) =>
                  r.hub === h.id &&
                  (byId.get(r.controller)?.position.y ?? -Infinity) >= 380,
              )
            : h.id === scope)) &&
      (!area ||
        data.routes.some(
          (r) => r.hub === h.id && byId.get(r.controller)?.areas.includes(area),
        )),
  );
  const hubIds = new Set(hubs.map((h) => h.id));
  const routes = data.routes.filter(
    (r) =>
      hubIds.has(r.hub) &&
      (!area || byId.get(r.controller)?.areas.includes(area)) &&
      (scope !== "top" ||
        (byId.get(r.controller)?.position.y ?? Infinity) < 380) &&
      (scope !== "bottom" ||
        (byId.get(r.controller)?.position.y ?? -Infinity) >= 380),
  );
  const assigned = new Set(routes.map((r) => r.controller));
  const visible = controllers.filter(
    (c) => (!scope || assigned.has(c.id)) && (!area || c.areas.includes(area)),
  );
  return {
    hubs,
    routes,
    controllers: visible,
    networks: (data.networkHubs || []).filter(
      (n) => (!scope && !area) || hubs.some((h) => h.networkHub === n.id),
    ),
  };
}
