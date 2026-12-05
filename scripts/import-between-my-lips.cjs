// Imports the reviewed master plan as a new, local workspace in one transaction.
require("dotenv").config();
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const taskId = "between-my-lips-2026";
const dir = path.resolve("deliverables/plan-review");
const canonical = (value) =>
  value instanceof Date
    ? value.toISOString()
    : Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, canonical(value[key])]),
          )
        : value;
const digest = (value) =>
  crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
const plan = JSON.parse(
  fs.readFileSync(path.join(dir, "between-my-lips-plan.json"), "utf8"),
);
assert.equal(plan.zoneCount, 59);
assert.equal(plan.seatCount, 10178);
assert.ok(plan.summaryReconciliation.every((r) => r.difference === 0));
assert.equal(plan.issues.length, 0);
assert.equal(
  crypto
    .createHash("sha256")
    .update(fs.readFileSync(plan.source))
    .digest("hex"),
  plan.sha256,
);
const project = {
  id: taskId,
  name: "PP KRIT BETWEEN MY LIPS",
  dates: plan.dates,
  venue: plan.venue,
  localOnly: true,
  sourceSha256: plan.sha256,
  channelAssignment: "pending",
};
const prepared = plan.zones.map((zone, index) => {
  const minRow = Math.min(...zone.items.map((i) => i.sourceRow));
  const maxRow = Math.max(...zone.items.map((i) => i.sourceRow));
  const minCol = Math.min(...zone.items.map((i) => i.sourceColumn));
  const maxCol = Math.max(...zone.items.map((i) => i.sourceColumn));
  const row = maxRow - minRow + 1,
    column = maxCol - minCol + 1;
  const labels = Array(row).fill("");
  const items = zone.items.map((item) => {
    const r = item.sourceRow - minRow,
      c = item.sourceColumn - minCol;
    labels[r] = item.rowLabel;
    return {
      idIndex: r * column + c,
      pos: r * column + c,
      name: item.name,
      seatNo: item.seatNumber,
      rowLabel: item.rowLabel,
      status: "free",
      ignore: false,
      channel: 0,
      pixelId: 0,
      sourceCell: item.sourceCell,
      sourceRow: item.sourceRow,
      sourceColumn: item.sourceColumn,
    };
  });
  assert.equal(new Set(items.map((i) => i.pos)).size, items.length);
  assert.equal(items.length, zone.seatCount);
  return {
    area: zone.area,
    zone_data: {
      project,
      area: zone.area,
      row,
      column,
      rowLabels: labels,
      items,
      price: zone.price,
      tabOrder: index,
      seatCount: items.length,
      idCount: 0,
      burnId: 0,
      channels: [],
      channelsString: "[]",
      channelCount: 0,
      isHorizontal: true,
      alignment: "ltr",
      assignAlignment: "ltr",
      rowFormat: "tb_asc",
      colFormat: "lr_asc",
      rowStart: labels[0],
      colStart: String(Math.min(...items.map((i) => i.seatNo))),
      labelPattern: "{area},{row},{col}",
      nameIgnoreMode: "reserve",
      ignoreMode: "skip",
      model: null,
      source: {
        kind: "excel-master-plan",
        fileName: path.basename(plan.source),
        sheet: zone.sheet,
        headerCell: zone.headerCell,
        minRow,
        maxRow,
        minColumn: minCol,
        maxColumn: maxCol,
        sha256: plan.sha256,
      },
      preserveOriginalLabels: true,
    },
  };
});
assert.equal(
  new Set(prepared.flatMap((z) => z.zone_data.items.map((i) => i.name))).size,
  10178,
);
fs.writeFileSync(
  path.join(dir, "between-my-lips-app-zones.json"),
  JSON.stringify({ taskId, project, zones: prepared }, null, 2),
);
if (!process.argv.includes("--apply") && !process.argv.includes("--verify")) {
  console.log(
    JSON.stringify({
      dryRun: true,
      taskId,
      zones: prepared.length,
      seats: 10178,
    }),
  );
  process.exit(0);
}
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
(async () => {
  const db = await pool.connect();
  try {
    if (process.argv.includes("--verify")) {
      const stored = (await db.query("SELECT * FROM seat_zones WHERE seat_id=$1 ORDER BY area", [taskId])).rows;
      assert.equal(stored.length, prepared.length);
      for (const zone of stored) assert.deepEqual(zone.zone_data, prepared.find(z => z.area === zone.area).zone_data);
      const receipt = JSON.parse(fs.readFileSync(path.join(dir, "app-import-receipt.json"), "utf8"));
      const other = (await db.query("SELECT * FROM seat_zones WHERE seat_id<>$1 ORDER BY id", [taskId])).rows;
      assert.equal(digest(other), receipt.existingDataDigest);
      console.log(JSON.stringify({verified: true, zones: stored.length, seats: stored.reduce((n,z)=>n+z.zone_data.items.length,0), originalLabelsAndPositions: true, channelsUnassigned: true, existingWorkspacesUnchanged: true}));
      return;
    }
    await db.query("BEGIN");
    // Freeze zone writes while comparing all existing workspaces and inserting the new one.
    await db.query("LOCK TABLE seat_zones IN SHARE ROW EXCLUSIVE MODE");
    const before = (await db.query("SELECT * FROM seat_zones ORDER BY id"))
      .rows;
    assert.ok(
      !before.some((z) => z.seat_id === taskId),
      "This workspace already exists; refusing to overwrite it.",
    );
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = {
      format: "seat-collab-backup",
      version: 1,
      scope: "all-seat-zones",
      createdAt: new Date().toISOString(),
      zones: before,
      checksum: digest(before),
    };
    const beforeFile = `before-between-my-lips-${stamp}.json`;
    fs.writeFileSync(path.join(dir, beforeFile), JSON.stringify(backup));
    await db.query("SELECT set_config('seat.actor',$1,true)", [
      JSON.stringify({
        username: "system:plan-import",
        action: "import.excel.new-workspace",
        ip: "local",
        requestId: crypto.randomUUID(),
      }),
    ]);
    const inserted = [];
    for (const zone of prepared) {
      inserted.push(
        (
          await db.query(
            "INSERT INTO seat_zones(seat_id,area,zone_data,created_by,status) VALUES($1,$2,$3,$4,'draft') RETURNING *",
            [
              taskId,
              zone.area,
              JSON.stringify(zone.zone_data),
              "system:plan-import",
            ],
          )
        ).rows[0],
      );
    }
    const after = (
      await db.query(
        "SELECT * FROM seat_zones WHERE seat_id <> $1 ORDER BY id",
        [taskId],
      )
    ).rows;
    assert.equal(
      digest(after),
      digest(before),
      "An existing workspace changed",
    );
    for (const zone of inserted) {
      const expected = prepared.find((z) => z.area === zone.area);
      assert.deepEqual(zone.zone_data, expected.zone_data);
    }
    const logs = await db.query(
      "SELECT count(*)::int AS n FROM audit_logs WHERE seat_id=$1 AND action='zone.insert'",
      [taskId],
    );
    assert.equal(logs.rows[0].n, 59);
    await db.query("COMMIT");
    const allZones = [...after, ...inserted].sort((a, b) => a.id - b.id);
    const importedBackup = {
      format: "seat-collab-backup",
      version: 1,
      scope: "all-seat-zones",
      createdAt: new Date().toISOString(),
      zones: allZones,
      checksum: digest(allZones),
    };
    fs.writeFileSync(
      path.join(dir, "between-my-lips-workspace-backup.json"),
      JSON.stringify(importedBackup),
    );
    const receipt = {
      taskId,
      projectName: project.name,
      zones: 59,
      seats: 10178,
      importedAt: new Date().toISOString(),
      unchangedExistingZones: before.length,
      seat90Unchanged: true,
      seat90ZoneCount: before.filter((z) => z.seat_id === "90").length,
      existingDataDigest: digest(before),
      beforeBackup: beforeFile,
      channelPixelAssigned: false,
      auditEntries: 59,
    };
    fs.writeFileSync(
      path.join(dir, "app-import-receipt.json"),
      JSON.stringify(receipt, null, 2),
    );
    console.log(JSON.stringify(receipt));
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
    await pool.end();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
