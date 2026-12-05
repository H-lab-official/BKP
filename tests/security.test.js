const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const request = require("supertest");
require("dotenv").config();
const testDatabase = `seat_collab_test_${crypto.randomBytes(5).toString("hex")}`;
process.env.PG_DATABASE = testDatabase;
process.env.COOKIE_SECURE = "false";
const PG = {
  host: process.env.PG_HOST || "localhost",
  port: Number(process.env.PG_PORT) || 5432,
  user: process.env.PG_USER || "postgres",
  password: process.env.PG_PASSWORD || "",
  database: testDatabase,
};
const { Pool } = require("pg");
const { spawn } = require("node:child_process");
const net = require("node:net");
const http = require("node:http");
const path = require("node:path");
const db = {
  pool: new Pool(PG),
  async getZoneById(id) {
    return (await this.pool.query("SELECT * FROM seat_zones WHERE id=$1", [id]))
      .rows[0];
  },
  async getAllZones() {
    return (await this.pool.query("SELECT * FROM seat_zones ORDER BY id")).rows;
  },
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("Login, permissions, atomic audit, concurrent editing and restore", async (t) => {
  const adminDb = new Pool({ ...PG, database: "postgres" });
  await adminDb.query(`CREATE DATABASE "${testDatabase}"`);
  await adminDb.end();
  const port = await freePort();
  const app = `http://127.0.0.1:${port}`;
  let publishCalls = 0;
  let emptyCreates = 0;
  let createdSeat = null;
  let upstreamReads = 0;
  let seat90 = {
    model: { ID: 90 },
    name: "PP KRIT BETWEEN MY LIPS",
    zoning: [],
    maxChannel: 80,
  };
  let seat90Saves = [];
  let persistSeat90 = true;
  const upstream = http.createServer((req, res) => {
    if (req.method === "GET") upstreamReads++;
    res.setHeader("content-type", "application/json");
    if (req.url.startsWith("/api/seat/list"))
      return res.end(
        JSON.stringify({
          result: [
            { ID: 6, name: "Mock Seat" },
            ...(createdSeat ? [createdSeat] : []),
          ],
          total: 1,
        }),
      );
    if (
      req.url.startsWith("/api/seat/getOne") &&
      new URL(req.url, "http://localhost").searchParams.get("id") === "90"
    )
      return res.end(JSON.stringify(seat90));
    if (req.url.startsWith("/api/seat/getOne"))
      return res.end(
        JSON.stringify(
          req.url.includes("id=999") && createdSeat
            ? createdSeat
            : {
                model: { ID: 6 },
                name: "Mock Seat",
                zoning: [
                  {
                    model: { ID: 876 },
                    area: "REMOTEONLY",
                    seatId: 6,
                    row: 1,
                    column: 1,
                    isHorizontal: true,
                    items: [
                      {
                        model: { ID: 877 },
                        zoningId: 876,
                        name: "REMOTEONLY,A,1",
                        idIndex: 0,
                        channel: 5,
                        pixelId: 9,
                        ignore: false,
                      },
                    ],
                  },
                ],
                maxChannel: 2,
              },
        ),
      );
    if (req.url === "/api/user/login" && req.method === "POST") {
      req.resume();
      return req.on("end", () => res.end(JSON.stringify({ ok: true })));
    }
    if (req.url === "/api/seat/save" && req.method === "POST") {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const data = JSON.parse(raw);
        if (data.ID === 0) {
          assert.equal(data.zoning.length, 0);
          assert.equal(data.model, null);
          emptyCreates++;
          createdSeat = { ...data, model: { ID: 999 } };
          res.end(JSON.stringify({ ID: 0 }));
        } else if (data.ID === 90) {
          seat90Saves.push(data);
          if (persistSeat90) seat90 = data;
          res.end(JSON.stringify({ success: true }));
        } else {
          publishCalls++;
          res.end(JSON.stringify({ success: true }));
        }
      });
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const mockBase = `http://127.0.0.1:${upstream.address().port}/api`;
  const backend = spawn(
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
        PG_DATABASE: testDatabase,
        DATABASE_URL: "",
        API_BASE_URL: mockBase,
        RUST_LOG: "error",
        UPSTREAM_USERNAME: "mock-user",
        UPSTREAM_PASSWORD: "mock-password",
      },
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    },
  );
  // DATABASE_URL is intentionally removed so the isolated PG_* database is used.
  let backendError = "";
  backend.stderr.on("data", (chunk) => (backendError += chunk.toString()));
  t.after(async () => {
    backend.kill();
    await new Promise((resolve) =>
      backend.exitCode !== null ? resolve() : backend.once("exit", resolve),
    );
    await db.pool.end();
    const adminPool = new Pool({ ...PG, database: "postgres" });
    await adminPool.query(`DROP DATABASE "${testDatabase}" WITH (FORCE)`);
    await adminPool.end();
    await new Promise((resolve) => upstream.close(resolve));
  });
  let ready = false;
  for (let i = 0; i < 300; i++) {
    try {
      if ((await fetch(app + "/api/health")).ok) {
        ready = true;
        break;
      }
    } catch {}
    if (backend.exitCode !== null) break;
    await delay(100);
  }
  assert(ready, backendError || "Rust backend did not start");
  const admin = request.agent(app);
  const editor = request.agent(app);
  const password = "integration-test-password";
  let editorCookie;
  const seed = {
    seat_id: "test-seat",
    area: "TEST",
    created_by: "spoofed",
    zone_data: {
      row: 1,
      column: 2,
      items: [
        { idIndex: 0, name: "A1", status: "free" },
        { idIndex: 1, name: "A2", status: "free" },
      ],
    },
  };
  await t.test("Requires login and rejects cross-origin writes", async () => {
    await request(app).get("/api/zones").expect(401);
    await request(app)
      .post("/api/auth/setup")
      .set("Origin", "https://evil.example")
      .send({})
      .expect(403);
  });
  await t.test(
    "Creates first administrator once; stores only password/session hashes",
    async () => {
      await admin
        .post("/api/auth/setup")
        .send({ username: "admin", password, display_name: "Test Admin" })
        .expect(201);
      await request(app)
        .post("/api/auth/setup")
        .send({ username: "other", password })
        .expect(409);
      const { rows } = await db.pool.query(
        "SELECT password_hash FROM app_users",
      );
      assert.notEqual(rows[0].password_hash, password);
      assert(rows[0].password_hash.startsWith("$argon2id$"));
      assert.equal(
        (await admin.get("/api/auth/me").expect(200)).body.user.role,
        "admin",
      );
    },
  );
  await t.test(
    "Editor cannot administer, restore or read audit; failed login has no credentials in log",
    async () => {
      await admin
        .post("/api/admin/users")
        .send({
          username: "editor",
          password,
          role: "editor",
          display_name: "Editor",
        })
        .expect(201);
      await editor
        .post("/api/auth/login")
        .send({ username: "editor", password: "wrong-password" })
        .expect(401);
      const login = await editor
        .post("/api/auth/login")
        .send({ username: "editor", password })
        .expect(200);
      editorCookie = login.headers["set-cookie"][0].split(";")[0];
      await editor.get("/api/admin/users").expect(403);
      await editor.get("/api/audit").expect(403);
      await editor
        .post("/api/backups/restore")
        .send({ confirm: "RESTORE", backup: {} })
        .expect(403);
      const logs = await db.pool.query("SELECT * FROM audit_logs");
      assert(!JSON.stringify(logs.rows).includes(password));
      assert(!JSON.stringify(logs.rows).includes("wrong-password"));
    },
  );
  let zone;
  let creationId;
  await t.test(
    "Every zone write has authenticated actor and before/after snapshot",
    async () => {
      zone = (await editor.post("/api/zones").send(seed).expect(200)).body;
      assert.equal(zone.created_by, "Editor");
      const { rows } = await db.pool.query(
        "SELECT * FROM audit_logs WHERE action='zone.insert'",
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].username, "editor");
      assert.equal(rows[0].before_data, null);
      assert.equal(rows[0].after_data.zone_data.items.length, 2);
      creationId = rows[0].id;
    },
  );
  await t.test(
    "Concurrent updates reject stale versions and keep the successful history",
    async () => {
      const [a, b] = await Promise.all([
        editor
          .put(`/api/zones/${zone.id}/meta`)
          .send({ baseVersion: zone.version, patch: { title: "edit-a" } }),
        admin
          .put(`/api/zones/${zone.id}/meta`)
          .send({ baseVersion: zone.version, patch: { title: "edit-b" } }),
      ]);
      assert.deepEqual([a.status, b.status].sort(), [200, 409]);
      zone = (a.status === 200 ? a : b).body.zone;
      assert(zone.version > 1);
      const log = await db.pool.query(
        "SELECT * FROM audit_logs WHERE action='zone.update' ORDER BY id DESC LIMIT 1",
      );
      assert.equal(log.rows[0].username, a.status === 200 ? "editor" : "admin");
      assert.equal(log.rows[0].before_data.version, 1);
    },
  );
  await t.test(
    "A failed audit insert rolls back its zone mutation",
    async () => {
      await db.pool.query(
        "ALTER TABLE audit_logs ADD CONSTRAINT test_audit_failure CHECK (username <> 'editor') NOT VALID",
      );
      await editor
        .put(`/api/zones/${zone.id}/meta`)
        .send({ baseVersion: zone.version, patch: { title: "must-not-save" } })
        .expect(500);
      const current = await db.getZoneById(zone.id);
      assert.notEqual(current.zone_data.title, "must-not-save");
      assert.equal(current.version, zone.version);
      await db.pool.query(
        "ALTER TABLE audit_logs DROP CONSTRAINT test_audit_failure",
      );
    },
  );
  let backup;
  let backupId;
  await t.test(
    "Backup download validates after PostgreSQL JSONB key reordering; tampered file rejected",
    async () => {
      backupId = (
        await admin
          .post("/api/backups")
          .send({ label: "test backup" })
          .expect(201)
      ).body.id;
      backup = (
        await admin.get(`/api/backups/${backupId}/download`).expect(200)
      ).body;
      await admin.post("/api/backups/validate").send({ backup }).expect(200);
      const damaged = structuredClone(backup);
      damaged.zones[0].area = "damaged";
      await admin
        .post("/api/backups/restore")
        .send({ confirm: "RESTORE", backup: damaged })
        .expect(400);
      await admin.post("/api/backups/restore").send({ backup }).expect(400);
      await admin
        .post("/api/backups/restore")
        .send({ confirm: "RESTORE" })
        .expect(400);
      assert.equal((await db.getZoneById(zone.id)).area, "TEST");
    },
  );
  await t.test(
    "File restore replaces all zones, preserves accounts/history and makes a safety backup",
    async () => {
      await admin
        .post("/api/zones")
        .send({ ...seed, area: "EXTRA" })
        .expect(200);
      const beforeLogs = await db.pool.query(
        "SELECT COUNT(*)::int AS count FROM audit_logs",
      );
      const result = await admin
        .post("/api/backups/restore")
        .send({ confirm: "RESTORE", backup })
        .expect(200);
      assert(result.body.safetyBackupId);
      const safety = await admin
        .get(`/api/backups/${result.body.safetyBackupId}/download`)
        .expect(200);
      assert.equal(safety.body.zones.length, 2);
      const zones = await db.getAllZones();
      assert.equal(zones.length, 1);
      assert(zones[0].version > zone.version);
      const afterLogs = await db.pool.query(
        "SELECT COUNT(*)::int AS count FROM audit_logs",
      );
      assert(afterLogs.rows[0].count > beforeLogs.rows[0].count);
      await editor.get("/api/auth/me").expect(200);
    },
  );
  await t.test(
    "History restore can undo an insertion and recover a deleted zone",
    async () => {
      const previousVersion = (await db.getZoneById(zone.id)).version;
      await admin
        .post(`/api/audit/${creationId}/restore`)
        .send({ side: "before", confirm: "RESTORE" })
        .expect(200);
      assert.equal((await db.getAllZones()).length, 0);
      await admin
        .post(`/api/audit/${creationId}/restore`)
        .send({ side: "after", confirm: "RESTORE" })
        .expect(200);
      assert.equal((await db.getAllZones()).length, 1);
      const recovered = await db.getZoneById(zone.id);
      assert(
        recovered.version > previousVersion,
        "restore must not rewind a version after an empty workspace",
      );
      await editor
        .put(`/api/zones/${zone.id}/meta`)
        .send({ baseVersion: previousVersion, patch: { title: "stale-write" } })
        .expect(409);
      await admin
        .post(`/api/backups/${backupId}/restore`)
        .send({ confirm: "RESTORE" })
        .expect(200);
    },
  );
  await t.test(
    "Seat locks enforce authenticated ownership and prevent another editor from writing",
    async () => {
      const abort = new AbortController();
      const response = await fetch(
        app + "/api/events?seat_id=test-seat&user=spoofed",
        { headers: { Cookie: editorCookie }, signal: abort.signal },
      );
      assert.equal(response.status, 200);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let received = "",
        hello;
      while (!hello) {
        const chunk = await reader.read();
        received += decoder.decode(chunk.value);
        const match = /event: hello\r?\ndata: ([^\n]+)/.exec(received);
        if (match) hello = JSON.parse(match[1]);
      }
      assert.equal(
        hello.users.find((u) => u.clientId === hello.clientId).user,
        "Editor",
      );
      await editor
        .post("/api/locks")
        .send({
          seatId: "test-seat",
          area: "TEST",
          itemKey: "0",
          clientId: hello.clientId,
          user: "spoofed",
        })
        .expect(200);
      await admin
        .post("/api/locks")
        .send({
          seatId: "test-seat",
          area: "TEST",
          itemKey: "0",
          clientId: hello.clientId,
        })
        .expect(403);
      let current = await db.getZoneById(zone.id);
      await admin
        .post(`/api/zones/${zone.id}/items`)
        .send({
          baseVersion: current.version,
          updates: [{ itemKey: "0", patch: { name: "blocked" } }],
        })
        .expect(409);
      const changed = await editor
        .post(`/api/zones/${zone.id}/items`)
        .send({
          baseVersion: current.version,
          updates: [{ itemKey: "0", patch: { name: "owner-write" } }],
        })
        .expect(200);
      assert.equal(changed.body.zone.zone_data.items[0].name, "owner-write");
      await editor
        .delete("/api/locks")
        .send({
          seatId: "test-seat",
          area: "TEST",
          itemKey: "0",
          clientId: hello.clientId,
        })
        .expect(200);
      abort.abort();
      await reader.cancel().catch(() => {});
    },
  );
  await t.test(
    "Imported global item indices keep positions, names and channel boundaries",
    async () => {
      const created = await admin
        .post("/api/zones")
        .send({
          seat_id: "6",
          area: "OFFSET",
          zone_data: {
            row: 1,
            column: 2,
            items: [
              { idIndex: 52, name: "first", seatNo: 11 },
              { idIndex: 53, name: "second", seatNo: 12 },
            ],
          },
        })
        .expect(200);
      let current = created.body;
      const labeled = await admin
        .post("/api/numbering/labels")
        .send({
          zoneId: current.id,
          baseVersion: current.version,
          config: {
            labelPattern: "{area},{row},{col}",
            rowStart: "A",
            colStart: "1",
          },
        })
        .expect(200);
      current = labeled.body.zone;
      assert.deepEqual(
        current.zone_data.items.map((i) => i.name),
        ["OFFSET,A,1", "OFFSET,A,2"],
      );
      const assigned = await admin
        .post(`/api/zones/${current.id}/assign-channels`)
        .send({
          baseVersion: current.version,
          channels: [
            { name: 1, min: 170, max: 170 },
            { name: 2, min: 1, max: 170 },
          ],
        })
        .expect(200);
      current = assigned.body.zone;
      assert.deepEqual(
        current.zone_data.items.map((i) => [i.channel, i.pixelId]),
        [
          [1, 170],
          [2, 1],
        ],
      );
      const regen = await admin
        .post(`/api/zones/${current.id}/regenerate`)
        .send({ baseVersion: current.version, row: 1, column: 3, config: {} })
        .expect(200);
      current = regen.body.zone;
      assert.equal(current.zone_data.items[0].seatNo, 11);
      assert.equal(current.zone_data.items[1].seatNo, 12);
      assert.equal(current.zone_data.items.length, 3);
    },
  );
  await t.test(
    "Controller plans are shared, versioned, audited, restoreable and isolated from seat pixels",
    async () => {
      const fixture = JSON.parse(
        require("node:fs").readFileSync(
          "frontend/src/data/controller-plan.json",
          "utf8",
        ),
      );
      const route = "/api/controller-plans/" + fixture.taskId;
      const data = {
        templateVersion: fixture.createdAt,
        nearRadius: 200,
        overrides: Object.fromEntries(
          fixture.controllers.map((c) => [
            c.id,
            { channel: c.channel, position: c.position },
          ]),
        ),
      };
      const seatBefore = await db.getAllZones();
      await request(app).get(route).expect(401);
      assert.equal((await admin.get(route).expect(200)).body.plan, null);
      await admin
        .put(route)
        .send({ baseVersion: 0, data: { ...data, overrides: {} } })
        .expect(400);
      const v1 = (
        await admin
          .put(route)
          .send({ baseVersion: 0, data, username: "spoofed" })
          .expect(200)
      ).body.plan;
      assert.equal(v1.version, 1);
      assert.equal(v1.updated_by, "admin");
      const sharedData = (await editor.get(route).expect(200)).body.plan.data
        .overrides;
      for (const id of Object.keys(data.overrides))
        assert.deepEqual(sharedData[id], data.overrides[id], id);
      const dataA = structuredClone(data),
        dataB = structuredClone(data);
      dataA.overrides["CTRL-001"] = {
        channel: 72,
        position: { x: 500, y: 500 },
      };
      dataB.overrides["CTRL-001"] = {
        channel: 1,
        position: { x: 600, y: 600 },
      };
      const races = await Promise.all([
        admin.put(route).send({ baseVersion: 1, data: dataA }),
        editor.put(route).send({ baseVersion: 1, data: dataB }),
      ]);
      assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
      let history = (await editor.get(route + "/history").expect(200)).body
        .revisions;
      assert.deepEqual(
        history.map((r) => r.version),
        [2, 1],
      );
      const first = history.find((r) => r.version === 1);
      assert.deepEqual(
        (await editor.get(route + "/history/" + first.id).expect(200)).body
          .revision.data,
        v1.data,
      );
      await editor
        .post(route + "/history/" + first.id + "/restore")
        .send({ baseVersion: 2, confirm: "RESTORE" })
        .expect(403);
      await admin
        .post(route + "/history/" + first.id + "/restore")
        .send({ baseVersion: 1, confirm: "RESTORE" })
        .expect(409);
      const restored = (
        await admin
          .post(route + "/history/" + first.id + "/restore")
          .send({ baseVersion: 2, confirm: "RESTORE" })
          .expect(200)
      ).body.plan;
      assert.equal(restored.version, 3);
      assert.deepEqual(restored.data, v1.data);
      history = (await admin.get(route + "/history").expect(200)).body
        .revisions;
      assert.deepEqual(
        history.map((r) => r.version),
        [3, 2, 1],
      );
      assert.equal(history[0].restored_from, first.id);
      const bad = structuredClone(data);
      bad.overrides["CTRL-001"].channel = 81;
      await admin.put(route).send({ baseVersion: 3, data: bad }).expect(400);
      await db.pool.query(
        "CREATE FUNCTION reject_controller_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='controller_plan.save' THEN RAISE EXCEPTION 'test rollback'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_controller_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_controller_audit()",
      );
      try {
        await admin
          .put(route)
          .send({ baseVersion: 3, data: dataA })
          .expect(500);
      } finally {
        await db.pool.query(
          "DROP TRIGGER reject_controller_audit ON audit_logs; DROP FUNCTION reject_controller_audit()",
        );
      }
      assert.equal((await admin.get(route).expect(200)).body.plan.version, 3);
      assert.equal(
        (await admin.get(route + "/history").expect(200)).body.revisions.length,
        3,
      );
      const auditRows = (
        await db.pool.query(
          "SELECT * FROM audit_logs WHERE action IN ('controller_plan.save','controller_plan.restore') ORDER BY id",
        )
      ).rows;
      assert.equal(auditRows.length, 3);
      assert.equal(auditRows[0].before_data, null);
      assert.equal(auditRows[1].before_data.version, 1);
      assert.equal(auditRows[2].after_data.version, 3);
      assert.deepEqual(await db.getAllZones(), seatBefore);
    },
  );
  await t.test(
    "V2 backups round-trip all Controller positions, channels and history, with atomic safety backup and legacy compatibility",
    async () => {
      const route = "/api/controller-plans/between-my-lips-2026";
      const original = (await admin.get(route).expect(200)).body.plan;
      const originalRows = (
        await db.pool.query(
          "SELECT * FROM controller_plan_revisions ORDER BY version",
        )
      ).rows;
      const id = (
        await admin
          .post("/api/backups")
          .send({ label: "controllers included" })
          .expect(201)
      ).body.id;
      const file = (await admin.get(`/api/backups/${id}/download`).expect(200))
        .body;
      assert.equal(file.version, 2);
      assert.equal(file.controllerPlans.length, 1);
      assert.equal(file.controllerRevisions.length, 3);
      assert.deepEqual(file.controllerPlans[0].data, original.data);
      const info = (
        await admin
          .post("/api/backups/validate")
          .send({ backup: file })
          .expect(200)
      ).body;
      assert.equal(info.controllerCount, 70);
      assert.equal(info.controllerRevisionCount, 3);
      await request(app)
        .post("/api/backups/preview")
        .send({ backup: file })
        .expect(401);
      await editor.post(`/api/backups/${id}/preview`).send({}).expect(403);
      await admin.post("/api/backups/preview").send({ backup: {} }).expect(400);
      const unchangedPreview = (
        await admin.post(`/api/backups/${id}/preview`).send({}).expect(200)
      ).body;
      assert.equal(unchangedPreview.changedCount, 0);
      assert.equal(unchangedPreview.unchangedCount, 70);
      assert.equal(unchangedPreview.controllers.length, 70);
      assert.deepEqual(
        (await admin.get(route)).body.plan,
        original,
        "preview must not mutate plans",
      );
      await editor
        .post("/api/backups/restore")
        .send({ backup: file, confirm: "RESTORE" })
        .expect(403);
      const sorted = (value) =>
        Array.isArray(value)
          ? value.map(sorted)
          : value && typeof value === "object"
            ? Object.fromEntries(
                Object.keys(value)
                  .sort()
                  .map((key) => [key, sorted(value[key])]),
              )
            : value;
      const checksum = (file) =>
        crypto
          .createHash("sha256")
          .update(
            JSON.stringify(
              sorted(
                file.version === 2
                  ? {
                      zones: file.zones,
                      controllerPlans: file.controllerPlans,
                      controllerRevisions: file.controllerRevisions,
                      controllerTemplate: file.controllerTemplate,
                    }
                  : file.zones,
              ),
            ),
          )
          .digest("hex");
      const damaged = structuredClone(file);
      damaged.controllerPlans[0].data.overrides["CTRL-001"].channel = 81;
      await admin
        .post("/api/backups/validate")
        .send({ backup: damaged })
        .expect(400);
      damaged.checksum = checksum(damaged);
      await admin
        .post("/api/backups/validate")
        .send({ backup: damaged })
        .expect(400);
      const brokenHistory = structuredClone(file);
      brokenHistory.controllerRevisions[2].restored_from = crypto.randomUUID();
      brokenHistory.checksum = checksum(brokenHistory);
      await admin
        .post("/api/backups/validate")
        .send({ backup: brokenHistory })
        .expect(400);
      const changed = structuredClone(original.data);
      changed.overrides["CTRL-001"] = {
        channel: 72,
        position: { x: 901.125, y: 601.625 },
      };
      await admin
        .put(route)
        .send({ baseVersion: 3, data: changed })
        .expect(200);
      const beforeZones = await db.getAllZones();
      const backupsBefore = (
        await db.pool.query("SELECT COUNT(*)::int n FROM app_backups")
      ).rows[0].n;
      await admin
        .post("/api/backups/restore")
        .send({
          backup: file,
          confirm: "RESTORE",
          previewToken: unchangedPreview.previewToken,
        })
        .expect(409);
      assert.deepEqual(await db.getAllZones(), beforeZones);
      const diff = (
        await admin
          .post("/api/backups/preview")
          .send({ backup: file })
          .expect(200)
      ).body;
      assert.equal(diff.changedCount, 1);
      assert.equal(diff.channelChangedCount, 1);
      assert.equal(diff.positionChangedCount, 1);
      assert.equal(diff.unchangedCount, 69);
      const change = diff.controllers.find((c) => c.changed);
      assert.equal(change.id, "CTRL-001");
      assert.deepEqual(change.before, changed.overrides["CTRL-001"]);
      assert.deepEqual(change.after, original.data.overrides["CTRL-001"]);
      const savedDiff = (
        await admin.post(`/api/backups/${id}/preview`).send({}).expect(200)
      ).body;
      assert.deepEqual(savedDiff, diff);
      await db.pool.query(
        "CREATE FUNCTION reject_backup_restore() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='controller_plan.restore' THEN RAISE EXCEPTION 'test rollback'; END IF; RETURN NEW; END $$; CREATE TRIGGER reject_backup_restore BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION reject_backup_restore()",
      );
      try {
        await admin
          .post("/api/backups/restore")
          .send({ backup: file, confirm: "RESTORE" })
          .expect(500);
      } finally {
        await db.pool.query(
          "DROP TRIGGER reject_backup_restore ON audit_logs; DROP FUNCTION reject_backup_restore()",
        );
      }
      assert.deepEqual(await db.getAllZones(), beforeZones);
      assert.equal((await admin.get(route)).body.plan.version, 4);
      assert.equal(
        (await db.pool.query("SELECT COUNT(*)::int n FROM app_backups")).rows[0]
          .n,
        backupsBefore,
      );
      const restored = (
        await admin
          .post(`/api/backups/${id}/restore`)
          .send({ confirm: "RESTORE", previewToken: diff.previewToken })
          .expect(200)
      ).body;
      const safety = (
        await admin
          .get(`/api/backups/${restored.safetyBackupId}/download`)
          .expect(200)
      ).body;
      assert.deepEqual(safety.controllerPlans[0].data, changed);
      assert.equal(safety.controllerRevisions.length, 4);
      const current = (await editor.get(route).expect(200)).body.plan;
      assert.equal(current.version, 5);
      assert.deepEqual(current.data, original.data);
      assert.equal(
        (await editor.get(route + "/history")).body.revisions.length,
        5,
      );
      for (const row of originalRows) {
        const imported = (
          await db.pool.query(
            "SELECT * FROM controller_plan_revisions WHERE id=$1",
            [row.id],
          )
        ).rows[0];
        assert.deepEqual(imported, row);
      }
      await admin
        .put(route)
        .send({ baseVersion: 4, data: changed })
        .expect(409);
      const legacy = {
        format: file.format,
        version: 1,
        scope: "all-seat-zones",
        zones: file.zones,
        createdAt: file.createdAt,
      };
      legacy.checksum = checksum(legacy);
      const legacyPreview = (
        await admin
          .post("/api/backups/preview")
          .send({ backup: legacy })
          .expect(200)
      ).body;
      assert.equal(legacyPreview.hasControllers, false);
      assert.equal(legacyPreview.controllers.length, 0);
      assert.equal(legacyPreview.keptPlanCount, 1);
      await admin
        .post("/api/backups/restore")
        .send({ backup: legacy, confirm: "RESTORE" })
        .expect(200);
      assert.deepEqual((await admin.get(route)).body.plan, current);
      // Simulate recovery onto a fresh installation inside this disposable database.
      await db.pool.query(
        "TRUNCATE controller_plan_revisions,controller_plans",
      );
      const addedPreview = (
        await admin
          .post("/api/backups/preview")
          .send({ backup: file })
          .expect(200)
      ).body;
      assert.equal(addedPreview.addedCount, 70);
      assert.equal(addedPreview.changedCount, 70);
      assert(
        addedPreview.controllers.every((c) => c.before === null && c.added),
      );
      await admin
        .post("/api/backups/restore")
        .send({ backup: file, confirm: "RESTORE" })
        .expect(200);
      const recovered = (await admin.get(route)).body.plan;
      assert.deepEqual(recovered.data, original.data);
      assert.equal(recovered.version, 4);
      for (const row of originalRows)
        assert.deepEqual(
          (
            await db.pool.query(
              "SELECT * FROM controller_plan_revisions WHERE id=$1",
              [row.id],
            )
          ).rows[0],
          row,
        );
      // A different installation can have conflicting IDs and versions. Keep both
      // histories and update restored_from references to the imported parent.
      const collision = structuredClone(file);
      collision.controllerRevisions[0].created_by = "other-installation";
      collision.checksum = checksum(collision);
      await admin
        .post("/api/backups/validate")
        .send({ backup: collision })
        .expect(200);
      await admin
        .post("/api/backups/restore")
        .send({ backup: collision, confirm: "RESTORE" })
        .expect(200);
      const merged = (
        await db.pool.query(
          "SELECT * FROM controller_plan_revisions ORDER BY version",
        )
      ).rows;
      assert.equal(merged.length, 7);
      const importedParent = merged.find(
        (r) => r.created_by === "other-installation",
      );
      assert(importedParent);
      assert.notEqual(importedParent.id, originalRows[0].id);
      const importedRestore = merged.find(
        (r) => r.restored_from === importedParent.id,
      );
      assert(importedRestore);
      assert(importedRestore.version > importedParent.version);
      for (const row of originalRows)
        assert.deepEqual(
          (
            await db.pool.query(
              "SELECT * FROM controller_plan_revisions WHERE id=$1",
              [row.id],
            )
          ).rows[0],
          row,
        );
      const mergedBackupId = (
        await admin
          .post("/api/backups")
          .send({ label: "merged history" })
          .expect(201)
      ).body.id;
      const mergedBackup = (
        await admin.get(`/api/backups/${mergedBackupId}/download`).expect(200)
      ).body;
      await admin
        .post("/api/backups/validate")
        .send({ backup: mergedBackup })
        .expect(200);
      const seatsAfter = await db.getAllZones();
      assert.deepEqual(
        seatsAfter.map((r) => r.zone_data),
        beforeZones.map((r) => r.zone_data),
      );
    },
  );
  await t.test(
    "Upstream connector previews new/copy/existing without publishing; Pixel application is local, complete, versioned and backed up",
    async () => {
      const template = JSON.parse(
        require("node:fs").readFileSync(
          "frontend/src/data/controller-plan.json",
          "utf8",
        ),
      );
      const source = template.taskId;
      const route = "/api/controller-plans/" + source;
      const counts = {};
      for (const c of template.controllers)
        for (const [area, count] of Object.entries(c.zoneLoads))
          counts[area] = (counts[area] || 0) + count;
      for (const [area, count] of Object.entries(counts))
        await admin
          .post("/api/zones")
          .send({
            seat_id: source,
            area,
            zone_data: {
              project: { id: source, name: "BETWEEN MY LIPS", localOnly: true },
              row: 1,
              column: count,
              isHorizontal: true,
              items: Array.from({ length: count }, (_, i) => ({
                idIndex: i,
                pos: i,
                name: `${area},A,${i + 1}`,
                channel: 0,
                pixelId: 0,
                ignore: false,
              })),
            },
          })
          .expect(200);
      const before = await db.getAllZones();
      await request(app).post("/api/upstream/preview").send({}).expect(401);
      const first = (
        await admin
          .post("/api/upstream/preview")
          .send({
            sourceSeatId: source,
            mode: "new",
            name: "New fixture",
            confirm: "PUBLISH",
            dry_run: false,
          })
          .expect(200)
      ).body;
      assert.equal(first.publishAllowed, false);
      assert.equal(first.sentBody.ID, 0);
      assert.equal(first.sentBody.model, null);
      assert.equal(first.sentBody.zoning.length, 59);
      assert.equal(first.sentBody.seatCount, 10178);
      assert.equal(first.pixelPlan.controllers.length, 70);
      assert.equal(publishCalls, 0);
      assert.equal(emptyCreates, 0);
      assert.deepEqual(await db.getAllZones(), before);
      const seen = new Set();
      for (const z of first.sentBody.zoning) {
        assert.equal(z.seatId, 0);
        assert(!z.model);
        const ranges = JSON.parse(z.channelsString);
        assert.equal(ranges.length, z.channelCount);
        for (const i of z.items) {
          assert(i.pixelId >= 1 && i.pixelId <= 170);
          assert(i.channel >= 1 && i.channel <= 80);
          assert(!i.model);
          assert.equal(i.zoningId, 0);
          const key = `${i.channel}/${i.pixelId}`;
          assert(!seen.has(key));
          seen.add(key);
        }
      }
      assert.equal(seen.size, 10178);
      const oldPreview = (
        await editor
          .post("/api/upstream/preview")
          .send({
            sourceSeatId: source,
            mode: "existing",
            targetSeatId: "6",
            model: { ID: 9999 },
            name: "spoof",
          })
          .expect(200)
      ).body;
      assert.equal(oldPreview.sentBody.model.ID, 6);
      assert.equal(oldPreview.sentBody.name, "Mock Seat");
      assert.deepEqual(oldPreview.comparison.removed, ["REMOTEONLY"]);
      await admin
        .post("/api/upstream/preview")
        .send({ sourceSeatId: source, mode: "existing", targetSeatId: "77" })
        .expect(400);
      const copy = (
        await admin
          .post("/api/upstream/preview")
          .send({ mode: "copy", templateSeatId: "6", name: "Copy fixture" })
          .expect(200)
      ).body;
      assert.equal(copy.sentBody.ID, 0);
      assert.equal(copy.sentBody.model, null);
      assert.equal(copy.sentBody.name, "Copy fixture");
      assert.equal(copy.sentBody.zoning[0].items[0].pixelId, 9);
      assert.equal(copy.sentBody.zoning[0].items[0].channel, 5);
      assert.equal(copy.sentBody.zoning[0].items[0].zoningId, 0);
      assert(!copy.sentBody.zoning[0].model);
      assert(!copy.sentBody.zoning[0].items[0].model);
      const plan = (await admin.get(route)).body.plan;
      const duplicate = structuredClone(plan.data);
      duplicate.overrides["CTRL-002"].channel =
        duplicate.overrides["CTRL-001"].channel;
      await admin
        .put(route)
        .send({ baseVersion: plan.version, data: duplicate })
        .expect(200);
      await admin
        .post("/api/upstream/preview")
        .send({ sourceSeatId: source, mode: "new", name: "collision" })
        .expect(409);
      await admin
        .post("/api/controller-pixels/apply")
        .send({
          sourceSeatId: source,
          baseVersions: first.baseVersions,
          controllerVersion: first.pixelPlan.controllerVersion,
        })
        .expect(409);
      assert.deepEqual(await db.getAllZones(), before);
      await admin
        .put(route)
        .send({ baseVersion: plan.version + 1, data: plan.data })
        .expect(200);
      const fresh = (
        await admin
          .post("/api/upstream/preview")
          .send({ sourceSeatId: source, mode: "existing", targetSeatId: "6" })
          .expect(200)
      ).body;
      const applied = (
        await editor
          .post("/api/controller-pixels/apply")
          .send({
            sourceSeatId: source,
            targetSeatId: "6",
            baseVersions: fresh.baseVersions,
            controllerVersion: fresh.pixelPlan.controllerVersion,
          })
          .expect(200)
      ).body;
      assert.equal(applied.seatCount, 10178);
      assert(applied.safetyBackupId);
      assert.equal(publishCalls, 0);
      const after = await db.getAllZones();
      for (const old of before) {
        const row = after.find((r) => r.id === old.id);
        if (old.seat_id !== source) {
          assert.deepEqual(row, old);
          continue;
        }
        assert.equal(row.zone_data.project.upstreamTargetSeatId, "6");
        for (const item of row.zone_data.items)
          assert(item.pixelId > 0 && item.pixelId <= 170);
        assert.deepEqual(
          row.zone_data.items.map((i) => i.name),
          old.zone_data.items.map((i) => i.name),
        );
      }
      const safety = (
        await admin
          .get(`/api/backups/${applied.safetyBackupId}/download`)
          .expect(200)
      ).body;
      assert(
        safety.zones
          .filter((z) => z.seat_id === source)
          .every((z) => z.zone_data.items.every((i) => i.pixelId === 0)),
      );
      await editor
        .post("/api/upstream/targets")
        .send({ name: "New empty", confirm: "CREATE_EMPTY_SEAT" })
        .expect(403);
      await admin
        .post("/api/upstream/targets")
        .send({ name: "New empty" })
        .expect(400);
      const created = (
        await admin
          .post("/api/upstream/targets")
          .send({ name: "New empty", confirm: "CREATE_EMPTY_SEAT" })
          .expect(200)
      ).body;
      assert.equal(created.id, 999);
      assert.equal(emptyCreates, 1);
      assert.equal(publishCalls, 0);
      await admin
        .post("/api/upstream/targets")
        .send({ name: "New empty", confirm: "CREATE_EMPTY_SEAT" })
        .expect(409);
      assert.equal(emptyCreates, 1);
    },
  );
  await t.test(
    "Local projects retain sparse Excel positions and cannot publish upstream",
    async () => {
      const projectId = "between-my-lips-test";
      const zone = await admin
        .post("/api/zones")
        .send({
          seat_id: projectId,
          area: "C1",
          zone_data: {
            project: {
              id: projectId,
              name: "BETWEEN MY LIPS",
              localOnly: true,
            },
            row: 1,
            column: 5,
            rowLabels: ["K"],
            channels: [],
            channelCount: 0,
            items: [
              {
                idIndex: 2,
                pos: 2,
                name: "C1,K,15",
                seatNo: 15,
                channel: 0,
                pixelId: 0,
              },
              {
                idIndex: 4,
                pos: 4,
                name: "C1,K,17",
                seatNo: 17,
                channel: 0,
                pixelId: 0,
              },
            ],
          },
        })
        .expect(200);
      const summary = await admin.get("/api/seats").expect(200);
      assert.equal(
        summary.body.seats.find((s) => s.seat_id === projectId).name,
        "BETWEEN MY LIPS",
      );
      const plan = await admin
        .get(`/api/plan?seat_id=${projectId}`)
        .expect(200);
      assert.deepEqual(
        plan.body.zones[0].zone_data.items,
        zone.body.zone_data.items,
      );
      const edit = await admin
        .post(`/api/zones/${zone.body.id}/items`)
        .send({
          baseVersion: zone.body.version,
          updates: [{ itemKey: 2, patch: { status: "booked" } }],
        })
        .expect(200);
      assert.equal(edit.body.zone.zone_data.items[0].status, "booked");
      assert.deepEqual(
        edit.body.zone.zone_data.items.map((i) => [
          i.pos,
          i.name,
          i.channel,
          i.pixelId,
        ]),
        [
          [2, "C1,K,15", 0, 0],
          [4, "C1,K,17", 0, 0],
        ],
      );
      const readsBefore = upstreamReads,
        writesBefore = publishCalls;
      for (const dry_run of [true, false])
        await admin
          .post("/api/publish")
          .send({ seat_id: projectId, dry_run, confirm: "PUBLISH" })
          .expect(400);
      assert.equal(upstreamReads, readsBefore);
      assert.equal(publishCalls, writesBefore);
    },
  );
  await t.test(
    "Preview never publishes; stale preview is rejected; explicit publish uses a mock upstream only",
    async () => {
      let preview = await admin
        .post("/api/publish")
        .send({ seat_id: "6", dry_run: true })
        .expect(200);
      assert.equal(preview.body.dryRun, true);
      assert.equal(publishCalls, 0);
      const current = (
        await db.pool.query("SELECT * FROM seat_zones WHERE seat_id='6'")
      ).rows[0];
      await admin
        .put(`/api/zones/${current.id}/meta`)
        .send({
          baseVersion: current.version,
          patch: { test: "changed-after-preview" },
        })
        .expect(200);
      await admin
        .post("/api/publish")
        .send({
          seat_id: "6",
          confirm: "PUBLISH",
          baseVersions: preview.body.baseVersions,
        })
        .expect(409);
      assert.equal(publishCalls, 0);
      preview = await admin
        .post("/api/publish")
        .send({ seat_id: "6", dry_run: true })
        .expect(200);
      const published = await admin
        .post("/api/publish")
        .send({
          seat_id: "6",
          confirm: "PUBLISH",
          baseVersions: preview.body.baseVersions,
        })
        .expect(200);
      assert.equal(published.body.success, true);
      assert.equal(publishCalls, 1);
      assert.equal((await db.getZoneById(current.id)).status, "posted");
    },
  );
  await t.test(
    "Seat 90 publish requires a matching preview and verifies the complete remote write",
    async () => {
      const params = {
        mode: "existing",
        sourceSeatId: "between-my-lips-2026",
        targetSeatId: "90",
      };
      const preview = async () =>
        (await admin.post("/api/upstream/preview").send(params).expect(200))
          .body;
      function publishBody(p) {
        return {
          ...params,
          confirm: "PUBLISH",
          previewToken: p.previewToken,
          baseVersions: p.baseVersions,
        };
      }
      const apply = await preview();
      assert.equal(apply.publishAllowed, false);
      await admin
        .post("/api/controller-pixels/apply")
        .send({
          sourceSeatId: params.sourceSeatId,
          targetSeatId: "90",
          controllerVersion: apply.pixelPlan.controllerVersion,
          baseVersions: apply.baseVersions,
        })
        .expect(200);
      const p = await preview();
      assert.equal(p.publishAllowed, true);
      assert.equal(p.sentBody.zoning.length, 59);
      assert.equal(p.sentBody.seatCount, 10178);
      assert.equal(seat90Saves.length, 0);
      await request(app)
        .post("/api/upstream/publish")
        .send(publishBody(p))
        .expect(401);
      await admin
        .post("/api/upstream/publish")
        .send({ ...publishBody(p), confirm: "" })
        .expect(400);
      await admin
        .post("/api/upstream/publish")
        .send({ ...publishBody(p), targetSeatId: "89" })
        .expect(400);
      await editor
        .post("/api/upstream/publish")
        .send(publishBody(p))
        .expect(409);
      seat90.name = "Changed remotely after preview";
      await admin
        .post("/api/upstream/publish")
        .send(publishBody(p))
        .expect(409);
      seat90.name = "PP KRIT BETWEEN MY LIPS";
      const sourceZone = (await db.getAllZones()).find(
        (z) => z.seat_id === params.sourceSeatId,
      );
      await admin
        .put(`/api/zones/${sourceZone.id}/meta`)
        .send({
          baseVersion: sourceZone.version,
          patch: { test: "changed-after-preview" },
        })
        .expect(200);
      await admin
        .post("/api/upstream/publish")
        .send(publishBody(p))
        .expect(409);
      const planEndpoint = "/api/controller-plans/" + params.sourceSeatId;
      const plan = (await admin.get(planEndpoint).expect(200)).body.plan;
      const oldPlanPreview = await preview();
      const changedPlan = structuredClone(plan.data);
      changedPlan.nearRadius = changedPlan.nearRadius === 200 ? 201 : 200;
      await admin
        .put(planEndpoint)
        .send({ baseVersion: plan.version, data: changedPlan })
        .expect(200);
      await admin
        .post("/api/upstream/publish")
        .send(publishBody(oldPlanPreview))
        .expect(409);
      assert.equal(seat90Saves.length, 0);
      const finalPreview = await preview();
      persistSeat90 = false;
      const unverified = (
        await admin
          .post("/api/upstream/publish")
          .send(publishBody(finalPreview))
          .expect(200)
      ).body;
      assert.equal(unverified.success, false);
      assert(unverified.safetyBackupId);
      assert.notEqual((await db.getZoneById(sourceZone.id)).status, "posted");
      persistSeat90 = true;
      const verifiedPreview = await preview();
      const verified = (
        await admin
          .post("/api/upstream/publish")
          .send(publishBody(verifiedPreview))
          .expect(200)
      ).body;
      assert.equal(verified.success, true);
      assert.equal(verified.targetSeatId, "90");
      assert.equal(verified.seatCount, 10178);
      assert.equal(verified.zoneCount, 59);
      assert(verified.safetyBackupId);
      assert.deepEqual(seat90Saves[1], verifiedPreview.sentBody);
      assert.equal((await db.getZoneById(sourceZone.id)).status, "posted");
      await admin
        .post("/api/upstream/publish")
        .send(publishBody(verifiedPreview))
        .expect(409);
      assert.equal(seat90Saves.length, 2);
    },
  );
  await t.test(
    "Disabling an account revokes existing sessions; logout revokes administrator session",
    async () => {
      const { body } = await admin.get("/api/admin/users").expect(200);
      const user = body.users.find((user) => user.username === "editor");
      await admin
        .patch(`/api/admin/users/${user.id}`)
        .send({ active: false })
        .expect(200);
      await editor.get("/api/auth/me").expect(401);
      await editor
        .post("/api/auth/login")
        .send({ username: "editor", password })
        .expect(401);
      await admin.post("/api/auth/logout").send({}).expect(200);
      await admin.get("/api/zones").expect(401);
    },
  );
});
