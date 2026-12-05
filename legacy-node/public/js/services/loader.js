// ============================================================
// Loader — โหลดข้อมูล seat/โซนจาก API และ Pixel เข้า DB
// ============================================================
import { api } from '../core/api.js';
import { state } from '../core/store.js';
import { ctx } from '../core/context.js';

// โหลดแผนที่ทั้งหมดของ seat (โซน + lock) มาไว้ใน store
export async function loadPlan() {
    const seatId = state.seatId;
    if (!seatId) return;
    try {
        const plan = await api.plan(seatId);
        state.zones = new Map();
        (plan.zones || []).forEach((z) => state.zones.set(z.id, z));
        state.locks = new Map();
        (plan.locks || []).forEach((l) => state.locks.set(`${l.area}:${l.item_key}`, l));
        if (state.activeZoneId != null && !state.zones.has(state.activeZoneId)) state.activeZoneId = null;
        ctx.onDataLoaded?.();
    } catch (e) {
        ctx.log('โหลดข้อมูลไม่สำเร็จ: ' + e.message, 'error');
    }
}

// แปลง zoning จาก API -> zone_data แล้วบันทึกลง DB
// ค่าที่ API ไม่ได้ส่งมา (เลขที่นั่ง, สถานะจอง, ช่วง channel) ให้คงของเดิมใน DB ไว้
export async function importSeatZones(seatId, zoning) {
    let existing = [];
    try { existing = await api.zones(seatId); } catch (e) { }
    const oldByArea = new Map();
    for (const row of existing) {
        const map = new Map();
        (row.zone_data?.items || []).forEach((it, i) => map.set(String(it.idIndex ?? i), it));
        oldByArea.set(String(row.area || '').toUpperCase(), map);
    }

    let saved = 0;
    let order = 0;
    for (const z of (zoning || [])) {
        const area = (z.area || '').toUpperCase();
        if (!area) { order++; continue; }
        const oldMap = oldByArea.get(area) || new Map();
        const items = (z.items || []).map((it, i) => {
            const key = String(it.idIndex ?? i);
            const old = oldMap.get(key);
            const ignored = !!it.ignore;
            let status = ignored ? 'removed' : 'free';
            if (old && !ignored) status = old.status || 'free';   // API ไม่รู้สถานะ 'ถูกจอง'
            let seatNo = it.seatNo ?? null;
            if (seatNo == null && old && old.seatNo != null) seatNo = old.seatNo;
            return {
                name: it.name || `${area},${i + 1}`,
                seatNo,
                status,
                pixelId: parseInt(it.pixelId) || 0,
                channel: parseInt(it.channel) || 0,
                ignore: ignored,
                idIndex: it.idIndex ?? i,
                ...(it.model ? { model: it.model } : {}),
                ...(it.zoningId ? { zoningId: it.zoningId } : {})
            };
        });
        const oldZone = existing.find((r) => String(r.area || '').toUpperCase() === area);
        const oldZd = oldZone?.zone_data || {};
        const keepChannels = (oldZd.channelsString && oldZd.channelsString !== '[]') ? oldZd.channelsString : '[]';
        // อ่านช่วง channel จาก channelsString (channels ที่มาจาก .NET อาจเป็น Hashtable ที่อ่านไม่ได้)
        let keepChannelsArr = [];
        try {
            const parsed = JSON.parse(keepChannels);
            if (Array.isArray(parsed)) keepChannelsArr = parsed.filter((c) => c && typeof c === 'object' && c.name != null);
        } catch (e) { keepChannelsArr = []; }
        if (!keepChannelsArr.length && Array.isArray(oldZd.channels)) {
            keepChannelsArr = oldZd.channels.filter((c) => c && typeof c === 'object' && !c.__type && c.name != null);
        }
        const zoneData = {
            area,
            assignAlignment: z.isHorizontal !== false ? 'ltr' : 'ttb',
            alignment: z.isHorizontal !== false ? 'ltr' : 'ttb',
            rowFormat: oldZd.rowFormat || 'tb_asc', colFormat: oldZd.colFormat || 'lr_asc',
            rowStart: oldZd.rowStart || 'A', colStart: oldZd.colStart || '1',
            rowLetterMode: oldZd.rowLetterMode || 'a',
            labelPattern: oldZd.labelPattern || '{area},{row},{col}',
            nameIgnoreMode: 'reserve', ignoreMode: oldZd.ignoreMode || 'skip',
            isHorizontal: z.isHorizontal !== false,
            row: parseInt(z.row) || 0, column: parseInt(z.column) || 0,
            burnId: parseInt(z.burnId) || 0,
            channelCount: keepChannelsArr.length, channels: keepChannelsArr, channelsString: keepChannels,
            items, seatCount: items.filter((i) => !i.ignore).length,
            model: z.model || null, tabOrder: order,
            seatId: parseInt(seatId) || 0,
            columnType: z.columnType || 0, rowType: z.rowType || 0,
            rowFixedValue: z.rowFixedValue || '', columnFixedValue: z.columnFixedValue || ''
        };
        try {
            await api.saveZone({ seat_id: String(seatId), area, zone_data: zoneData, created_by: state.user });
            saved++;
        } catch (e) { ctx.log(`บันทึก ${area} ไม่สำเร็จ: ${e.message}`, 'error'); }
        order++;
    }
    return saved;
}

