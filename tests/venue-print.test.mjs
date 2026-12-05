import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildPrintDocument,
  printSelection,
  controllerTag,
} from "../frontend/src/venue-print-model.ts";
import { placements } from "../frontend/src/venue-geometry.ts";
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
const zones = placements.map((p, i) => ({
  id: i,
  area: p.area,
  zone_data: {
    row: 2,
    column: 2,
    rowLabels: ["A", "B"],
    items: [
      {
        idIndex: 0,
        pos: 0,
        name: p.area + ",A,1",
        seatNo: 1,
        channel: 21,
        pixelId: 1,
      },
    ],
  },
}));
test("Controller tags match application identifiers and channel", () =>
  assert.equal(controllerTag({ id: "CTRL-056", channel: 21 }), "C056-CH 21"));
test("Print supports separate categories, every zone, both Runway sides and combined documents", () => {
  const source = JSON.stringify({ zones, wiring, plan });
  const args = {
    zones,
    controllers: plan.controllers,
    wiring,
    scope: "all",
    lineMode: "aisles",
  };
  const all = buildPrintDocument({ ...args, kind: "all" });
  assert.equal(all.controllers, 70);
  assert.equal(all.zones, 59);
  assert.equal(all.hubs, 12);
  assert.equal(all.pages, 85);
  assert.equal((all.html.match(/class="page"/g) || []).length, 85);
  assert.equal(buildPrintDocument({ ...args, kind: "labels" }).pages, 3);
  assert.equal(buildPrintDocument({ ...args, kind: "h8" }).pages, 13);
  assert.match(all.html, /สรุป H8 → Controller/);
  // IP ต้องคงเดิมแม้พิมพ์แค่ฝั่งเดียว
  const bottom = buildPrintDocument({ ...args, scope: "bottom", kind: "h8labels" });
  assert.match(bottom.html, /H8-B01<\/h2><p class="ip">IP XXX\.XXX\.XXX\.71</);
  assert.match(all.html, /H8-T02<\/h2><p class="ip">IP XXX\.XXX\.XXX\.21</);
  // ผังรวมต้องบอก H8-U ของทุก Controller
  const map = buildPrintDocument({ ...args, kind: "overview" });
  const us = map.html.match(/>U\d+<\/text>/g);
  assert.equal(new Set(us).size, 70);
  assert(us.includes(">U23</text>") && us.includes(">U121</text>"));
  const wires = buildPrintDocument({ ...args, kind: "cables" });
  assert.equal(wires.pages, 6);
  assert.equal((wires.html.match(/class="wire"/g) || []).length, 140);
  const boxes = buildPrintDocument({ ...args, kind: "h8labels" });
  assert.equal(boxes.pages, 3);
  assert.equal((boxes.html.match(/class="box"/g) || []).length, 12);
  assert.equal(buildPrintDocument({ ...args, kind: "zones" }).pages, 59);
  const zone = buildPrintDocument({ ...args, scope: "A1", kind: "zones" });
  assert.equal(zone.pages, 1);
  assert.equal(zone.controllers, 3);
  assert(zone.html.includes("CH21/P1"));
  for (const side of ["top", "bottom"])
    assert.equal(
      printSelection(zones, plan.controllers, wiring, side).controllers.length,
      35,
    );
  assert.equal(JSON.stringify({ zones, wiring, plan }), source);
});
test("Printable user text is escaped", () => {
  const controllers = structuredClone(plan.controllers);
  controllers[0].areas.push("<script>alert(1)</script>");
  const doc = buildPrintDocument({
    zones,
    controllers,
    wiring,
    scope: "all",
    kind: "labels",
    lineMode: "direct",
  });
  assert(!doc.html.includes("<script>"));
  assert(doc.html.includes("&lt;script&gt;"));
});
