import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyWiring,
  minimumHubs,
  cableLength,
  capacityProblem,
  readWiring,
} from "../frontend/src/wiring-model.ts";
test("H8 capacity remains unknown without specs and rounds up by actual supplied units", () => {
  assert.equal(minimumHubs(70, null, null), null);
  assert.equal(minimumHubs(70, 8, null), null);
  assert.equal(minimumHubs(70, 6, 1), 12);
  assert.equal(minimumHubs(10178, 8, 170), 8);
  assert.equal(minimumHubs(70, 1.5, 1), null);
  assert.equal(minimumHubs(0, 8, 1), 0);
});
test("Cable length uses meters, vertical rises, every waypoint and explicit slack", () => {
  assert.equal(
    cableLength(
      [
        { x: 0, y: 0, z: 0 },
        { x: 30, y: 40, z: 12 },
      ],
      0.1,
    ),
    13,
  );
  assert(
    Math.abs(
      cableLength(
        [
          { x: 0, y: 0, z: 0 },
          { x: 30, y: 40, z: 12 },
        ],
        0.1,
        10,
      ) - 14.3,
    ) < 1e-10,
  );
  assert.equal(
    cableLength(
      [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 5 },
        { x: 30, y: 40, z: 5 },
      ],
      0.1,
    ),
    10,
  );
});
test("Unknown endpoint elevations or scale never become a false measured length", () => {
  assert.equal(
    cableLength(
      [
        { x: 10, y: 10, z: null },
        { x: 20, y: 20, z: 0 },
      ],
      0.1,
    ),
    null,
  );
  assert.equal(
    cableLength(
      [
        { x: 10, y: 10, z: 0 },
        { x: 20, y: 20, z: 0 },
      ],
      null,
    ),
    null,
  );
  assert.equal(
    cableLength(
      [
        { x: 10, y: 10, z: 0 },
        { x: 20, y: 20, z: 0 },
      ],
      0,
    ),
    null,
  );
});
function fixture() {
  const d = emptyWiring("task");
  d.hubs = [{ id: "H8-1", position: { x: 100, y: 100, z: 0 } }];
  d.routes = [
    {
      id: "wire1",
      hub: "H8-1",
      controller: "CTRL-001",
      port: 1,
      via: [],
      surveyed: false,
    },
  ];
  return d;
}
test("Port capacity rejects unconfirmed topology, unknown specs, overloaded ports and duplicate endpoints", () => {
  const d = fixture(),
    r = d.routes[0];
  assert.match(capacityProblem(d, r), /ยังไม่ยืนยัน/);
  d.demand = "controllers";
  assert.match(capacityProblem(d, r), /ยังไม่ทราบ/);
  d.ports = 8;
  d.perPort = 1;
  assert.equal(capacityProblem(d, r), null);
  d.routes.push({ ...r, id: "wire2", controller: "CTRL-002" });
  assert.match(capacityProblem(d, r), /เกินความจุ/);
  d.routes[1].port = 2;
  d.routes[1].controller = r.controller;
  assert.match(capacityProblem(d, r), /ต่อซ้ำ/);
  d.routes[1].controller = "CTRL-002";
  r.port = 9;
  assert.match(capacityProblem(d, r), /เลขพอร์ต/);
});
test("Wiring files round-trip and reject foreign tasks, missing hubs, unknown controllers, fractional ports and invalid elevations", () => {
  const d = fixture();
  d.levels.A1 = { base: 0, rowRise: 0.2 };
  const read = (v) =>
    readWiring(
      JSON.stringify(v),
      "task",
      new Set(["CTRL-001"]),
      new Set(["A1"]),
    );
  assert.deepEqual(read(d), d);
  for (const change of [
    (v) => (v.taskId = "other"),
    (v) => (v.routes[0].hub = "missing"),
    (v) => (v.routes[0].controller = "other"),
    (v) => (v.routes[0].port = 1.2),
    (v) => (v.hubs[0].position.z = 1e10),
  ]) {
    const bad = structuredClone(d);
    change(bad);
    assert.throws(() => read(bad));
  }
});

