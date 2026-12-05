const express = require('express');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);
const { pool } = require('../db');
const { context } = require('./audit-context');
const sse = require('./sse');
const router = express.Router();
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const hashToken = value => crypto.createHash('sha256').update(value).digest('hex');
const attempts = new Map();
const SESSION_MS = 12 * 60 * 60 * 1000;

async function passwordHash(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const key = await scrypt(password, salt, 64);
    return `${salt}:${key.toString('hex')}`;
}
async function passwordMatches(password, stored) {
    const [salt, expected] = (stored || `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':');
    const key = await scrypt(password, salt, 64);
    const buffer = Buffer.from(expected, 'hex');
    return key.length === buffer.length && crypto.timingSafeEqual(key, buffer);
}
function credentials(body, creating = false) {
    const username = String(body?.username || '').trim().toLowerCase();
    const password = body?.password;
    if (!/^[a-z0-9_.-]{3,64}$/.test(username) || typeof password !== 'string' || password.length > 128 ||
        (creating && password.length < 10)) {
        const error = new Error('ชื่อบัญชีใช้ a-z, 0-9, _ . - จำนวน 3–64 ตัว และรหัสผ่าน 10–128 ตัว');
        error.status = 400;
        throw error;
    }
    return { username, password };
}
async function audit(req, action, details = {}, client = pool) {
    const actor = req?.user || {};
    await client.query('INSERT INTO audit_logs (user_id, username, action, details) VALUES ($1,$2,$3,$4)',
        [actor.id || null, actor.username || 'anonymous', action,
            JSON.stringify({ ...details, ip: req?.socket?.remoteAddress, requestId: req?.requestId })]);
}
function safeUser(user) {
    return { id: user.id, username: user.username, display_name: user.display_name, role: user.role, active: user.active };
}
function setCookie(res, token, maxAge = SESSION_MS) {
    res.cookie('seat_session', token, {
        httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', path: '/', maxAge
    });
}
function tokenFrom(req) {
    const match = /(?:^|;\s*)seat_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
    return match ? hashToken(match[1]) : null;
}
function closeSessions(userId, tokenHash) {
    for (const client of sse.clients.values()) {
        if ((userId && client.userId === userId) || (tokenHash && client.sessionHash === tokenHash)) client.res.end();
    }
}
async function createSession(req, res, user) {
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query('DELETE FROM app_sessions WHERE expires_at < NOW()');
    await pool.query('INSERT INTO app_sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, new Date(Date.now() + SESSION_MS)]);
    req.user = safeUser(user);
    setCookie(res, token);
}
const requireAuth = asyncRoute(async (req, res, next) => {
    const tokenHash = tokenFrom(req);
    if (tokenHash) {
        const result = await pool.query(`SELECT u.* FROM app_sessions s JOIN app_users u ON u.id=s.user_id
            WHERE s.token_hash=$1 AND s.expires_at>NOW() AND u.active=true`, [tokenHash]);
        if (result.rows[0]) {
            req.user = safeUser(result.rows[0]);
            req.sessionHash = tokenHash;
            // Names supplied by old clients can never override authenticated identity.
            if (req.body && typeof req.body === 'object') {
                req.body.user = req.user.display_name;
                req.body.user_name = req.user.display_name;
                req.body.created_by = req.user.display_name;
            }
            return context.run({ id: req.user.id, username: req.user.username,
                action: `${req.method} ${req.path}`, ip: req.socket.remoteAddress,
                requestId: req.requestId }, next);
        }
    }
    if (req.originalUrl.startsWith('/api/')) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' });
    res.redirect('/login');
});
function requireAdmin(req, res, next) {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'เฉพาะผู้ดูแลระบบ' });
    next();
}
function csrf(req, res, next) {
    res.setHeader('Cache-Control', 'no-store');
    if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    let sameOrigin = true;
    try { if (origin) sameOrigin = new URL(origin).host === req.headers.host; } catch { sameOrigin = false; }
    if (!sameOrigin || !req.is('application/json') || req.headers['sec-fetch-site'] === 'cross-site') {
        return res.status(403).json({ error: 'คำขอไม่ถูกต้อง กรุณาเปิดจากหน้าแอป' });
    }
    next();
}
function rateLimit(req, res, next) {
    const key = req.socket.remoteAddress;
    const now = Date.now();
    for (const [ip, state] of attempts) if (state.until < now) attempts.delete(ip);
    const state = attempts.get(key) || { count: 0, until: now + 15 * 60 * 1000 };
    if (++state.count > 20) {
        res.setHeader('Retry-After', Math.ceil((state.until - now) / 1000));
        return res.status(429).json({ error: 'ลองเข้าสู่ระบบบ่อยเกินไป กรุณารอ 15 นาที' });
    }
    attempts.set(key, state);
    next();
}
router.get('/status', asyncRoute(async (req, res) => {
    const result = await pool.query('SELECT EXISTS(SELECT 1 FROM app_users) AS initialized');
    res.json({ setupRequired: !result.rows[0].initialized });
}));
router.post('/setup', rateLimit, asyncRoute(async (req, res) => {
    const { username, password } = credentials(req.body, true);
    const password_hash = await passwordHash(password);
    const client = await pool.connect();
    let user;
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(71202501)');
        const existing = await client.query('SELECT 1 FROM app_users LIMIT 1');
        if (existing.rowCount) {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'ตั้งค่าผู้ดูแลแล้ว กรุณาเข้าสู่ระบบ' });
        }
        const result = await client.query(`INSERT INTO app_users (username,display_name,password_hash,role)
            VALUES ($1,$2,$3,'admin') RETURNING *`,
            [username, String(req.body.display_name || username).trim().slice(0,100) || username, password_hash]);
        user = result.rows[0];
        await audit({ ...req, user }, 'auth.setup', {}, client);
        await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
    await createSession(req, res, user);
    attempts.delete(req.socket.remoteAddress);
    res.status(201).json({ user: safeUser(user) });
}));
router.post('/login', rateLimit, asyncRoute(async (req, res) => {
    const { username, password } = credentials(req.body);
    const result = await pool.query('SELECT * FROM app_users WHERE username=$1', [username]);
    const user = result.rows[0];
    const valid = await passwordMatches(password, user?.password_hash);
    if (!user || !valid || !user.active) {
        await audit(req, 'auth.login_failed', { username });
        return res.status(401).json({ error: 'ชื่อบัญชีหรือรหัสผ่านไม่ถูกต้อง' });
    }
    await createSession(req, res, user);
    await audit(req, 'auth.login');
    attempts.delete(req.socket.remoteAddress);
    res.json({ user: safeUser(user) });
}));
router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));
router.post('/logout', requireAuth, asyncRoute(async (req, res) => {
    await pool.query('DELETE FROM app_sessions WHERE token_hash=$1', [req.sessionHash]);
    closeSessions(null, req.sessionHash);
    setCookie(res, '', 0);
    await audit(req, 'auth.logout');
    res.json({ ok: true });
}));
router.post('/password', requireAuth, asyncRoute(async (req, res) => {
    const current = await pool.query('SELECT password_hash FROM app_users WHERE id=$1', [req.user.id]);
    if (typeof req.body.currentPassword !== 'string' || req.body.currentPassword.length > 128 ||
        !await passwordMatches(req.body.currentPassword, current.rows[0].password_hash)) {
        return res.status(400).json({ error: 'รหัสผ่านเดิมไม่ถูกต้อง' });
    }
    const { password } = credentials({ username: req.user.username, password: req.body.password }, true);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('UPDATE app_users SET password_hash=$1 WHERE id=$2', [await passwordHash(password), req.user.id]);
        await client.query('DELETE FROM app_sessions WHERE user_id=$1', [req.user.id]);
        await audit(req, 'auth.password_changed', {}, client);
        await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
    closeSessions(req.user.id);
    setCookie(res, '', 0);
    res.json({ ok: true });
}));

module.exports = { router, asyncRoute, requireAuth, requireAdmin, csrf, audit, passwordHash, credentials, safeUser, closeSessions };
