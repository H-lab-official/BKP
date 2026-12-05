// ============================================================
// Routes: /api/numbering — สร้างชื่อที่นั่ง + เลขที่นั่งต่อเนื่อง
// ============================================================
const express = require('express');
const db = require('../db');
const numbering = require('../numbering');
const sse = require('../lib/sse');

const router = express.Router();

const DEFAULT_CFG = {
    rowFormat: 'tb_asc', colFormat: 'lr_asc', rowStart: 'A', colStart: '1',
    rowLetterMode: 'a', labelPattern: '{area},{row},{col}'
};

// POST /api/numbering/labels — สร้างชื่อที่นั่งใหม่ให้ทั้งโซน
router.post('/numbering/labels', async (req, res) => {
    try {
        const { zoneId, baseVersion, config } = req.body || {};
        const zone = await db.getZoneById(zoneId);
        if (!zone) return res.status(404).json({ error: 'zone not found' });

        const cfg = Object.assign({}, DEFAULT_CFG, config || {});
        const running = numbering.assignRunningNumbers([zone], { scope: 'per_zone', skipRemoved: false });
        const zoneMap = running.get(String(zone.id)) || new Map();
        const labels = numbering.buildLabelMap(zone.zone_data, cfg, zoneMap);

        const items = (zone.zone_data.items || []).map((it, i) => {
            const key = String(it.idIndex ?? i);
            const patch = { label: labels.get(key) };
            if (zoneMap.has(key)) patch.seatNo = zoneMap.get(key);
            return { itemKey: key, patch };
        });

        const r = await db.updateZoneItems(zoneId, baseVersion, items);
        if (!r.ok) {
            if (r.conflict) return res.status(409).json({ error: 'version conflict', version: r.version, zone: r.zone });
            return res.status(400).json({ error: r.error });
        }
        sse.broadcastZone(r.zone);
        res.json({ ok: true, version: r.version, zone: r.zone });
    } catch (err) {
        console.error('[POST /api/numbering/labels]', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/numbering/running — เลขที่นั่งต่อเนื่องข้ามทุกโซนของ seat
router.post('/numbering/running', async (req, res) => {
    try {
        const { seatId, start, scope, skipRemoved, baseVersions } = req.body || {};
        const zones = await db.getZonesWithVersion(seatId);
        if (!zones.length) return res.status(400).json({ error: 'No zones for this seat_id' });

        const running = numbering.assignRunningNumbers(zones, { start, scope, skipRemoved });
        const updated = [];
        for (const zone of zones) {
            const zoneMap = running.get(String(zone.id)) || new Map();
            const items = (zone.zone_data.items || []).map((it, i) => {
                const key = String(it.idIndex ?? i);
                return { itemKey: key, patch: { seatNo: zoneMap.has(key) ? zoneMap.get(key) : null } };
            });
            const bv = (baseVersions && baseVersions[String(zone.id)] != null) ? baseVersions[String(zone.id)] : zone.version;
            const r = await db.updateZoneItems(zone.id, bv, items);
            if (r.ok) {
                updated.push(r.zone);
                sse.broadcastZone(r.zone);
            }
        }
        res.json({ ok: true, updated: updated.length, zones: updated });
    } catch (err) {
        console.error('[POST /api/numbering/running]', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