import { readFileSync } from "node:fs";
import { arrangeH8 } from "../frontend/src/wiring-topology.ts";
import { arenaWiring } from "../frontend/src/wiring-arena.ts";
import { placements } from "../frontend/src/venue-geometry.ts";
test("Arena concept plus two-sided H8 plan assigns all 70 controllers once, reserves ports 7–8 and round-trips LAN topology", () => {
  const plan = JSON.parse(
    readFileSync(
      new URL("../frontend/src/data/controller-plan.json", import.meta.url),
    ),
  );
  const original = JSON.stringify(plan);
  const zones = placements.map((p) => ({
    area: p.area,
    zone_data: { row: 10 },
  }));
  const d = arrangeH8(
    arenaWiring(emptyWiring(plan.taskId), zones, plan.controllers),
    plan.controllers,
  );
  assert.equal(d.hubs.length, 12);
  assert.equal(d.networkHubs.length, 2);
  assert.equal(d.sideBasis, "runway");
  for (const r of d.routes) {
    const c = plan.controllers.find((c) => c.id === r.controller);
    const h = d.hubs.find((h) => h.id === r.hub);
    assert.equal(h.networkHub, c.position.y < 380 ? "LAN-TOP" : "LAN-BOTTOM");
    assert.equal(h.position.y < 380, c.position.y < 380);
  }
  assert.equal(d.routes.length, 70);
  assert.equal(new Set(d.routes.map((r) => r.controller)).size, 70);
  assert.equal(d.ports, 6);
  assert.equal(d.physicalPorts, 8);
  assert.equal(d.hubs.length * d.ports - 70, 2);
  for (const side of ["LAN-TOP", "LAN-BOTTOM"])
    assert.equal(d.hubs.filter((h) => h.networkHub === side).length, 6);
  for (const h of d.hubs) {
    const routes = d.routes.filter((r) => r.hub === h.id);
    assert(routes.length <= 6);
    assert.equal(new Set(routes.map((r) => r.port)).size, routes.length);
    assert.notEqual(h.position.z, null);
  }
  for (const r of d.routes) {
    assert(r.port >= 1 && r.port <= 6);
    assert.equal(capacityProblem(d, r), null);
    assert.equal(r.surveyed, false);
  }
  assert.equal(Object.keys(d.levels).length, 59);
  assert.equal(Object.keys(d.controllerHeights).length, 70);
  assert.equal(d.elevationBasis, "arena-concept");
  assert.equal(d.metersPerUnit, null);
  assert.equal(d.maxCable, null);
  assert.equal(d.maxLan, null);
  assert.equal(JSON.stringify(plan), original);
  const read = (v) =>
    readWiring(
      JSON.stringify(v),
      plan.taskId,
      new Set(plan.controllers.map((c) => c.id)),
      new Set(zones.map((z) => z.area)),
    );
  assert.deepEqual(read(d), d);
  for (const mutate of [
    (v) => (v.hubs[0].networkHub = "missing"),
    (v) => (v.networkHubs[0].position.z = 201),
    (v) => (v.physicalPorts = 5),
    (v) => (v.availableH8 = -1),
  ]) {
    const bad = structuredClone(d);
    mutate(bad);
    assert.throws(() => read(bad));
  }
});

