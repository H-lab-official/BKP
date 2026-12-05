const fs = require("node:fs");
const assert = require("node:assert/strict");
const plan = JSON.parse(
  fs.readFileSync(
    "deliverables/controller-plan/between-my-lips-controllers.json",
    "utf8",
  ),
);
assert.equal(plan.controllerCount, 70);
const controllers = plan.controllers.map((c) => {
  const block = plan.blocks.find((b) => b.id === c.blockId);
  const index = block.controllers.indexOf(c.id);
  const zoneLoads = Object.fromEntries(
    c.areas.map((area) => [
      area,
      c.seats.filter((s) => s.area === area).length,
    ]),
  );
  return {
    id: c.id,
    channel: c.rfChannel,
    devices: c.seatCount,
    spare: c.spareCapacity,
    areas: c.areas,
    zoneLoads,
    blockAreas: block.areas,
    position: {
      x: block.rect.x + block.rect.w / 2,
      y: block.rect.y + (block.rect.h * (index + 0.5)) / block.controllerCount,
    },
  };
});
const risks = [
  ...plan.validation.conflicts.map((r) => ({
    ...r,
    reason: "modeled-neighbor",
  })),
  ...plan.validation.potentialDiagonalConflicts.map((r) => ({
    ...r,
    reason: "diagonal-position-review",
  })),
];
assert.equal(new Set(controllers.map((c) => c.id)).size, 70);
assert.equal(
  controllers.reduce((s, c) => s + c.devices, 0),
  10178,
);
assert(
  risks.every(
    (r) =>
      controllers.some((c) => c.id === r.a) &&
      controllers.some((c) => c.id === r.b) &&
      r.gap < 10,
  ),
);
const data = {
  taskId: plan.taskId,
  createdAt: plan.createdAt,
  status: plan.status,
  rfReadyForUse: false,
  devices: plan.seatCount,
  capacity: 170,
  controllers,
  risks,
  sourceVersions: plan.sourceVersions,
  positionNote: "ตำแหน่งร่างกระจายตามบล็อก ไม่ใช่จุดติดตั้งจริงหรือระยะ RF",
  minimumGap: 10,
  targetGap: 16,
  minChannel: 1,
  maxChannel: 80,
};
fs.mkdirSync("frontend/src/data", { recursive: true });
fs.writeFileSync(
  "frontend/src/data/controller-plan.json",
  JSON.stringify(data, null, 2),
);
console.log(
  JSON.stringify({
    controllers: controllers.length,
    risks: risks.length,
    devices: data.devices,
    positions: "schematic draft",
    pixelWrites: 0,
  }),
);
