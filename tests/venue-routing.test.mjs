import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  routeDisplayPoints,
  routingObstacles,
} from "../frontend/src/venue-routing.ts";
const plan = JSON.parse(
  readFileSync(
    new URL("../frontend/src/data/controller-plan.json", import.meta.url),
  ),
);
const wiring = JSON.parse(
  readFileSync(
    new URL(
      "../deliverables/between-my-lips-wiring-runway-2026-12-03.json",
      import.meta.url,
    ),
  ),
);
const inside = (p, r) =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
function crosses(a, b, r) {
  return a.x === b.x
    ? a.x > r.x &&
        a.x < r.x + r.w &&
        Math.max(a.y, b.y) > r.y &&
        Math.min(a.y, b.y) < r.y + r.h
    : a.y > r.y &&
        a.y < r.y + r.h &&
        Math.max(a.x, b.x) > r.x &&
        Math.min(a.x, b.x) < r.x + r.w;
}
test("All 70 Controller and 12 LAN lines route around unrelated zones and stage", () => {
  const links = [
    ...wiring.routes.map((r) => [
      wiring.hubs.find((h) => h.id === r.hub).position,
      plan.controllers.find((c) => c.id === r.controller).position,
    ]),
    ...wiring.hubs.map((h) => [
      h.position,
      wiring.networkHubs.find((n) => n.id === h.networkHub).position,
    ]),
    [plan.controllers[0].position, plan.controllers[9].position],
  ];
  for (const [a, b] of links) {
    const path = routeDisplayPoints([a, b], "aisles");
    assert(path, JSON.stringify([a, b]));
    assert.deepEqual(path[0], a);
    assert.deepEqual(path.at(-1), b);
    for (let i = 1; i < path.length; i++) {
      assert(path[i - 1].x === path[i].x || path[i - 1].y === path[i].y);
      for (const r of routingObstacles)
        if (!inside(a, r) && !inside(b, r))
          assert(
            !crosses(path[i - 1], path[i], r),
            JSON.stringify({ a, b, segment: [path[i - 1], path[i]], r }),
          );
    }
  }
});
test("Direct mode preserves waypoints; aisle mode keeps endpoints without mutating the source", () => {
  const points = [
      { x: 100, y: 200 },
      { x: 100, y: 500 },
      { x: 700, y: 500 },
    ],
    before = JSON.stringify(points);
  assert.equal(routeDisplayPoints(points, "direct"), points);
  const routed = routeDisplayPoints(points, "aisles");
  assert(routed);
  assert.deepEqual(routed[0], points[0]);
  assert.deepEqual(routed.at(-1), points.at(-1));
  assert.equal(JSON.stringify(points), before);
});