import { wiringScope } from "../frontend/src/wiring-scope.ts";
test("Combined map filters by Runway side, H8 and zone, leaving source untouched", () => {
  const plan = JSON.parse(
    readFileSync(
      new URL("../frontend/src/data/controller-plan.json", import.meta.url),
    ),
  );
  const d = arrangeH8(emptyWiring(plan.taskId), plan.controllers),
    original = JSON.stringify(d);
  const all = wiringScope(d, plan.controllers, "", "");
  assert.equal(all.controllers.length, 70);
  assert.equal(all.hubs.length, 12);
  assert.equal(all.routes.length, 70);
  assert.equal(all.networks.length, 2);
  for (const side of ["top", "bottom"]) {
    const v = wiringScope(d, plan.controllers, side, "");
    assert.equal(v.controllers.length, 35);
    assert.equal(v.hubs.length, 6);
    assert.equal(v.routes.length, 35);
    assert.equal(v.networks.length, 1);
    assert(v.controllers.every((c) => c.position.y < 380 === (side === "top")));
  }
  const h = d.hubs[0],
    group = wiringScope(d, plan.controllers, h.id, "");
  assert.equal(group.hubs.length, 1);
  assert.equal(group.controllers.length, 6);
  assert(group.routes.every((r) => r.hub === h.id));
  const zone = wiringScope(d, plan.controllers, "", "A1");
  assert.equal(zone.controllers.length, 3);
  assert(zone.controllers.every((c) => c.areas.includes("A1")));
  assert.equal(zone.routes.length, 3);
  const none = wiringScope(d, plan.controllers, "top", "A1");
  assert.equal(none.controllers.length, 0);
  assert.equal(none.routes.length, 0);
  assert.equal(none.hubs.length, 0);
  assert.equal(none.networks.length, 0);
  assert.equal(JSON.stringify(d), original);
});

import { connectH8Port } from "../frontend/src/h8-connection-model.ts";
test("H8 reconnection swaps occupied ports across hubs and preserves unique Controller assignments", () => {
  const plan = JSON.parse(
    readFileSync(
      new URL("../frontend/src/data/controller-plan.json", import.meta.url),
    ),
  );
  const d = arrangeH8(emptyWiring(plan.taskId), plan.controllers),
    ids = new Set(plan.controllers.map((c) => c.id)),
    original = JSON.stringify(d);
  const a = d.routes[0],
    b = d.routes.find((r) => r.hub !== a.hub);
  a.via = [{ x: 10, y: 10, z: 0 }];
  a.surveyed = true;
  b.via = [{ x: 20, y: 10, z: 0 }];
  b.surveyed = true;
  const before = JSON.stringify(d),
    next = connectH8Port(d, a.hub, a.port, b.controller, ids);
  assert.equal(JSON.stringify(d), before);
  assert.equal(next.routes.length, 70);
  assert.equal(new Set(next.routes.map((r) => r.controller)).size, 70);
  assert.equal(
    next.routes.find((r) => r.hub === a.hub && r.port === a.port).controller,
    b.controller,
  );
  assert.equal(
    next.routes.find((r) => r.hub === b.hub && r.port === b.port).controller,
    a.controller,
  );
  for (const id of [a.controller, b.controller]) {
    const r = next.routes.find((r) => r.controller === id);
    assert.deepEqual(r.via, []);
    assert.equal(r.surveyed, false);
  }
  for (const r of next.routes) assert.equal(capacityProblem(next, r), null);
  assert.deepEqual(next.hubs, d.hubs);
  assert.deepEqual(next.networkHubs, d.networkHubs);
  const same = connectH8Port(next, a.hub, a.port, b.controller, ids);
  assert.equal(same, next);
  const disconnected = connectH8Port(d, a.hub, a.port, "", ids);
  assert.equal(disconnected.routes.length, 69);
  assert(!disconnected.routes.some((r) => r.controller === a.controller));
  const reconnected = connectH8Port(
    disconnected,
    a.hub,
    a.port,
    a.controller,
    ids,
  );
  assert.equal(reconnected.routes.length, 70);
  const moved = connectH8Port(disconnected, a.hub, a.port, b.controller, ids);
  assert.equal(moved.routes.length, 69);
  assert(!moved.routes.some((r) => r.hub === b.hub && r.port === b.port));
  const extra = connectH8Port(d, a.hub, 8, b.controller, ids);
  assert.equal(extra.ports, 8);
  assert(extra.routes.some((r) => r.hub === a.hub && r.port === 8));
  for (const port of [0, 9, 1.5])
    assert.throws(() => connectH8Port(d, a.hub, port, b.controller, ids));
  assert.throws(() => connectH8Port(d, "missing", 1, b.controller, ids));
  assert.throws(() => connectH8Port(d, a.hub, 1, "missing", ids));
  const bad = structuredClone(d);
  bad.routes.push({ ...a, id: "duplicate" });
  assert.throws(() => connectH8Port(bad, a.hub, a.port, b.controller, ids));
  assert(original.length > 0);
});
