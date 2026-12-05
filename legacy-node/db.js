const { Pool } = require('pg');
const { PG } = require('./config');   // config โหลด .env ก่อนเสมอ

// บังคับ timezone ของ session เป็น UTC ให้ตรงกับค่าที่ Node ส่งเข้ามา
// (คอลัมน์ TIMESTAMPTZ จะแปลง offset ให้เอง จึงไม่มีปัญหาเวลาเพี้ยน)
const POOL_OPTIONS = { options: '-c timezone=UTC' };

const dbName = PG.database;
const pool = new Pool({
    host: PG.host,
    port: PG.port,
    user: PG.user,
    password: PG.password,
    database: dbName,
    ...POOL_OPTIONS
});
require('./lib/audit-context').install(pool);

// สร้าง database ถ้ายังไม่มี (เชื่อม postgres ก่อน แล้วสร้าง)
async function ensureDatabase() {
    const adminPool = new Pool({
        host: PG.host,
        port: PG.port,
        user: PG.user,
        password: PG.password,
        database: 'postgres',
        ...POOL_OPTIONS
    });
    try {
        const res = await adminPool.query(
            'SELECT 1 FROM pg_database WHERE datname = $1',
            [dbName]
        );
        if (res.rows.length === 0) {
            await adminPool.query(`CREATE DATABASE "${dbName}"`);
            console.log(`[DB] Created database "${dbName}"`);
        }
    } finally {
        await adminPool.end();
    }
}

// Auto-create table on startup (มีแล้วไม่สร้าง)
async function initDB() {
    await ensureDatabase();
    const query = `
        CREATE TABLE IF NOT EXISTS seat_zones (
            id SERIAL PRIMARY KEY,
            seat_id VARCHAR(50) NOT NULL,
            area VARCHAR(50) NOT NULL,
            zone_data JSONB NOT NULL,
            created_by VARCHAR(100) DEFAULT '',
            status VARCHAR(20) DEFAULT 'draft',
            version INTEGER DEFAULT 1,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_seat_zones_seat_id ON seat_zones(seat_id);

        CREATE TABLE IF NOT EXISTS seat_locks (
            id SERIAL PRIMARY KEY,
            seat_id VARCHAR(50) NOT NULL,
            area VARCHAR(50) NOT NULL,
            item_key VARCHAR(64) NOT NULL,
            user_name VARCHAR(100) NOT NULL,
            client_id VARCHAR(64) NOT NULL,
            locked_at TIMESTAMPTZ DEFAULT NOW(),
            expires_at TIMESTAMPTZ NOT NULL,
            UNIQUE (seat_id, area, item_key)
        );
        CREATE INDEX IF NOT EXISTS idx_seat_locks_seat ON seat_locks(seat_id);
    `;
    try {
        await pool.query(query);
        // เพิ่มคอลัมน์ version ให้โซนที่มีอยู่ก่อนหน้านี้
        await pool.query('ALTER TABLE seat_zones ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1');
        // แปลงคอลัมน์เวลาเป็น TIMESTAMPTZ (ตารางเดิมใช้ TIMESTAMP ซึ่งเทียบกับ NOW() แล้วเพี้ยนเวลา)
        // ล้าง lock ที่ค้างอยู่ เพราะค่าเก่าไม่มี timezone จึงอ่านไม่ได้ว่าหมดอายุเมื่อไร
        await pool.query(`
            ALTER TABLE seat_locks ALTER COLUMN expires_at TYPE TIMESTAMPTZ USING expires_at AT TIME ZONE 'UTC';
            ALTER TABLE seat_locks ALTER COLUMN locked_at TYPE TIMESTAMPTZ USING locked_at AT TIME ZONE 'UTC';
            DELETE FROM seat_locks;
        `);
        console.log('[DB] Table seat_zones + seat_locks ready');
        await normalizeChannels();
    } catch (err) {
        console.error('[DB] Init error:', err.message);
        throw err;
    }
}

