// ============================================================
// Routes: /api/publish — รวมโซนทั้งหมดแล้วส่งขึ้น API จริง
// ============================================================
const express = require('express');
const db = require('../db');
const { API_BASE, API_HEADERS } = require('../config');

const router = express.Router();

// POST /api/publish  (body: { seat_id, name, maxChannel, brunCount, model, dry_run })
router.post('/publish', async (req, res) => {
    try {
        const { seat_id, name, maxChannel, brunCount, model, dry_run } = req.body;
        if (!seat_id) return res.status(400).json({ error: 'seat_id required' });

        const allZones = await db.getZones(seat_id);
        if (allZones.length === 0) {
            return res.status(400).json({ error: 'No zones found for this seat_id' });
        }
        allZones.sort((a, b) => (a.zone_data.tabOrder ?? 999) - (b.zone_data.tabOrder ?? 999));

        // ดึงข้อมูล seat เดิมจาก API ก่อน เพื่อคงค่าที่หน้าเว็บไม่ได้ส่งมา
        // (image, brunItems, brunCount, maxChannel, model, idCount) — API ใหม่ไม่คืน channels ของโซนมาให้
        let current = null;
        try {
            const curRes = await fetch(`${API_BASE}/seat/getOne?id=${encodeURIComponent(seat_id)}`, { headers: API_HEADERS });
            if (curRes.ok) current = await curRes.json();
        } catch (e) {
            console.warn('[PUBLISH] ดึงข้อมูล seat เดิมไม่สำเร็จ:', e.message);
        }
        const currentZones = Array.isArray(current?.zoning) ? current.zoning : [];

        const seatIdInt = parseInt(seat_id);
        const zoning = allZones.map((row, idx) => {
            const zd = row.zone_data;
            // ถ้า zone_data ไม่ใช่ของ seat นี้ ให้ตัด model ID ออก
            const isOwnData = !zd.seatId || parseInt(zd.seatId) === seatIdInt;
            const zoneModel = (isOwnData && zd.model) ? zd.model : null;
            const zoneId = (zoneModel && zoneModel.ID) ? zoneModel.ID : 0;
            const rawItems = zd.items || [];

            // ตัด idIndex ซ้ำ + เรียงตาม idIndex (สำคัญต่อการ map ตำแหน่ง set 1 / set 2)
            const items = rawItems
                .filter((item, i, arr) => arr.findIndex(x => (x.idIndex ?? 0) === (item.idIndex ?? 0)) === i)
                .sort((a, b) => (a.idIndex ?? 0) - (b.idIndex ?? 0))
                .map(item => {
                    const isIgnored = !!item.ignore;
                    const itemModel = (isOwnData && item.model) ? item.model : null;
                    return {
                        ...(itemModel ? { model: itemModel } : {}),
                        zoningId: isOwnData ? (item.zoningId || zoneId) : 0,
                        channel: isIgnored ? 0 : (parseInt(item.channel) || 0),
                        name: item.name || '',
                        pixelId: isIgnored ? 0 : (parseInt(item.pixelId) || 0),
                        ignore: isIgnored,
                        idIndex: item.idIndex ?? 0
                    };
                });

            // channelsString รูปแบบ [{"max":N,"min":N,"name":N}]
            let channelsString = '[]';
            let channels = [];
            if (zd.channelsString && typeof zd.channelsString === 'string' && zd.channelsString !== '[]') {
                channelsString = zd.channelsString;
                try { channels = JSON.parse(zd.channelsString) || []; } catch (e) { channels = []; }
            } else if (Array.isArray(zd.channels) && zd.channels.length > 0) {
                channels = zd.channels.map(ch => ({
                    max: parseInt(ch.max) || 0,
                    min: parseInt(ch.min) || 1,
                    name: parseInt(ch.name) || 0
                }));
                channelsString = JSON.stringify(channels);
            } else {
                // API ใหม่ไม่คืน channelsString ของโซนกลับมา -> คงค่าของโซนเดิมไว้ถ้ามี
                const curZone = currentZones.find(z => (z.area || '').toUpperCase() === row.area.toUpperCase());
                if (curZone && typeof curZone.channelsString === 'string' && curZone.channelsString) {
                    channelsString = curZone.channelsString;
                }
            }
            const channelCount = parseInt(zd.channelCount) || channels.length;

            // idCount ของโซน (สูตรเดียวกับหน้า Admin ใหม่)
            const ignoredPixelIds = new Set(items.filter(i => i.ignore).map(i => i.pixelId));
            const zoneIdCount = items.length - ignoredPixelIds.size;

            return {
                ...(zoneModel ? { model: zoneModel } : {}),
                area: row.area.toUpperCase(),
                isHorizontal: zd.isHorizontal !== false,
                row: parseInt(zd.row) || 0,
                column: parseInt(zd.column) || 0,
                burnId: parseInt(zd.burnId) || 0,
                seatId: seatIdInt,
                order: idx,
                columnType: parseInt(zd.columnType) || 0,
                rowType: parseInt(zd.rowType) || 0,
                rowFixedValue: zd.rowFixedValue || '',
                columnFixedValue: zd.columnFixedValue || '',
                channelsString: channelsString,
                seatCount: items.filter(i => !i.ignore).length,
                idCount: zoneIdCount,
                channelCount: channelCount,
                items
            };
        });

        let totalSeats = 0;
        zoning.forEach(z => { totalSeats += z.items.filter(i => !i.ignore).length; });

        // idCount ระดับ seat: คงค่าเดิมจาก API ถ้ามี ไม่งั้นคำนวณใหม่
        const allItems = zoning.flatMap(z => z.items);
        const ignoredIds = new Set(allItems.filter(i => i.ignore).map(i => i.pixelId));
        const computedIdCount = allItems.length - ignoredIds.size;
        const seatIdCount = (current && Number.isFinite(current.idCount)) ? current.idCount : computedIdCount;

        const requestBody = {
            ID: seatIdInt,
            seatCount: totalSeats,
            idCount: seatIdCount,
            zoning: zoning,
            brunCount: parseInt(brunCount) > 0 ? parseInt(brunCount) : (current?.brunCount || 1),
            image: current?.image || '',
            name: name || current?.name || '',
            // model สำคัญมาก: ถ้าเป็น null API จะสร้าง seat ใหม่แทนที่จะอัปเดตของเดิม
            model: model || current?.model || null,
            brunItems: current?.brunItems || JSON.stringify([{ value: 1, title: 'A1' }]),
            maxChannel: parseInt(maxChannel) > 0 ? parseInt(maxChannel) : (current?.maxChannel || 2)
        };

        const modifiedAreas = allZones.filter(z => z.status !== 'posted').map(z => z.area);
        const unchangedAreas = allZones.filter(z => z.status === 'posted').map(z => z.area);

        // dry_run: สร้าง payload แล้วคืนกลับโดยไม่ยิงจริง
        if (dry_run) {
            console.log(`[PUBLISH] dry_run — เตรียม payload ${zoning.length} โซน (${modifiedAreas.length} modified, ${unchangedAreas.length} unchanged), ${totalSeats} ที่นั่ง — ไม่ได้ส่ง request ไป API`);
            return res.json({
                success: false,
                dryRun: true,
                message: 'dry_run: payload built but NOT sent to API',
                sentBody: requestBody,
                modifiedAreas,
                unchangedAreas
            });
        }

        console.log(`[PUBLISH] Sending ${zoning.length} zones (${modifiedAreas.length} modified, ${unchangedAreas.length} unchanged), ${totalSeats} seats to ${API_BASE}/seat/save`);

        const apiRes = await fetch(API_BASE + '/seat/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...API_HEADERS },
            body: JSON.stringify(requestBody)
        });
        const apiData = await apiRes.json();

        if (apiRes.ok) {
            await db.markAllPublished(seat_id);
            console.log('[PUBLISH] Success:', apiData);
        }

        res.json({
            success: apiRes.ok,
            apiStatus: apiRes.status,
            apiResponse: apiData,
            sentBody: requestBody,
            modifiedAreas,
            unchangedAreas
        });
    } catch (err) {
        console.error('[POST /api/publish]', err.message);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
