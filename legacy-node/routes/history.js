const express = require('express');
const { pool } = require('../db');
const { asyncRoute, requireAdmin, audit } = require('../lib/auth');
const { makeBackup, validateBackup, snapshot, writeZone, syncSequence } = require('../lib/backups');
const sse = require('../lib/sse');
const router = express.Router();
router.use(['/audit', '/backups'], requireAdmin);
function positiveId(value) {
    if (!/^\d{1,18}$/.test(String(value))) {
        const error = new Error('ID ไม่ถูกต้อง'); error.status = 400; throw error;
    }
    return String(value);
}
router.get('/audit', asyncRoute(async (req, res) => {
    const params = [];
    const where = [];
    const add = (clause, value) => { params.push(value); where.push(clause.replace('?', `$${params.length}`)); };
    if (req.query.before) add('id < ?', positiveId(req.query.before));
    if (req.query.username) add('username = ?', String(req.query.username).slice(0,64));
    if (req.query.seat_id) add('seat_id = ?', String(req.query.seat_id).slice(0,50));
    if (req.query.kind === 'zones') where.push("action LIKE 'zone.%'");
    const result = await pool.query(`SELECT id,created_at,user_id,username,action,details,zone_id,seat_id,area,
        before_data IS NOT NULL AS has_before, after_data IS NOT NULL AS has_after
        FROM audit_logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 51`, params);
    res.json({ logs: result.rows.slice(0,50), nextCursor: result.rows.length > 50 ? result.rows[49].id : null });
}));
router.get('/audit/:id', asyncRoute(async (req, res) => {
    const result = await pool.query('SELECT * FROM audit_logs WHERE id=$1', [positiveId(req.params.id)]);
    if (!result.rowCount) return res.status(404).json({ error: 'ไม่พบประวัติ' });
    res.json({ log: result.rows[0] });
}));
router.get('/backups', asyncRoute(async (req, res) => {
    const result = await pool.query(`SELECT id,created_at,created_by,label,jsonb_array_length(data->'zones') AS zone_count
        FROM app_backups ORDER BY id DESC LIMIT 100`);
    res.json({ backups: result.rows });
}));
router.post('/backups', asyncRoute(async (req, res) => {
    const backup = await snapshot(pool, String(req.body.label || 'สำรองด้วยตนเอง').slice(0,160), req.user.username);
    await audit(req, 'backup.created', { backupId: backup.id, zones: backup.data.zones.length });
    res.status(201).json({ id: backup.id, created_at: backup.created_at, label: backup.label });
}));
router.get('/backups/:id/download', asyncRoute(async (req, res) => {
    const result = await pool.query('SELECT data FROM app_backups WHERE id=$1', [positiveId(req.params.id)]);
    if (!result.rowCount) return res.status(404).json({ error: 'ไม่พบไฟล์สำรอง' });
    await audit(req, 'backup.downloaded', { backupId: req.params.id });
    res.attachment(`seat-collab-backup-${req.params.id}.json`).json(result.rows[0].data);
}));
router.post('/backups/validate', asyncRoute(async (req, res) => {
    res.json(validateBackup(req.body.backup));
}));
async function restore(req, res, backup, history) {
    if (req.body.confirm !== 'RESTORE') return res.status(400).json({ error: 'ต้องยืนยัน RESTORE' });
    if (!backup && !history) return res.status(400).json({ error: 'กรุณาเลือกไฟล์สำรอง' });
    if (backup) validateBackup(backup);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // Serializes restore with every normal INSERT/UPDATE/DELETE, including other clients.
        await client.query('LOCK TABLE seat_zones IN EXCLUSIVE MODE');
        const safety = await snapshot(client, history ? `ก่อน restore ประวัติ #${history.id}` : 'ก่อน restore ทั้งไฟล์', req.user.username);
        const maximum = await client.query('SELECT COALESCE(MAX(version),0)::int AS version FROM seat_zones');
        const nextVersion = maximum.rows[0].version + 1;
        if (backup) {
            await client.query('DELETE FROM seat_zones WHERE NOT (id = ANY($1::int[]))', [backup.zones.map(zone => zone.id)]);
            for (const zone of backup.zones) await writeZone(client, zone, Math.max(nextVersion, zone.version + 1));
        } else {
            const result = await client.query('SELECT * FROM audit_logs WHERE id=$1', [history.id]);
            const log = result.rows[0];
            if (!log || !log.action.startsWith('zone.')) {
                const error = new Error('ไม่พบประวัติโซน'); error.status = 404; throw error;
            }
            const zone = history.side === 'before' ? log.before_data : log.after_data;
            if (zone) {
                validateBackup(makeBackup([zone]));
                const collision = await client.query(`SELECT id FROM seat_zones WHERE
                    (id=$1 AND (seat_id<>$2 OR area<>$3)) OR (id<>$1 AND seat_id=$2 AND UPPER(area)=UPPER($3))`,
                    [zone.id,zone.seat_id,zone.area]);
                if (collision.rowCount) {
                    const error = new Error('ID หรือชื่อโซนซ้ำกับข้อมูลปัจจุบัน กรุณากู้คืนทั้งไฟล์'); error.status = 409; throw error;
                }
                await writeZone(client, zone, Math.max(nextVersion, zone.version + 1));
            } else {
                // Undo an insert / redo a delete only if the ID still belongs to this zone.
                await client.query('DELETE FROM seat_zones WHERE id=$1 AND seat_id=$2 AND area=$3', [log.zone_id,log.seat_id,log.area]);
            }
        }
        await client.query('DELETE FROM seat_locks');
        await syncSequence(client);
        await audit(req, history ? 'restore.zone' : 'restore.full',
            { safetyBackupId: safety.id, historyId: history?.id, side: history?.side, zones: backup?.zones.length }, client);
        await client.query('COMMIT');
        sse.broadcast('workspace_reset', { restoredBy: req.user.username });
        res.json({ ok: true, safetyBackupId: safety.id });
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
}
router.post('/backups/restore', asyncRoute((req, res) => restore(req, res, req.body.backup)));
router.post('/backups/:id/restore', asyncRoute(async (req, res) => {
    const result = await pool.query('SELECT data FROM app_backups WHERE id=$1', [positiveId(req.params.id)]);
    if (!result.rowCount) return res.status(404).json({ error: 'ไม่พบไฟล์สำรอง' });
    return restore(req, res, result.rows[0].data);
}));
router.post('/audit/:id/restore', asyncRoute((req, res) => {
    if (!['before','after'].includes(req.body.side)) return res.status(400).json({ error: 'เลือกก่อนหรือหลังแก้ไข' });
    return restore(req, res, null, { id: positiveId(req.params.id), side: req.body.side });
}));
module.exports = router;