// ดึง seat จาก API แล้วบันทึกโซนทั้งหมดลง DB
export async function loadSeatIntoDb(seatId) {
    state.seatId = String(seatId);
    const el = document.getElementById('seatId');
    if (el) el.value = state.seatId;
    try {
        const d = await api.proxySeat(seatId);
        const data = d.data || d;
        state.seatName = data.name || '';
        state.seatModel = data.model || null;   // model ของ seat (ไม่ใช่ของโซน)
        state.maxChannel = parseInt(data.maxChannel) || 0;
        const nameEl = document.getElementById('seatName');
        if (nameEl) nameEl.value = state.seatName;
        const n = await importSeatZones(seatId, data.zoning || []);
        ctx.log(`โหลด seat ${seatId} แล้ว ${n} โซน`, 'success');
        ctx.toast(`โหลด seat ${seatId} แล้ว ${n} โซน`, 'ok');
        await loadPlan();
    } catch (e) {
        ctx.log('โหลด seat ไม่สำเร็จ: ' + e.message, 'error');
        ctx.toast('โหลด seat ไม่สำเร็จ: ' + e.message, 'err');
    }
}

// Import โซนจาก Pixel Registration API
export async function importPixelAreas(areas) {
    let saved = 0;
    let order = 0;
    for (const areaData of areas) {
        const pixels = areaData.seatPixelItem || [];
        if (!pixels.length) { order++; continue; }

        // เดาขนาดกริดจากเลขแถว/คอลัมน์ที่ pixel บอกมา
        const rowSet = new Set();
        let maxCol = 0;
        pixels.forEach((p) => {
            if (p.row) rowSet.add(String(p.row).toUpperCase());
            const c = parseInt(p.column) || 0;
            if (c > maxCol) maxCol = c;
        });
        const rowLetters = [...rowSet].sort();
        const rowCount = rowLetters.length, colCount = maxCol;
        if (!rowCount || !colCount) { order++; continue; }
        const rowMap = {};
        rowLetters.forEach((l, i) => { rowMap[l] = i; });

        const area = (areaData.area || 'ZONE').toUpperCase();
        const gridItems = [];
        for (let r = 0; r < rowCount; r++) {
            for (let c = 0; c < colCount; c++) {
                gridItems.push({
                    name: `${area},${rowLetters[r]},${c + 1}`,
                    seatNo: null, status: 'removed', pixelId: 0, channel: 0,
                    ignore: true, idIndex: r * colCount + c
                });
            }
        }

        // สร้างช่วง channel จาก pixelChannel/pixelId
        const channelRanges = new Map();
        pixels.forEach((p) => {
            const r = rowMap[String(p.row || '').toUpperCase()];
            const c = (parseInt(p.column) || 1) - 1;
            if (r === undefined || c < 0 || c >= colCount) return;
            const idx = r * colCount + c;
            if (idx >= gridItems.length) return;
            gridItems[idx].ignore = false;
            gridItems[idx].status = 'free';
            gridItems[idx].channel = parseInt(p.pixelChannel) || 0;
            gridItems[idx].pixelId = parseInt(p.pixelId) || 0;
            const chName = parseInt(p.pixelChannel) || 0;
            const pid = parseInt(p.pixelId) || 0;
            if (chName > 0) {
                if (!channelRanges.has(chName)) channelRanges.set(chName, { name: chName, min: pid, max: pid });
                else {
                    const ch = channelRanges.get(chName);
                    if (pid < ch.min) ch.min = pid;
                    if (pid > ch.max) ch.max = pid;
                }
            }
        });
        const channels = [...channelRanges.values()].sort((a, b) => a.name - b.name);

        const zoneData = {
            area, assignAlignment: 'ltr', alignment: 'ltr',
            rowFormat: 'tb_asc', colFormat: 'lr_asc', rowStart: 'A', colStart: '1',
            rowLetterMode: 'a', labelPattern: '{area},{row},{col}',
            nameIgnoreMode: 'reserve', ignoreMode: 'skip', isHorizontal: true,
            row: rowCount, column: colCount, burnId: parseInt(areaData.burnId) || 0,
            channelCount: channels.length, channels, channelsString: JSON.stringify(channels),
            items: gridItems,
            seatCount: gridItems.filter((i) => !i.ignore).length,
            model: null, tabOrder: order,
            seatId: parseInt(state.seatId) || 0,
            columnType: 0, rowType: 0, rowFixedValue: '', columnFixedValue: ''
        };
        try {
            await api.saveZone({ seat_id: String(state.seatId), area, zone_data: zoneData, created_by: state.user });
            saved++;
        } catch (e) { ctx.log(`บันทึก ${area} ไม่สำเร็จ: ${e.message}`, 'error'); }
        order++;
    }
    await loadPlan();
    ctx.toast(`นำเข้า ${saved} โซนแล้ว`, 'ok');
    return saved;
}
