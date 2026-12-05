import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { registrationMapData } from "../frontend/src/registration-map-model.ts";

const layout = JSON.parse(
  readFileSync(
    new URL(
      "../frontend/src/data/madrix-registration-layout.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

const record = (area, row, column) => ({
  area,
  row,
  column,
  status: "burned",
  channel: 27,
  pixel: 1,
});

test("the saved MADRIX layout contains each of the 10,178 seats in 59 zones at a distinct point", () => {
  const { zones, width, height, runwayY } = registrationMapData(layout, []);
  assert.equal(zones.size, 59);
  assert.deepEqual([width, height, runwayY], [452, 348, 173.5]);
  const seats = [...zones.values()].flatMap((zone) => zone.seats);
  assert.equal(seats.length, 10178);
  assert.equal(new Set(seats.map(({ pos }) => pos)).size, seats.length);
});

test("registration markers use the saved MADRIX coordinates on both sides of the runway", () => {
  const registrations = [
    record("a1", " A ", "1"),
    record("A1", "N", "1"),
    record("A4", "A", "1"),
    record("A4", "N", "1"),
    record("A4", "N", "999"),
  ];
  const match = registrationMapData(layout, registrations);
  assert.deepEqual(
    registrations.slice(0, 4).map((entry) => {
      const { x, y } = match.seatsByRow.get(entry);
      return [x, y];
    }),
    [
      [93, 203],
      [95, 245],
      [93, 144],
      [95, 102],
    ],
  );
  assert.equal(match.unmappedRows, 1);
});

test("an ambiguous seat or duplicate live record is not assigned a marker", () => {
  const duplicate = record("A1", "A", "1");
  const duplicateRemote = record("A1", "A", "2");
  const match = registrationMapData(
    {
      width: 6,
      height: 9,
      runwayY: 3,
      zones: {
        A1: [
          ["A", 1, 1, 5],
          ["A", 1, 2, 5],
          ["A", 2, 3, 5],
        ],
      },
    },
    [duplicate, duplicateRemote, { ...duplicateRemote }],
  );
  assert.equal(match.seatsByRow.size, 0);
  assert.equal(match.unmappedRows, 3);
});
