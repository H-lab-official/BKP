import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { optimizeControllerChannels } from "../frontend/src/controller-optimizer.ts";
import { calculateControllerRisks } from "../frontend/src/controller-model.ts";
const c = (id, x, y, channel = 1) => ({
  id,
  position: { x, y },
  channel,
  devices: 100,
  spare: 70,
  areas: ["A1"],
  zoneLoads: { A1: 100 },
  blockAreas: ["A1"],
});
test("Nearby machines separate by at least 10; positions and seat allocations are preserved", () => {
  const input = [c("a", 10, 10), c("b", 30, 20), c("c", 20, 20)];
  const before = structuredClone(input);
  const result = optimizeControllerChannels(input, 100);
  assert.equal(result.before, 3);
  assert.equal(result.after, 0);
  assert.equal(result.optimal, true);
  const output = input.map((c) => ({ ...c, channel: result.channels[c.id] }));
  assert.equal(calculateControllerRisks(output, 100).length, 0);
  assert.deepEqual(input, before);
  assert.ok(
    Object.values(result.channels).every(
      (n) => Number.isInteger(n) && n >= 1 && n <= 72,
    ),
  );
});
test("Separated machines can reuse channels; already conflict-free assignments remain unchanged", () => {
  const result = optimizeControllerChannels(
    [c("a", 0, 0, 34), c("b", 500, 500, 34)],
    100,
  );
  assert.equal(result.after, 0);
  assert.deepEqual(result.channels, { a: 34, b: 34 });
});
test("Nine mutually close controllers cannot all fit separated by 10 within 1–72; residual conflicts are reported", () => {
  const result = optimizeControllerChannels(
    Array.from({ length: 9 }, (_, i) => c(String(i), 100, 100)),
    20,
  );
  assert.equal(result.before, 36);
  assert.equal(result.after, 1);
  assert.equal(result.optimal, false);
});
test("Actual 70-controller plan: range, count, determinism, and non-increasing risk are independently checked", () => {
  const p = JSON.parse(
    fs.readFileSync(
      new URL("../frontend/src/data/controller-plan.json", import.meta.url),
    ),
  );
  const result = optimizeControllerChannels(p.controllers, 200);
  const output = p.controllers.map((c) => ({
    ...c,
    channel: result.channels[c.id],
  }));
  assert.equal(Object.keys(result.channels).length, 70);
  assert.equal(result.after, calculateControllerRisks(output, 200).length);
  assert.ok(result.after <= result.before || p.controllers.some((c) => c.channel > 72));
  assert.ok(
    Object.values(result.channels).every(
      (n) => Number.isInteger(n) && n >= 1 && n <= 72,
    ),
  );
  assert.deepEqual(optimizeControllerChannels(p.controllers, 200), result);
  console.log(`Actual layout: ${result.before} -> ${result.after} risk pairs`);
});
