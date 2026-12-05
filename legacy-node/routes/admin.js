const express = require('express');
const { pool } = require('../db');
const { asyncRoute, requireAdmin, audit, passwordHash, credentials, closeSessions } = require('../lib/auth');
const router = express.Router();
router.use(requireAdmin);
router.get('/users', asyncRoute(async (req, res) => {
    const result = await pool.query('SELECT id,username,display_name,role,active,created_at FROM app_users ORDER BY id');
    res.json({ users: result.rows });
}));
router.post('/users', asyncRoute(async (req, res) => {
    const { username, password } = credentials(req.body, true);
    if (!['admin', 'editor'].includes(req.body.role)) return res.status(400).json({ error: 'สิทธิ์ไม่ถูกต้อง' });
    const client = await pool.connect();
    try {
        const hash = await passwordHash(password);
        await client.query('BEGIN');
        const result = await client.query(`INSERT INTO app_users (username,display_name,password_hash,role)
            VALUES ($1,$2,$3,$4) RETURNING id,username,display_name,role,active`,
            [username, String(req.body.display_name || username).slice(0,100), hash, req.body.role]);
        await audit(req, 'user.created', { user: result.rows[0] }, client);
        await client.query('COMMIT');
        res.status(201).json({ user: result.rows[0] });
    } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') return res.status(409).json({ error: 'ชื่อบัญชีนี้มีอยู่แล้ว' });
        throw error;
    } finally { client.release(); }
}));
router.patch('/users/:id', asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ error: 'บัญชีไม่ถูกต้อง' });
    if (id === req.user.id) return res.status(400).json({ error: 'ใช้เมนูเปลี่ยนรหัสผ่านสำหรับบัญชีตัวเอง' });
    if ((req.body.role !== undefined && !['admin','editor'].includes(req.body.role)) ||
        (req.body.active !== undefined && typeof req.body.active !== 'boolean')) {
        return res.status(400).json({ error: 'สิทธิ์หรือสถานะไม่ถูกต้อง' });
    }
    let hash = null;
    if (req.body.password !== undefined) {
        credentials({ username: 'valid-user', password: req.body.password }, true);
        hash = await passwordHash(req.body.password);
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(71202501)');
        const found = await client.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE', [id]);
        if (!found.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'ไม่พบบัญชี' }); }
        const result = await client.query(`UPDATE app_users SET role=COALESCE($1,role),
            active=COALESCE($2,active), password_hash=COALESCE($3,password_hash) WHERE id=$4
            RETURNING id,username,display_name,role,active`, [req.body.role,req.body.active,hash,id]);
        const admins = await client.query("SELECT 1 FROM app_users WHERE role='admin' AND active=true LIMIT 1");
        if (!admins.rowCount) { await client.query('ROLLBACK'); return res.status(400).json({ error: 'ต้องมีผู้ดูแลที่ใช้งานได้อย่างน้อย 1 คน' }); }
        await client.query('DELETE FROM app_sessions WHERE user_id=$1', [id]);
        await audit(req, 'user.updated', { user: result.rows[0], passwordReset: !!hash }, client);
        await client.query('COMMIT');
        closeSessions(id);
        res.json({ user: result.rows[0] });
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
}));
module.exports = router;
