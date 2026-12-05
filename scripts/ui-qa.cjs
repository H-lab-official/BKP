// Disposable UI verification server. Copies zones only; never copies accounts or writes upstream.
require("dotenv").config();
const { Pool } = require("pg");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const path = require("node:path");
const name = "seat_collab_uiqa_" + crypto.randomBytes(5).toString("hex");
const options = {
  host: process.env.PG_HOST,
  port: process.env.PG_PORT,
  user: process.env.PG_USER,
  password: process.env.PG_PASSWORD,
};
let child;
let qa;
let admin;
let closing = false;
async function cleanup() {
  if (closing) return;
  closing = true;
  if (child) {
    child.kill();
    await new Promise((resolve) =>
      child.exitCode !== null ? resolve() : child.once("exit", resolve),
    );
  }
  if (qa) await qa.end();
  if (admin && /^seat_collab_uiqa_[a-f0-9]{10}$/.test(name)) {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
  process.exit(0);
}
process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);
(async () => {
  const source = new Pool({ ...options, database: process.env.PG_DATABASE });
  const rows = (await source.query("SELECT * FROM seat_zones ORDER BY id"))
    .rows;
  await source.end();
  admin = new Pool({ ...options, database: "postgres" });
  await admin.query(`CREATE DATABASE "${name}"`);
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
        PORT: "5185",
        PG_DATABASE: name,
        DATABASE_URL: "",
        API_BASE_URL: "http://127.0.0.1:9/api",
        RUST_LOG: "error",
      },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stderr.on("data", (data) => process.stderr.write(data));
  let ready = false;
  for (let i = 0; i < 300; i++) {
    try {
      if ((await fetch("http://127.0.0.1:5185/api/health")).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!ready) throw Error("QA server did not start");
  qa = new Pool({ ...options, database: name });
  await qa.query(
    "INSERT INTO seat_zones SELECT * FROM json_populate_recordset(NULL::seat_zones,$1::json)",
    [JSON.stringify(rows)],
  );
  await qa.query(
    "SELECT setval(pg_get_serial_sequence('seat_zones','id'),COALESCE(MAX(id),1),true) FROM seat_zones",
  );
  const setup = await fetch("http://127.0.0.1:5185/api/auth/setup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "qa-admin",
      display_name: "QA Admin",
      password: "SeatCollab-qa-2026",
    }),
  });
  if (setup.status !== 201) throw Error("QA setup failed");
  console.log(
    `Disposable UI QA: http://localhost:5185 · copied ${rows.length} zones · database ${name}`,
  );
})().catch(async (error) => {
  console.error(error.message);
  await cleanup();
});