// ฟิลด์ channels ที่มาจาก API เดิมเป็น .NET Hashtable ("System.Collections.Hashtable")
// อ่านค่า name/min/max ไม่ได้ -> สร้างใหม่จาก channelsString (JSON) ที่ถูกต้อง
async function normalizeChannels() {
    try {
        const rows = await pool.query("SELECT id, zone_data FROM seat_zones WHERE zone_data ? 'channelsString'");
        let fixed = 0;
        for (const r of rows.rows) {
            const zd = r.zone_data || {};
            let parsed = null;
            try { parsed = JSON.parse(zd.channelsString || '[]'); } catch (e) { parsed = null; }
            if (!Array.isArray(parsed)) continue;
            const clean = parsed.filter((c) => c && typeof c === 'object' && c.name != null);
            const cur = Array.isArray(zd.channels)
                ? zd.channels.filter((c) => c && typeof c === 'object' && c.name != null)
                : [];
            if (clean.length && cur.length !== clean.length) {
                await pool.query(
                    "UPDATE seat_zones SET zone_data = jsonb_set(zone_data, '{channels}', $1::jsonb) WHERE id = $2",
                    [JSON.stringify(clean), r.id]
                );
                fixed++;
            }
        }
        if (fixed) console.log(`[DB] ปรับช่วง Channel ให้ถูกต้อง ${fixed} โซน`);
    } catch (e) {
        console.warn('[DB] normalize channels:', e.message);
    }
}

// Get all zones for a seat_id (sorted by tabOrder, then area)
async function getZones(seatId) {
    const res = await pool.query(
        "SELECT * FROM seat_zones WHERE seat_id = $1 ORDER BY COALESCE((zone_data->>'tabOrder')::int, 999) ASC, area ASC",
        [seatId]
    );
    return res.rows;
}

// Get all zones from all seat_ids (for "All Seat ID" view)
async function getAllZones() {
    const res = await pool.query(
        `SELECT * FROM seat_zones
         ORDER BY seat_id ASC, COALESCE((zone_data->>'tabOrder')::int, 999) ASC, area ASC`
    );
    return res.rows;
}

// Copy all zones from source_seat_id to target_seat_id (push Seat A → Seat B)
// NOTE: เพื่อป้องกันข้อมูลหาย โซนที่ Seat B มี area ซ้ำอยู่แล้วจะถูก "ข้าม" (skip) ไม่ overwrite
async function copyZonesToSeat(sourceSeatId, targetSeatId, createdBy, overwrite = false) {
    const sourceZones = await getZones(sourceSeatId);
    // ดึงเฉพาะ area ที่มีอยู่แล้วใน target เพื่อตัดสินใจ skip/overwrite
    const existingRes = await pool.query(
        'SELECT DISTINCT area FROM seat_zones WHERE seat_id = $1',
        [targetSeatId]
    );
    const existingAreas = new Set(
        existingRes.rows.map(r => (r.area || '').toUpperCase())
    );

    let copied = 0;
    let skipped = 0;
    let overwritten = 0;
    const zones = [];

    for (const row of sourceZones) {
        const areaUpper = (row.area || '').toUpperCase();
        if (!areaUpper) {
            skipped++;
            continue;
        }
        if (existingAreas.has(areaUpper)) {
            if (!overwrite) {
                skipped++;
                continue;
            }
            // overwrite: saveZone does upsert
            overwritten++;
        }
        // Strip model IDs so API creates new records for the target seat
        const cleanData = JSON.parse(JSON.stringify(row.zone_data));
        delete cleanData.model;
        cleanData.seatId = parseInt(targetSeatId) || 0;
        if (Array.isArray(cleanData.items)) {
            cleanData.items = cleanData.items.map(item => {
                const { model, zoningId, ...rest } = item;
                return { ...rest, zoningId: 0 };
            });
        }
        const zone = await saveZone(
            targetSeatId,
            areaUpper,
            cleanData,
            createdBy || row.created_by || ''
        );
        zones.push(zone);
        copied++;
    }

    return {
        totalSource: sourceZones.length,
        copied,
        skipped,
        overwritten,
        zones,
    };
}

// Save or update a zone (upsert by seat_id + area)
async function saveZone(seatId, area, zoneData, createdBy) {
    // Check if exists
    const existing = await pool.query(
        'SELECT id FROM seat_zones WHERE seat_id = $1 AND area = $2',
        [seatId, area.toUpperCase()]
    );

    if (existing.rows.length > 0) {
        const res = await pool.query(
            `UPDATE seat_zones
             SET zone_data = $1, created_by = $2, status = 'draft', updated_at = NOW()
             WHERE seat_id = $3 AND area = $4
             RETURNING *`,
            [JSON.stringify(zoneData), createdBy, seatId, area.toUpperCase()]
        );
        return res.rows[0];
    } else {
        // Insert
        const res = await pool.query(
            `INSERT INTO seat_zones (seat_id, area, zone_data, created_by)
             VALUES ($1, $2, $3, $4)
             RETURNING *`,
            [seatId, area.toUpperCase(), JSON.stringify(zoneData), createdBy]
        );
        return res.rows[0];
    }
}

// Update zone status
async function updateStatus(id, status) {
    const res = await pool.query(
        'UPDATE seat_zones SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
        [status, id]
    );
    return res.rows[0];
}

