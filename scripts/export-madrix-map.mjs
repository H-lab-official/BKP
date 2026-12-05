import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { placements } from "../frontend/src/venue-geometry.ts";

const output = resolve(process.argv[2] ?? "deliverables/madrix");
const fixture = "!generic RGB Light 1 pixel";
const loadJson = async (path) => JSON.parse(await readFile(path, "utf8"));
const source = await loadJson("deliverables/plan-review/between-my-lips-plan.json");
const backup = await loadJson("deliverables/seat-collab-backup-2026-11-25-pixels.json");
const excel = await readFile(source.source);
assert.equal(createHash("sha256").update(excel).digest("hex"), source.sha256);
assert.equal(source.issues.length, 0);
assert.ok(source.summaryReconciliation.every((item) => item.difference === 0));

const response = await fetch(
  "https://pplightstick.bkppentertainment.com/api/seat/getOne?id=90",
  { headers: { languagecode: "en" }, signal: AbortSignal.timeout(15000) },
);
assert.ok(response.ok, `Reading published Seat 90 returned HTTP ${response.status}`);
const payload = await response.json();
const published = payload.data ?? payload;
assert.equal(published.name, "PP KRIT BETWEEN MY LIPS");
assert.equal(published.zoning.length, source.zoneCount);

const active = (item) => !item.ignore && item.status !== "removed";
const originalItems = backup.zones
  .filter((zone) => zone.seat_id === "between-my-lips-2026")
  .flatMap((zone) => zone.zone_data.items.filter(active));
const controllerByTicket = new Map(originalItems.map((item) => [item.name, item]));
const publishedItems = published.zoning.flatMap((zone) => zone.items.filter(active));
const publishedByTicket = new Map(publishedItems.map((item) => [item.name, item]));
assert.equal(controllerByTicket.size, source.seatCount);
assert.equal(publishedItems.length, source.seatCount);
assert.equal(publishedByTicket.size, source.seatCount);

