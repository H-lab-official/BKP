// Read-only planning. Does not assign channels or pixels in the application database.
require("dotenv").config();
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const taskId = "between-my-lips-2026";
const pool = new Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
        host: process.env.PG_HOST,
        port: Number(process.env.PG_PORT) || 5432,
        user: process.env.PG_USER,
        password: process.env.PG_PASSWORD,
        database: process.env.PG_DATABASE,
      },
);
const source = JSON.parse(
  fs.readFileSync("deliverables/plan-review/between-my-lips-plan.json", "utf8"),
);
const rects = {};
const place = (a, x, y, w, h) => (rects[a] = { x, y, w, h });
for (let i = 0; i < 3; i++) {
  const x = 330 + i * 185;
  place(`A${i + 4}`, x, 233, 170, 92);
  place(`B${i + 8}`, x, 143, 170, 72);
  place(`A${i + 1}`, x, 435, 170, 92);
  place(`B${i + 3}`, x, 545, 170, 72);
}
for (const [b, c, d, x, y] of [
  ["B6", "C3", "D5", 216, 233],
  ["B7", "C4", "D6", 886, 233],
  ["B1", "C1", "D1", 216, 435],
  ["B2", "C2", "D2", 886, 435],
]) {
  const l = x < 500;
  place(b, l ? x + 57 : x, y, 42, 92);
  place(c, l ? x : x + 49, y + (y > 400 ? 0 : 48), 50, 44);
  place(d, l ? x : x + 49, y + (y > 400 ? 48 : 0), 50, 44);
}
for (const [d, e, x] of [
  ["D7", "E6", 146],
  ["D8", "E7", 894],
]) {
  place(e, x, 143, 160, 32);
  place(d, x, 183, 160, 32);
}
for (const [d, e, x] of [
  ["D3", "E1", 146],
  ["D4", "E2", 894],
]) {
  place(d, x, 545, 160, 32);
  place(e, x, 585, 160, 32);
}
for (const [as, x] of [
  [["H3", "G6", "F6"], 146],
  [["G8", "F8", "E8"], 330],
  [["G9", "F9", "E9"], 700],
  [["H4", "G7", "F7"], 894],
])
  as.forEach((a, i) => place(a, x, 30 + i * 29, 160, 25));
for (const [as, x, w] of [
  [["F1", "G1", "H1"], 146, 160],
  [["E3", "F3", "G3"], 330, 170],
  [["E4", "F4", "G4"], 515, 170],
  [["E5", "F5", "G5"], 700, 170],
  [["F2", "G2", "H2"], 894, 160],
])
  as.forEach((a, i) => place(a, x, 650 + i * 29, w, 25));