// Delete a zone
async function deleteZone(id) {
    await pool.query('DELETE FROM seat_zones WHERE id = $1', [id]);
}

// Get all "ready" zones for publishing
async function getReadyZones(seatId) {
    const res = await pool.query(
        "SELECT * FROM seat_zones WHERE seat_id = $1 AND status = 'ready' ORDER BY area ASC",
        [seatId]
    );
    return res.rows;
}

// Mark all published
async function markPublished(seatId) {
    await pool.query(
        "UPDATE seat_zones SET status = 'posted', updated_at = NOW() WHERE seat_id = $1 AND status = 'ready'",
        [seatId]
    );
}

// Mark ALL zones as posted (used after publishing all zones)
async function markAllPublished(seatId) {
    await pool.query(
        "UPDATE seat_zones SET status = 'posted', updated_at = NOW() WHERE seat_id = $1",
        [seatId]
    );
}

// Update tabOrder in zone_data for all zones of a seat_id
async function updateZoneOrders(seatId, orders) {
    for (const { area, tabOrder } of orders) {
        await pool.query(
            `UPDATE seat_zones
             SET zone_data = jsonb_set(zone_data, '{tabOrder}', $1::jsonb), updated_at = NOW()
             WHERE seat_id = $2 AND area = $3`,
            [JSON.stringify(tabOrder), seatId, area.toUpperCase()]
        );
    }
}

// ============================================================
// Collaboration: zone version, bulk item edit, locks
// ============================================================

// ดึงโซนเดียวตาม id (พร้อม version)
async function getZoneById(id) {
    const res = await pool.query('SELECT * FROM seat_zones WHERE id = $1', [id]);
    return res.rows[0] || null;
}

// ดึงทุกโซนของ seat พร้อม version
async function getZonesWithVersion(seatId) {
    const res = await pool.query(
        `SELECT id, seat_id, area, zone_data, status, version, updated_at
         FROM seat_zones WHERE seat_id = $1
         ORDER BY COALESCE((zone_data->>'tabOrder')::int, 999) ASC, area ASC`,
        [seatId]
    );
    return res.rows;
}

// อัปเดต item หลายตัวในโซนเดียว (optimistic locking)
// updates: [{ itemKey, patch: { label?, seatNo?, status?, channel?, pixelId?, ignore? } }]
// คืน { ok, conflict, version, zone }
async function updateZoneItems(zoneId, baseVersion, updates) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const cur = await client.query('SELECT * FROM seat_zones WHERE id = $1 FOR UPDATE', [zoneId]);
        if (cur.rows.length === 0) {
            await client.query('ROLLBACK');
            return { ok: false, error: 'zone not found' };
        }
        const zone = cur.rows[0];
        const version = parseInt(zone.version) || 1;
        if (baseVersion != null && parseInt(baseVersion) !== version) {
            await client.query('ROLLBACK');
            return { ok: false, conflict: true, version, zone };
        }

        const data = JSON.parse(JSON.stringify(zone.zone_data || {}));
        const items = Array.isArray(data.items) ? data.items : [];
        const byKey = new Map();
        items.forEach((it, idx) => {
            byKey.set(String(it.idIndex ?? idx), it);
            if (it.name) byKey.set(`name:${it.name}`, it);
        });

        let changed = 0;
        for (const u of updates || []) {
            const key = String(u.itemKey);
            const item = byKey.get(key) || byKey.get(`name:${key}`);
            if (!item) continue;
            const p = u.patch || {};
            if (p.label !== undefined && p.label !== null) item.name = String(p.label);
            if (p.seatNo !== undefined) {
                const n = parseInt(p.seatNo);
                item.seatNo = Number.isFinite(n) ? n : null;
            }
            if (p.status !== undefined && p.status !== null) {
                const st = String(p.status);
                item.status = st;
                if (st === 'removed') item.ignore = true;
                else if (st === 'free' || st === 'booked') item.ignore = false;
            }
            if (p.ignore !== undefined) item.ignore = !!p.ignore;
            if (p.channel !== undefined) item.channel = parseInt(p.channel) || 0;
            if (p.pixelId !== undefined) item.pixelId = parseInt(p.pixelId) || 0;
            if (p.name !== undefined) item.name = String(p.name);
            changed++;
        }

        const res = await client.query(
            `UPDATE seat_zones SET zone_data = $1::jsonb, version = version + 1, updated_at = NOW()
             WHERE id = $2 RETURNING id, seat_id, area, zone_data, status, version, updated_at`,
            [JSON.stringify(data), zoneId]
        );
        await client.query('COMMIT');
        return { ok: true, changed, version: (parseInt(res.rows[0].version) || 1), zone: res.rows[0] };
    } catch (e) {
        try { await client.query('ROLLBACK'); } catch (_) { }
        throw e;
    } finally {
        client.release();
    }
}

