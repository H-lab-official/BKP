const crypto = require('node:crypto');
const { pool } = require('../db');
const FORMAT = 'seat-collab-backup';
function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
        if (value instanceof Date) return value.toISOString();
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
    }
    return value;
}
const checksum = zones => crypto.createHash('sha256').update(JSON.stringify(canonical(zones))).digest('hex');
function makeBackup(zones) {
    return { format: FORMAT, version: 1, createdAt: new Date().toISOString(),
        scope: 'all-seat-zones', zones, checksum: checksum(zones) };
}
function invalid(message) {
    const error = new Error(message);
    error.status = 400;
    throw error;
}
function validateBackup(data) {
    if (!data || data.format !== FORMAT || data.version !== 1 || data.scope !== 'all-seat-zones' ||
        !Array.isArray(data.zones) || data.zones.length > 100000) invalid('รูปแบบไฟล์สำรองไม่ถูกต้อง');
    if (typeof data.checksum !== 'string' || data.checksum !== checksum(data.zones)) invalid('Checksum ไม่ตรง ไฟล์อาจไม่ครบหรือถูกแก้ไข');
    const ids = new Set();
    const keys = new Set();
    for (const zone of data.zones) {
        if (!zone || !Number.isSafeInteger(zone.id) || zone.id <= 0 || zone.id > 2147483646 ||
            typeof zone.seat_id !== 'string' || !zone.seat_id || zone.seat_id.length > 50 ||
            typeof zone.area !== 'string' || !zone.area || zone.area.length > 50 ||
            !zone.zone_data || typeof zone.zone_data !== 'object' || Array.isArray(zone.zone_data) ||
            (zone.zone_data.items !== undefined && !Array.isArray(zone.zone_data.items)) ||
            !['draft','ready','posted'].includes(zone.status) ||
            typeof zone.created_by !== 'string' || zone.created_by.length > 100 ||
            !Number.isInteger(zone.version) || zone.version < 1 || zone.version > 2147483645 ||
            typeof zone.created_at !== 'string' || !Number.isFinite(Date.parse(zone.created_at)) ||
            typeof zone.updated_at !== 'string' || !Number.isFinite(Date.parse(zone.updated_at))) invalid('ข้อมูลโซนในไฟล์ไม่ถูกต้อง');
        const key = JSON.stringify([zone.seat_id, zone.area.toUpperCase()]);
        if (ids.has(zone.id) || keys.has(key)) invalid('ไฟล์มี ID หรือชื่อโซนซ้ำ');
        ids.add(zone.id);
        keys.add(key);
    }
    return { zoneCount: data.zones.length,
        seatIds: [...new Set(data.zones.map(zone => zone.seat_id))].sort(), createdAt: data.createdAt };
}
async function snapshot(client = pool, label, username) {
    const result = await client.query('SELECT * FROM seat_zones ORDER BY id');
    const data = makeBackup(result.rows);
    const saved = await client.query('INSERT INTO app_backups (label,created_by,data) VALUES ($1,$2,$3) RETURNING id,created_at,label',
        [label, username, JSON.stringify(data)]);
    return { ...saved.rows[0], data };
}
async function writeZone(client, zone, version) {
    await client.query(`INSERT INTO seat_zones (id,seat_id,area,zone_data,created_by,status,version,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW()) ON CONFLICT (id) DO UPDATE SET
        seat_id=EXCLUDED.seat_id,area=EXCLUDED.area,zone_data=EXCLUDED.zone_data,
        created_by=EXCLUDED.created_by,status=EXCLUDED.status,version=EXCLUDED.version,
        created_at=EXCLUDED.created_at,updated_at=NOW()`,
        [zone.id,zone.seat_id,zone.area,JSON.stringify(zone.zone_data),zone.created_by,zone.status,version,zone.created_at]);
}
async function syncSequence(client) {
    // Never decrease the sequence: a deleted zone ID must not be reused.
    await client.query(`SELECT setval(pg_get_serial_sequence('seat_zones','id'),
        GREATEST((SELECT last_value FROM seat_zones_id_seq), COALESCE((SELECT MAX(id) FROM seat_zones),1)),true)`);
}
module.exports = { makeBackup, validateBackup, snapshot, writeZone, syncSequence };