function bounds(areas) {
  const rs = areas.map((a) => rects[a]);
  const x = Math.min(...rs.map((r) => r.x)),
    y = Math.min(...rs.map((r) => r.y));
  return {
    x,
    y,
    w: Math.max(...rs.map((r) => r.x + r.w)) - x,
    h: Math.max(...rs.map((r) => r.y + r.h)) - y,
  };
}
function adjacent(a, b) {
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const gapX = Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w),
    gapY = Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h);
  return (overlapX > 0 && gapY <= 40) || (overlapY > 0 && gapX <= 40);
}
let seed = 20261125;
function random() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 4294967296;
}
(async () => {
  const rows = (
    await pool.query(
      "SELECT area,version,zone_data FROM seat_zones WHERE seat_id=$1 ORDER BY id",
      [taskId],
    )
  ).rows;
  assert.equal(rows.length, 59);
  const byArea = new Map(rows.map((r) => [r.area, r]));
  const seen = new Set();
  const controllers = [];
  const blocks = source.blocks.map((block, index) => {
    const seats = block.areas
      .flatMap((area) => {
        const row = byArea.get(area);
        assert(row, `Missing ${area}`);
        return row.zone_data.items
          .filter((i) => !i.ignore && i.status !== "removed")
          .map((i) => ({
            area,
            itemKey: i.idIndex,
            name: i.name,
            sourceRow: i.sourceRow,
            sourceColumn: i.sourceColumn,
          }));
      })
      .sort(
        (a, b) => a.sourceRow - b.sourceRow || a.sourceColumn - b.sourceColumn,
      );
    const count = Math.ceil(seats.length / 170);
    const b = {
      id: `BLOCK-${index + 1}`,
      areas: block.areas,
      seats: seats.length,
      controllerCount: count,
      rect: bounds(block.areas),
      controllers: [],
    };
    let offset = 0;
    for (let i = 0; i < count; i++) {
      const size =
        Math.floor(seats.length / count) + (i < seats.length % count ? 1 : 0);
      const allocated = seats.slice(offset, offset + size);
      offset += size;
      allocated.forEach((s) => {
        const k = `${s.area}:${s.itemKey}`;
        assert(!seen.has(k));
        seen.add(k);
      });
      const controller = {
        id: `CTRL-${String(controllers.length + 1).padStart(3, "0")}`,
        blockId: b.id,
        areas: [...new Set(allocated.map((s) => s.area))],
        seatCount: size,
        spareCapacity: 170 - size,
        rfChannel: null,
        seats: allocated,
      };
      controllers.push(controller);
      b.controllers.push(controller.id);
    }
    return b;
  });
  const edges = [];
  const blockEdges = [];
  for (let i = 0; i < blocks.length; i++)
    for (let j = i + 1; j < blocks.length; j++)
      if (adjacent(blocks[i].rect, blocks[j].rect))
        blockEdges.push([blocks[i].id, blocks[j].id]);
  const neighborBlocks = new Set(blockEdges.map((e) => e.join(":")));
  for (let i = 0; i < controllers.length; i++)
    for (let j = i + 1; j < controllers.length; j++) {
      const a = controllers[i],
        b = controllers[j];
      if (
        a.blockId === b.blockId ||
        neighborBlocks.has(`${a.blockId}:${b.blockId}`) ||
        neighborBlocks.has(`${b.blockId}:${a.blockId}`)
      )
        edges.push([i, j]);
    }
  // Unique RF channel per controller; optimize separation on explicitly defined schematic neighbors.
  const penalty = (gap) =>
    gap < 10
      ? 1000 * (10 - gap) * (10 - gap)
      : gap < 16
        ? (16 - gap) * 0.03
        : 0;
  const links = Array.from({ length: 80 }, () => []);
  edges.forEach(([a, b]) => {
    links[a].push(b);
    links[b].push(a);
  });
  let best,
    bestCost = Infinity;
  for (let restart = 0; restart < 16; restart++) {
    const values = Array.from({ length: 80 }, (_, i) => i + 1);
    for (let i = 79; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [values[i], values[j]] = [values[j], values[i]];
    }
    let cost = edges.reduce(
      (s, [a, b]) => s + penalty(Math.abs(values[a] - values[b])),
      0,
    );
    for (let step = 0; step < 200000; step++) {
      const a = Math.floor(random() * controllers.length);
      let b = Math.floor(random() * 80);
      if (a === b) continue;
      let before = 0,
        after = 0;
      for (const k of links[a])
        if (k !== b) {
          before += penalty(Math.abs(values[a] - values[k]));
          after += penalty(Math.abs(values[b] - values[k]));
        }
      for (const k of links[b])
        if (k !== a) {
          before += penalty(Math.abs(values[b] - values[k]));
          after += penalty(Math.abs(values[a] - values[k]));
        }
      const delta = after - before,
        temp = 10000 * Math.pow(0.00001, step / 200000);
      if (delta <= 0 || random() < Math.exp(-delta / temp)) {
        [values[a], values[b]] = [values[b], values[a]];
        cost += delta;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = values.slice();
      }
      if (bestCost < 1000 && step > 150000) break;
    }
    if (bestCost < 1000) break;
  }
  controllers.forEach((c, i) => (c.rfChannel = best[i]));
  const checks = edges.map(([a, b]) => ({
    a: controllers[a].id,
    b: controllers[b].id,
    gap: Math.abs(best[a] - best[b]),
  }));
  const conflicts = checks.filter((e) => e.gap < 10);
  const seats = controllers.reduce((s, c) => s + c.seatCount, 0);
  const output = {
    status: "DRAFT_FOR_REVIEW_NOT_APPLIED",
    createdAt: new Date().toISOString(),
    taskId,
    capacityPerController: 170,
    seatCount: seats,
    controllerCount: controllers.length,
    unconstrainedCapacityMinimum: Math.ceil(seats / 170),
    separateZoneControllerCount: rows.reduce(
      (s, r) =>
        s +
        Math.ceil(
          r.zone_data.items.filter((i) => !i.ignore && i.status !== "removed")
            .length / 170,
        ),
      0,
    ),
    rfPolicy: {
      minChannel: 1,
      maxChannel: 80,
      minimumNeighborGap: 10,
      targetNeighborGap: 16,
      uniqueChannels: true,
      nearbyDefinition:
        "All controllers within the same workbook block, and all controllers in schematic blocks sharing a horizontal or vertical projection with an edge gap <=40 drawing units. Diagonal-only neighbors and RF propagation are not established by this model.",
      positionsAreNotToScale: true,
      requiresOnsiteReview: true,
    },
    validation: {
      uniqueSeats: seen.size,
      capacityValid: controllers.every((c) => c.seatCount <= 170),
      assignedEverySeat: seats === seen.size,
      rfChannelsUnique:
        new Set(controllers.map((c) => c.rfChannel)).size ===
        controllers.length,
      neighborPairs: checks.length,
      minimumModeledGap: Math.min(...checks.map((c) => c.gap)),
      neighborPairsBelowTarget: checks.filter((e) => e.gap < 16).length,
      conflicts,
    },
    sourceVersions: Object.fromEntries(rows.map((r) => [r.area, r.version])),
    blocks,
    blockEdges,
    neighborChecks: checks,
    controllers,
  };
  const allBlockEdges = new Set(blockEdges.map((e) => e.join(":"))),
    diagonalPairs = [];
  for (let i = 0; i < blocks.length; i++)
    for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i].rect,
        b = blocks[j].rect;
      const gx = Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w),
        gy = Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h);
      if (gx > 0 && gy > 0 && Math.hypot(gx, gy) <= 40) {
        allBlockEdges.add(`${blocks[i].id}:${blocks[j].id}`);
        for (const ca of controllers.filter((c) => c.blockId === blocks[i].id))
          for (const cb of controllers.filter(
            (c) => c.blockId === blocks[j].id,
          ))
            diagonalPairs.push({
              a: ca.id,
              b: cb.id,
              gap: Math.abs(ca.rfChannel - cb.rfChannel),
            });
      }
    }
  const linked = (a, b) =>
    allBlockEdges.has(`${a.id}:${b.id}`) ||
    allBlockEdges.has(`${b.id}:${a.id}`);
  let largestClique = [];
  function clique(chosen, candidates) {
    if (
      chosen.reduce((s, b) => s + b.controllerCount, 0) >
      largestClique.reduce((s, b) => s + b.controllerCount, 0)
    )
      largestClique = chosen;
    candidates.forEach((b, i) =>
      clique(
        [...chosen, b],
        candidates.slice(i + 1).filter((c) => linked(b, c)),
      ),
    );
  }
  clique([], blocks);
  output.validation.assignedEverySeat =
    seats ===
      rows.reduce(
        (s, r) =>
          s +
          r.zone_data.items.filter((i) => !i.ignore && i.status !== "removed")
            .length,
        0,
      ) && seen.size === seats;
  output.validation.potentialDiagonalConflicts = diagonalPairs.filter(
    (p) => p.gap < 10,
  );
  output.validation.largestConservativeNearGroup = {
    areas: largestClique.map((b) => b.areas.join("+")),
    controllers: largestClique.reduce((s, b) => s + b.controllerCount, 0),
    maximumChannelsSeparatedBy10: 8,
  };
  output.rfReadyForUse = false;
  output.status = "CAPACITY_VALID_RF_DRAFT_REQUIRES_POSITION_REVIEW";
  assert(output.validation.assignedEverySeat);
  assert.equal(seats, seen.size);
  assert(output.validation.capacityValid);
  assert(output.validation.rfChannelsUnique);
  const dir = path.resolve("deliverables/controller-plan");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "between-my-lips-controllers.json"),
    JSON.stringify(output, null, 2),
  );
  const quote = (s) => '"' + String(s).replaceAll('"', '""') + '"';
  const summary = [
    [
      "Controller ID (not RF Channel)",
      "RF Channel (draft)",
      "Workbook block",
      "Zones served",
      "Devices",
      "Spare capacity",
      "RF status",
    ],
    ...controllers.map((c) => [
      c.id,
      c.rfChannel,
      blocks.find((b) => b.id === c.blockId).areas.join("+"),
      c.areas.join("+"),
      c.seatCount,
      c.spareCapacity,
      "DRAFT - position review required; diagonal risks unresolved",
    ]),
  ];
  fs.writeFileSync(
    path.join(dir, "controller-summary.csv"),
    "\ufeff" + summary.map((r) => r.map(quote).join(",")).join("\r\n"),
  );
  const capacity = [
    ["Adjacent workbook zones", "Devices", "Controllers", "Devices per controller", "Total spare capacity"],
    ...blocks.map(b => [b.areas.join(" + "), b.seats, b.controllerCount,
      b.controllers.map(id => controllers.find(c => c.id === id).seatCount).join(" + "), b.controllerCount * 170 - b.seats]),
    ["TOTAL", seats, controllers.length, "", controllers.length * 170 - seats],
  ];
  fs.writeFileSync(path.join(dir, "capacity-by-block.csv"), "\ufeff" + capacity.map(r => r.map(quote).join(",")).join("\r\n"));
  console.log(
    JSON.stringify(
      {
        seats,
        controllers: controllers.length,
        spare: controllers.length * 170 - seats,
        modeledPairs: checks.length,
        modeledConflicts: conflicts.length,
        potentialDiagonalConflicts:
          output.validation.potentialDiagonalConflicts.length,
        largestConservativeNearGroup:
          output.validation.largestConservativeNearGroup,
        rfReadyForUse: false,
      },
      null,
      2,
    ),
  );
})()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