const zones = source.zones.map((zone) => {
  const rect = placements.find(({ area }) => area === zone.area);
  assert.ok(rect, `Missing venue placement for ${zone.area}`);
  const top = Math.min(...zone.items.map((item) => item.sourceRow));
  const bottom = Math.max(...zone.items.map((item) => item.sourceRow));
  const left = Math.min(...zone.items.map((item) => item.sourceColumn));
  const right = Math.max(...zone.items.map((item) => item.sourceColumn));
  return { ...zone, rect, top, left, rows: bottom - top + 1, columns: right - left + 1 };
});
const zonesByArea = new Map(zones.map((zone) => [zone.area, zone]));
const blocks = source.blocks.map((block) => {
  const members = block.areas.map((area) => zonesByArea.get(area));
  assert.ok(members.every(Boolean));
  const x = Math.min(...members.map(({ rect }) => rect.x));
  const y = Math.min(...members.map(({ rect }) => rect.y));
  const right = Math.max(...members.map(({ rect }) => rect.x + rect.w));
  const bottom = Math.max(...members.map(({ rect }) => rect.y + rect.h));
  assert.ok(bottom <= 349 || y >= 411, `Block crosses Runway: ${block.areas.join("/")}`);
  const firstColumn = Math.min(...members.map((zone) => zone.left));
  const lastColumn = Math.max(...members.map((zone) => zone.left + zone.columns - 1));
  const firstRow = Math.min(...members.map((zone) => zone.top));
  const lastRow = Math.max(...members.map((zone) => zone.top + zone.rows - 1));
  return {
    members, x, y, width: right - x, height: bottom - y,
    firstColumn, firstRow, lastRow, rows: lastRow - firstRow + 1,
    columns: lastColumn - firstColumn + 1, reverseRows: bottom <= 349,
  };
});
const scale = Math.max(
  0.5,
  ...blocks.map((block) => 1.03 * Math.max(block.rows / block.height, block.columns / block.width)),
);
const blockByArea = new Map(
  blocks.flatMap((block) => block.members.map((zone) => [zone.area, block])),
);
assert.equal(blockByArea.size, source.zoneCount);
const coordinates = new Set();
const addresses = new Set();
const controllerChannels = new Map();
const patches = zones.flatMap((zone) =>
  zone.items.map((seat) => {
    const block = blockByArea.get(zone.area);
    const publishedItem = publishedByTicket.get(seat.name);
    const planItem = controllerByTicket.get(seat.name);
    assert.ok(publishedItem && planItem, `Missing seat: ${seat.name}`);
    assert.equal(publishedItem.channel, planItem.channel, `RF Channel changed: ${seat.name}`);
    assert.equal(publishedItem.pixelId, planItem.pixelId, `Pixel changed: ${seat.name}`);
    assert.equal(publishedItem.idIndex, (seat.sourceRow - zone.top) * zone.columns + seat.sourceColumn - zone.left, `Seat position changed: ${seat.name}`);
    const match = /^CTRL-(\d{3})$/.exec(planItem.controllerId);
    assert.ok(match, `Missing controller: ${seat.name}`);
    const universe = Number(match[1]);
    const rfChannel = publishedItem.channel;
    const pixel = publishedItem.pixelId;
    assert.ok(Number.isInteger(rfChannel) && rfChannel >= 1 && rfChannel <= 80);
    assert.ok(Number.isInteger(pixel) && pixel >= 1 && pixel <= 170);
    if (controllerChannels.has(universe)) {
      assert.equal(controllerChannels.get(universe), rfChannel);
    }
    controllerChannels.set(universe, rfChannel);

    const column = seat.sourceColumn - block.firstColumn;
    // The master grids run from the runway outward. Their columns read left to right
    // in the venue diagram, including the asymmetric end blocks on both sides.
    const row = block.reverseRows ? block.lastRow - seat.sourceRow : seat.sourceRow - block.firstRow;
    const x = Math.floor(scale * (block.x + (column + 0.5) * block.width / block.columns));
    const y = Math.floor(scale * (block.y + (row + 0.5) * block.height / block.rows));
    const position = `${x}/${y}`;
    const address = `${universe}/${pixel}`;
    assert.ok(!coordinates.has(position), `Overlapping position: ${seat.name}`);
    assert.ok(!addresses.has(address), `Overlapping DMX address: ${seat.name}`);
    coordinates.add(position);
    addresses.add(address);
    return { zone: zone.area, sheet: zone.sheet, cell: seat.sourceCell, name: seat.name, x, y, universe, rfChannel, pixel };
  }),
);
assert.equal(patches.length, source.seatCount);
assert.deepEqual([...controllerChannels.keys()].sort((a, b) => a - b), Array.from({ length: 70 }, (_, i) => i + 1));
const minX = Math.min(...patches.map((seat) => seat.x));
const minY = Math.min(...patches.map((seat) => seat.y));
const matrixX = Math.max(...patches.map((seat) => seat.x)) - minX + 1;
const matrixY = Math.max(...patches.map((seat) => seat.y)) - minY + 1;

const headers = [
  "Product", "Display Name", "Fixture ID", "Position X", "Position Y", "Position Z",
  "DMX Universe", "DMX Channel", "Controller", "RF Channel", "Pixel", "Zone", "Excel Sheet", "Excel Cell",
];
const rows = patches.map((seat, index) => [
  fixture, seat.name.replaceAll(",", "-"), index + 1, seat.x - minX + 1, seat.y - minY + 1, 1,
  seat.universe, (seat.pixel - 1) * 3 + 1, `C${String(seat.universe).padStart(3, "0")}`,
  seat.rfChannel, seat.pixel, seat.zone, seat.sheet, seat.cell,
]);
const csvCell = (value) => {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
await mkdir(output, { recursive: true });
await writeFile(
  resolve(output, "PP-KRIT-BETWEEN-MY-LIPS-MADRIX-Fixtures.csv"),
  [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n",
);
console.log(JSON.stringify({
  output, fixtures: rows.length, zones: zones.length, universes: controllerChannels.size,
  matrix: [matrixX, matrixY, 1], highestDmxSlot: Math.max(...rows.map((row) => row[7] + 2)),
}, null, 2));
