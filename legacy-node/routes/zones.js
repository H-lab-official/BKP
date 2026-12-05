// ============================================================
// Routes: /api/zones — CRUD โซน + แก้ที่นั่ง + สร้างกริด + จัด channel
// ============================================================
const express = require('express');
const db = require('../db');
const numbering = require('../numbering');
const sse = require('../lib/sse');

const router = express.Router();

// GET /api/zones?seat_id=6 (ไม่ใส่ seat_id = ทุก seat)
router.get('/zones', async (req, res) => {
    try {
        const seatId = req.query.seat_id;
        const zones = seatId ? await db.getZones(seatId) : await db.getAllZones();
        res.json(zones);
    } catch (err) {
        console.error('[GET /api/zones]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/zones — สร้าง/อัปเดตโซน (upsert ตาม seat_id + area)
router.post('/zones', async (req, res) => {
    try {
        const { seat_id, area, zone_data, created_by } = req.body;
        if (!seat_id || !area) return res.status(400).json({ error: 'seat_id and area required' });
        const zone = await db.saveZone(seat_id, area, zone_data, created_by || '');
        res.json(zone);
    } catch (err) {
        console.error('[POST /api/zones]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/zones/:id/status
router.put('/zones/:id/status', async (req, res) => {
    try {
        const { status } = req.body;
        if (!['draft', 'ready', 'posted'].includes(status)) {
            return res.status(400).json({ error: 'status must be draft, ready, or posted' });
        }
        const zone = await db.updateStatus(req.params.id, status);
        if (!zone) return res.status(404).json({ error: 'not found' });
        res.json(zone);
    } catch (err) {
        console.error('[PUT /api/zones/:id/status]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// DELETE /api/zones/:id
router.delete('/zones/:id', async (req, res) => {
    try {
        await db.deleteZone(req.params.id);
        res.json({ ok: true });
    } catch (err) {
        console.error('[DELETE /api/zones/:id]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/zones/copy — Push โซนจาก Seat A ไป Seat B
router.post('/zones/copy', async (req, res) => {
    try {
        const { source_seat_id, target_seat_id, created_by, overwrite } = req.body;
        if (!source_seat_id || !target_seat_id) {
            return res.status(400).json({ error: 'source_seat_id, target_seat_id required' });
        }
        if (source_seat_id === target_seat_id) {
            return res.status(400).json({ error: 'Source and target Seat ID must be different' });
        }
        const result = await db.copyZonesToSeat(source_seat_id, target_seat_id, created_by || '', !!overwrite);
        const msg = overwrite
            ? `Copied ${result.copied} zone(s) to Seat ID ${target_seat_id} (overwritten ${result.overwritten}, skipped ${result.skipped})`
            : `Copied ${result.copied} zone(s) to Seat ID ${target_seat_id} (skipped ${result.skipped} existing area(s))`;
        res.json({
            success: true,
            totalSource: result.totalSource,
            copied: result.copied,
            skipped: result.skipped,
            overwritten: result.overwritten,
            message: msg
        });
    } catch (err) {
        console.error('[POST /api/zones/copy]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/zones/reorder — สลับลำดับโซน (tabOrder)
router.put('/zones/reorder', async (req, res) => {
    try {
        const { seat_id, orders } = req.body;
        if (!seat_id || !orders) return res.status(400).json({ error: 'seat_id and orders required' });
        await db.updateZoneOrders(seat_id, orders);
        res.json({ ok: true });
    } catch (err) {
        console.error('[PUT /api/zones/reorder]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/zones/:id/items — แก้ที่นั่งหลายตัวพร้อมกัน (optimistic locking)
router.post('/zones/:id/items', async (req, res) => {
    try {
        const { baseVersion, updates } = req.body || {};
        const r = await db.updateZoneItems(req.params.id, baseVersion, updates);
        if (!r.ok) {
            if (r.conflict) return res.status(409).json({ error: 'version conflict', version: r.version, zone: r.zone });
            return res.status(400).json({ error: r.error });
        }
        sse.broadcastZone(r.zone);
        res.json({ ok: true, version: r.version, changed: r.changed, zone: r.zone });
    } catch (err) {
        console.error('[POST /api/zones/:id/items]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/zones/:id/meta — แก้ค่าระดับโซน (ขนาด รูปแบบชื่อ ช่วง channel ฯลฯ)
router.put('/zones/:id/meta', async (req, res) => {
    try {
        const { baseVersion, patch } = req.body || {};
        const r = await db.updateZoneMeta(req.params.id, patch, baseVersion);
        if (!r.ok) {
            if (r.conflict) return res.status(409).json({ error: 'version conflict', version: r.version, zone: r.zone });
            return res.status(400).json({ error: r.error });
        }
        sse.broadcastZone(r.zone);
        res.json({ ok: true, version: r.version, zone: r.zone });
    } catch (err) {
        console.error('[PUT /api/zones/:id/meta]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/zones/:id/regenerate — สร้างกริดที่นั่งใหม่ทั้งโซน (พร้อมชื่อที่นั่ง)
router.post('/zones/:id/regenerate', async (req, res) => {
    try {
        const { baseVersion, row, column, config } = req.body || {};
        const zone = await db.getZoneById(req.params.id);
        if (!zone) return res.status(404).json({ error: 'zone not found' });
        const rows = parseInt(row) || 0;
        const cols = parseInt(column) || 0;
        if (rows <= 0 || cols <= 0) return res.status(400).json({ error: 'row and column must be > 0' });

        const cfg = Object.assign({
            rowFormat: 'tb_asc', colFormat: 'lr_asc', rowStart: 'A', colStart: '1',
            rowLetterMode: 'a', labelPattern: '{area},{row},{col}'
        }, config || {});

        const data = JSON.parse(JSON.stringify(zone.zone_data || {}));
        data.row = rows; data.column = cols;
        Object.assign(data, {
            rowFormat: cfg.rowFormat, colFormat: cfg.colFormat, rowStart: cfg.rowStart,
            colStart: cfg.colStart, rowLetterMode: cfg.rowLetterMode, labelPattern: cfg.labelPattern
        });

        // คงค่าของที่นั่งเดิมที่ยังอยู่ในกริดใหม่ (เลขที่นั่ง สถานะ channel)
        const oldByIdx = new Map();
        (zone.zone_data.items || []).forEach((it, i) => oldByIdx.set(String(it.idIndex ?? i), it));

        const items = [];
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const idx = r * cols + c;
                const old = oldByIdx.get(String(idx));
                const rl = numbering.rowLabel(r, c, rows, cols, cfg);
                const cl = numbering.colLabel(r, c, rows, cols, cfg);
                const label = (cfg.labelPattern || '{area},{row},{col}')
                    .replace('{area}', String(zone.area || '').toUpperCase())
                    .replace('{row}', rl).replace('{col}', cl).replace('{no}', old && old.seatNo ? String(old.seatNo) : '');
                items.push(Object.assign({
                    name: label,
                    seatNo: old ? (old.seatNo ?? null) : null,
                    status: old ? (old.status || (old.ignore ? 'removed' : 'free')) : 'free',
                    pixelId: old ? (old.pixelId || 0) : 0,
                    channel: old ? (old.channel || 0) : 0,
                    ignore: old ? !!old.ignore : false,
                    idIndex: idx
                }, old && old.model ? { model: old.model } : {}, old && old.zoningId ? { zoningId: old.zoningId } : {}));
            }
        }
        data.items = items;
        data.seatCount = items.filter(i => !i.ignore && i.status !== 'removed').length;
        data.idCount = items.length;

        const res2 = await db.pool.query(
            `UPDATE seat_zones SET zone_data = $1::jsonb, version = version + 1, updated_at = NOW()
             WHERE id = $2 AND ($3::int IS NULL OR version = $3)
             RETURNING id, seat_id, area, zone_data, status, version, updated_at`,
            [JSON.stringify(data), req.params.id, baseVersion != null ? parseInt(baseVersion) : null]
        );
        if (res2.rows.length === 0) {
            const cur = await db.getZoneById(req.params.id);
            return res.status(409).json({ error: 'version conflict', version: cur ? cur.version : null, zone: cur });
        }
        sse.broadcastZone(res2.rows[0]);
        res.json({ ok: true, version: res2.rows[0].version, zone: res2.rows[0] });
    } catch (err) {
        console.error('[POST /api/zones/:id/regenerate]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/zones/:id/assign-channels — จัด Channel + Pixel ID ให้ทั้งโซน
router.post('/zones/:id/assign-channels', async (req, res) => {
    try {
        const { baseVersion, channels, align, ignoreMode } = req.body || {};
        const zone = await db.getZoneById(req.params.id);
        if (!zone) return res.status(404).json({ error: 'zone not found' });
        const zd = zone.zone_data || {};
        const rows = parseInt(zd.row) || 0, cols = parseInt(zd.column) || 0;
        // ช่วง channel: ใช้ channelsString (JSON) เป็นหลัก เพราะ channels ที่มาจาก API เดิมเป็น .NET Hashtable
        let chs = Array.isArray(channels) ? channels : null;
        if (!chs || !chs.length) {
            chs = [];
            try {
                const parsed = JSON.parse(zd.channelsString || '[]');
                if (Array.isArray(parsed)) chs = parsed.filter((c) => c && typeof c === 'object' && c.name != null);
            } catch (e) { chs = []; }
        }
        if (!chs.length) return res.status(400).json({ error: 'ไม่มีช่วง Channel ที่จะจัด' });

        const map = numbering.assignChannels(zd.items || [], chs, {
            rows, cols, align: align || zd.alignment || 'ltr', ignoreMode: ignoreMode || zd.ignoreMode || 'skip'
        });
        const updates = (zd.items || []).map((it, i) => {
            const pos = it.idIndex ?? i;
            const v = map.get(pos) || { channel: 0, pixelId: 0 };
            return { itemKey: String(pos), patch: { channel: v.channel, pixelId: v.pixelId } };
        });
        const r = await db.updateZoneItems(req.params.id, baseVersion, updates);
        if (!r.ok) {
            if (r.conflict) return res.status(409).json({ error: 'version conflict', version: r.version, zone: r.zone });
            return res.status(400).json({ error: r.error });
        }
        sse.broadcastZone(r.zone);
        res.json({ ok: true, version: r.version, zone: r.zone });
    } catch (err) {
        console.error('[POST /api/zones/:id/assign-channels]', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
