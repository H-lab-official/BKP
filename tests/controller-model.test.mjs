import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calculateControllerRisks,
  readControllerDraft,
} from "../frontend/src/controller-model.ts";
const controller = (id, channel, x, y) => ({
  id,
  channel,
  position: { x, y },
  devices: 100,
  spare: 70,
  areas: ["A1"],
  zoneLoads: { A1: 100 },
  blockAreas: ["A1"],
});
test("Channel separation 10 is accepted; separation 9 and equal channels are risks only inside the chosen radius", () => {
  assert.equal(
    calculateControllerRisks(
      [controller("a", 1, 0, 0), controller("b", 11, 100, 0)],
      100,
    ).length,
    0,
  );
  assert.equal(
    calculateControllerRisks(
      [controller("a", 1, 0, 0), controller("b", 10, 100, 0)],
      100,
    ).length,
    1,
  );
  assert.equal(
    calculateControllerRisks(
      [controller("a", 1, 0, 0), controller("b", 1, 101, 0)],
      100,
    ).length,
    0,
  );
});
test("Moving either endpoint or changing its channel immediately changes the risk graph", () => {
  const a = controller("a", 30, 100, 100),
    b = controller("b", 34, 150, 100);
  assert.equal(calculateControllerRisks([a, b], 100).length, 1);
  assert.equal(
    calculateControllerRisks([a, { ...b, position: { x: 400, y: 100 } }], 100)
      .length,
    0,
  );
  assert.equal(
    calculateControllerRisks([a, { ...b, channel: 46 }], 100).length,
    0,
  );
});
test("The distance rule includes diagonals and emits each pair once", () => {
  const risks = calculateControllerRisks(
    [controller("a", 30, 0, 0), controller("b", 34, 30, 40)],
    50,
  );
  assert.deepEqual(risks, [{ a: "a", b: "b", gap: 4, distance: 50 }]);
});
test("Saved draft round trips; malformed, invalid Channel, unknown controller or invalid coordinates fall back safely", () => {
  const good = {
    nearRadius: 200,
    overrides: { a: { channel: 80, position: { x: 300, y: 400 } } },
  };
  assert.deepEqual(
    readControllerDraft(JSON.stringify(good), new Set(["a"])),
    good,
  );
  for (const text of [
    "{",
    JSON.stringify({ ...good, nearRadius: 0 }),
    JSON.stringify({
      ...good,
      overrides: { a: { channel: 81, position: { x: 300, y: 400 } } },
    }),
    JSON.stringify({
      ...good,
      overrides: { a: { channel: 1, position: { x: -2, y: 400 } } },
    }),
    JSON.stringify(good),
  ]) {
    const ids =
      text === JSON.stringify(good) ? new Set(["different"]) : new Set(["a"]);
    assert.deepEqual(readControllerDraft(text, ids), {
      nearRadius: 200,
      overrides: {},
    });
  }
});
