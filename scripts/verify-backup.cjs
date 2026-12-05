// Imports a full-size JSON backup into a disposable database and checks zones and Controller history.
require("dotenv").config();
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { Pool } = require("pg");
const assert = require("node:assert/strict");
const net = require("node:net");
const name = "seat_collab_test_" + crypto.randomBytes(5).toString("hex");
const opts = {
  host: process.env.PG_HOST,
  port: Number(process.env.PG_PORT) || 5432,
  user: process.env.PG_USER,
  password: process.env.PG_PASSWORD,
};
let child, db, admin;
(async () => {
  const backup = JSON.parse(
    fs.readFileSync(
      process.argv[2] || "deliverables/seat-collab-backup-2026-11-24.json",
      "utf8",
    ),
  );
  admin = new Pool({ ...opts, database: "postgres" });
  await admin.query(`CREATE DATABASE "${name}"`);
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  child = spawn(
    path.resolve(
      "backend/target/debug/seat-collab-api" +
        (process.platform === "win32" ? ".exe" : ""),
    ),
    [],
    {
      cwd: path.resolve("."),
      env: {
        ...process.env,
        PORT: String(port),
        PG_DATABASE: name,
        DATABASE_URL: "",
        API_BASE_URL: "http://127.0.0.1:9/api",
        RUST_LOG: "error",
      },
      windowsHide: true,
      stdio: "ignore",
    },
  );
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 300; i++) {
    try {
      if ((await fetch(base + "/api/health")).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert(ready, "Rust server did not start");
  const setup = await fetch(base + "/api/auth/setup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: "backup-verifier",
      password: "backup-verification-only",
    }),
  });
  assert.equal(setup.status, 201);
  const cookie = setup.headers.getSetCookie()[0].split(";")[0];
  async function post(route, data) {
    const r = await fetch(base + route, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(data),
    });
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    return body;
  }
  const info = await post("/api/backups/validate", { backup });
  assert.equal(info.zoneCount, backup.zones.length);
  console.log(`Validated ${info.zoneCount} zones in full-size backup`);
  const result = await post("/api/backups/restore", {
    backup,
    confirm: "RESTORE",
  });
  assert(result.safetyBackupId);
  console.log("Imported into isolated PostgreSQL database");
  db = new Pool({ ...opts, database: name });
  const actual = (await db.query("SELECT * FROM seat_zones ORDER BY id")).rows;
  assert.equal(actual.length, backup.zones.length);
  const expected = new Map(backup.zones.map((z) => [z.id, z]));
  for (const row of actual) {
    const zone = expected.get(row.id);
    assert.deepEqual(row.zone_data, zone.zone_data);
    assert.equal(row.seat_id, zone.seat_id);
    assert.equal(row.area, zone.area);
    assert.equal(row.status, zone.status);
    assert.equal(row.created_by, zone.created_by);
  }
  let controllerCount = 0;
  if (backup.version === 2) {
    assert.equal(info.controllerPlanCount, backup.controllerPlans.length);
    assert.equal(
      info.controllerRevisionCount,
      backup.controllerRevisions.length,
    );
    for (const source of backup.controllerPlans) {
      const restored = (
        await db.query("SELECT * FROM controller_plans WHERE seat_id=$1", [
          source.seat_id,
        ])
      ).rows[0];
      assert.deepEqual(restored.data, source.data);
      assert(restored.version > source.version);
      controllerCount += Object.keys(source.data.overrides).length;
    }
    for (const source of backup.controllerRevisions) {
      const restored = (
        await db.query("SELECT * FROM controller_plan_revisions WHERE id=$1", [
          source.id,
        ])
      ).rows[0];
      assert(restored, `Missing revision ${source.id}`);
      for (const key of [
        "seat_id",
        "version",
        "data",
        "created_by",
        "action",
        "restored_from",
      ])
        assert.deepEqual(restored[key], source[key], key);
      assert.equal(
        restored.created_at.toISOString(),
        new Date(source.created_at).toISOString(),
      );
    }
    console.log(
      `Verified ${controllerCount} Controller positions/channels and ${backup.controllerRevisions.length} complete historical snapshots`,
    );
  }
  const account = (await db.query("SELECT COUNT(*)::int AS n FROM app_users"))
    .rows[0];
  assert.equal(account.n, 1);
  const audit = (
    await db.query(
      "SELECT COUNT(*)::int AS n FROM audit_logs WHERE action='zone.insert' AND username='backup-verifier'",
    )
  ).rows[0];
  assert.equal(audit.n, backup.zones.length);
  console.log(
    `PASS: all ${actual.length} zones and ${controllerCount} Controllers match; account, audit trail and safety backup retained; no upstream writes`,
  );
})()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (child) {
      child.kill();
      await new Promise((resolve) =>
        child.exitCode !== null ? resolve() : child.once("exit", resolve),
      );
    }
    if (db) await db.end();
    if (admin) {
      if (/^seat_collab_test_[a-f0-9]{10}$/.test(name))
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await admin.end();
    }
  });
