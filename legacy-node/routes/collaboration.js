// ============================================================
// Routes: collaboration — SSE events, presence, locks, plan
// ============================================================
const express = require('express');
const db = require('../db');
const sse = require('../lib/sse');
const { LOCK_TTL_SECONDS } = require('../config');

const router = express.Router();

// GET /api/events — สตรีม SSE (realtime + presence + lock)
router.get('/events', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (res.flushHeaders) res.flushHeaders();

    const id = sse.nextClientId();
    const client = {
        id,
        user: req.user.display_name,
        userId: req.user.id,
        sessionHash: req.sessionHash,
        zone: String(req.query.zone || '').slice(0, 60),
        seatId: String(req.query.seat_id || '').slice(0, 60),
        res,
        since: Date.now()
    };
    sse.clients.set(id, client);
    res.write('retry: 3000\n\n');
    sse.sseSend(client, 'hello', { clientId: id, users: sse.presenceList() });
    sse.broadcastPresence();

    const ping = setInterval(() => {
        try { res.write(': ping\n\n'); } catch (e) { }
        db.pool.query(`SELECT 1 FROM app_sessions s JOIN app_users u ON u.id=s.user_id
            WHERE s.token_hash=$1 AND s.expires_at>NOW() AND u.active=true`, [req.sessionHash])
            .then(result => { if (!result.rowCount) res.end(); })
            .catch(() => res.end());
    }, 25000);

    req.on('close', async () => {
        clearInterval(ping);
        sse.clients.delete(id);
        try {
            const released = await db.releaseLocksByClient(id);
            for (const r of released) await sse.broadcastLocks(r.seat_id);
        } catch (e) { }
        sse.broadcastPresence();
    });
});

// POST /api/presence — อัปเดตสถานะผู้ใช้ (ว่าอยู่โซนไหน)
router.post('/presence', (req, res) => {
    const { clientId, user, zone, seatId } = req.body || {};
    const c = sse.clients.get(clientId);
    if (!c || c.userId !== req.user.id || c.sessionHash !== req.sessionHash) return res.status(403).json({ error: 'ไม่ใช่ session ของคุณ' });
    if (c) {
        c.user = req.user.display_name;
        if (zone != null) c.zone = String(zone).slice(0, 60);
        if (seatId != null) c.seatId = String(seatId).slice(0, 60);
    }
    sse.broadcastPresence();
    res.json({ ok: true, users: sse.presenceList() });
});

// GET /api/locks?seat_id=61
router.get('/locks', async (req, res) => {
    try {
        const locks = await db.getLocks(req.query.seat_id);
        res.json({ locks });
    } catch (err) {
        console.error('[GET /api/locks]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/locks — ขอล็อกที่นั่ง (หรือ 'meta' = ตั้งค่าระดับโซน)
router.post('/locks', async (req, res) => {
    try {
        const { seatId, area, itemKey, user, clientId, ttl } = req.body || {};
        const owner = sse.clients.get(clientId);
        if (!owner || owner.userId !== req.user.id || owner.sessionHash !== req.sessionHash) return res.status(403).json({ error: 'ไม่ใช่ session ของคุณ' });
        if (!seatId || !area || !itemKey) return res.status(400).json({ error: 'seatId, area, itemKey required' });
        const r = await db.acquireLock(seatId, area, itemKey, req.user.display_name, clientId,
            Math.max(5, Math.min(60, Number(ttl) || LOCK_TTL_SECONDS)));
        if (r.ok) await sse.broadcastLocks(seatId);
        res.json(r);
    } catch (err) {
        console.error('[POST /api/locks]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/locks — ปล่อยล็อก
router.delete('/locks', async (req, res) => {
    try {
        const { seatId, area, itemKey, clientId } = req.body || {};
        const owner = sse.clients.get(clientId);
        if (!owner || owner.userId !== req.user.id || owner.sessionHash !== req.sessionHash) return res.status(403).json({ error: 'ไม่ใช่ session ของคุณ' });
        if (!seatId || !area || !itemKey) return res.status(400).json({ error: 'seatId, area, itemKey required' });
        const r = await db.releaseLock(seatId, area, itemKey, clientId);
        await sse.broadcastLocks(seatId);
        res.json(r);
    } catch (err) {
        console.error('[DELETE /api/locks]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/plan?seat_id=61 — โหลดข้อมูลทั้งหมดที่ต้องใช้พร้อมกัน (โซน + lock)
router.get('/plan', async (req, res) => {
    try {
        const seatId = req.query.seat_id;
        const zones = await db.getZonesWithVersion(seatId);
        const locks = await db.getLocks(seatId);
        res.json({
            seatId,
            zones: zones.map(z => ({
                id: z.id, seat_id: z.seat_id, area: z.area, status: z.status,
                version: z.version, zone_data: z.zone_data
            })),
            locks
        });
    } catch (err) {
        console.error('[GET /api/plan]', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