// อัปเดต metadata ของโซน (row/column/ชื่อ format ฯลฯ) แบบ merge
async function updateZoneMeta(zoneId, patch, baseVersion) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const cur = await client.query('SELECT * FROM seat_zones WHERE id = $1 FOR UPDATE', [zoneId]);
        if (cur.rows.length === 0) {
            await client.query('ROLLBACK');
            return { ok: false, error: 'zone not found' };
        }
        const zone = cur.rows[0];
        const version = parseInt(zone.version) || 1;
        if (baseVersion != null && parseInt(baseVersion) !== version) {
            await client.query('ROLLBACK');
            return { ok: false, conflict: true, version, zone };
        }
        const data = Object.assign(JSON.parse(JSON.stringify(zone.zone_data || {})), patch || {});
        const res = await client.query(
            `UPDATE seat_zones SET zone_data = $1::jsonb, version = version + 1, updated_at = NOW()
             WHERE id = $2 RETURNING id, seat_id, area, zone_data, status, version, updated_at`,
            [JSON.stringify(data), zoneId]
        );
        await client.query('COMMIT');
        return { ok: true, version: (parseInt(res.rows[0].version) || 1), zone: res.rows[0] };
    } catch (e) {
        try { await client.query('ROLLBACK'); } catch (_) { }
        throw e;
    } finally {
        client.release();
    }
}

// ---------------- Locks ----------------
// itemKey = idIndex ของที่นั่งในโซน (หรือ 'meta' สำหรับตั้งค่าระดับโซน)
async function acquireLock(seatId, area, itemKey, userName, clientId, ttlSeconds = 45) {
    const expires = new Date(Date.now() + (ttlSeconds || 45) * 1000);
    const res = await pool.query(
        `INSERT INTO seat_locks (seat_id, area, item_key, user_name, client_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (seat_id, area, item_key) DO UPDATE
           SET user_name = EXCLUDED.user_name,
               client_id = EXCLUDED.client_id,
               locked_at = NOW(),
               expires_at = EXCLUDED.expires_at
         WHERE seat_locks.expires_at < NOW() OR seat_locks.client_id = EXCLUDED.client_id
         RETURNING seat_id, area, item_key, user_name, client_id, expires_at`,
        [seatId, area, itemKey, userName || '', clientId || '', expires]
    );
    if (res.rows.length === 0) {
        // มีคนจัดอยู่ก่อนแล้ว — ดึงข้อมูลเจ้าของ lock มาให้ดู
        const holder = await pool.query(
            'SELECT seat_id, area, item_key, user_name, client_id, expires_at FROM seat_locks WHERE seat_id=$1 AND area=$2 AND item_key=$3',
            [seatId, area, itemKey]
        );
        return { ok: false, holder: holder.rows[0] || null };
    }
    return { ok: true, lock: res.rows[0] };
}

async function releaseLock(seatId, area, itemKey, clientId) {
    // ต้อง cast ให้ชัด ไม่งั้น Postgres หา type ของ $4 ไม่เจอ (ตอน clientId เป็น null)
    const res = await pool.query(
        'DELETE FROM seat_locks WHERE seat_id=$1 AND area=$2 AND item_key=$3 AND ($4::text IS NULL OR client_id=$4) RETURNING seat_id, area, item_key',
        [seatId, area, itemKey, clientId || null]
    );
    return { ok: true, released: res.rows.length };
}

async function releaseLocksByClient(clientId) {
    const res = await pool.query('DELETE FROM seat_locks WHERE client_id=$1 RETURNING seat_id, area, item_key', [clientId]);
    return res.rows;
}

async function getLocks(seatId) {
    await pool.query('DELETE FROM seat_locks WHERE expires_at < NOW()');
    const res = await pool.query(
        'SELECT seat_id, area, item_key, user_name, client_id, expires_at FROM seat_locks WHERE seat_id=$1',
        [seatId]
    );
    return res.rows;
}

async function cleanExpiredLocks() {
    const res = await pool.query('DELETE FROM seat_locks WHERE expires_at < NOW() RETURNING seat_id, area, item_key');
    return res.rows;
}

module.exports = { pool, initDB, getZones, getAllZones, saveZone, copyZonesToSeat, updateStatus, deleteZone, getReadyZones, markPublished, markAllPublished, updateZoneOrders,
    // collaboration
    getZoneById, getZonesWithVersion, updateZoneItems, updateZoneMeta,
    acquireLock, releaseLock, releaseLocksByClient, getLocks, cleanExpiredLocks };
