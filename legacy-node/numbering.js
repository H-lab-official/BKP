// ============================================================
// Numbering engine — คำนวณชื่อที่นั่ง (label) และเลขที่นั่งต่อเนื่อง (running number)
// ใช้ร่วมกันทั้งฝั่ง server (ตอน apply) และฝั่ง client (ตอน preview)
// หน้าเว็บโหลดไฟล์นี้เป็น classic script แล้วใช้ window.SeatNumbering
// ============================================================
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.SeatNumbering = factory();
})(typeof self !== 'undefined' ? self : this, function () {

// A, B, ... Z, AA, AB ... (mode 'a')
function numToLetter(n, mode) {
    n = parseInt(n) || 0;
    if (mode === 'aa') {
        if (n <= 1) return 'AA';
        n -= 1;
    }
    let s = '';
    while (n > 0) { n--; s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26); }
    return s || 'A';
}

function letterToNum(s) {
    if (!s) return 0;
    s = String(s).toUpperCase().replace(/[^A-Z]/g, '');
    let n = 0;
    for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
    return n;
}

// ============================================================
// idIndex จาก API เป็นเลขต่อเนื่องทั้ง seat (VIP15: 0-26, VIP16: 26-52, Q: 52-447)
// ไม่ใช่เลขเริ่มใหม่ต่อโซน -> ตำแหน่งภายในกริดของแต่ละโซนจึงต้องหัก offset ของโซนออก
// ============================================================
function zoneIndexOffset(items) {
    let min = Infinity;
    for (const it of items || []) {
        const v = parseInt(it && it.idIndex);
        if (Number.isFinite(v) && v < min) min = v;
    }
    return Number.isFinite(min) ? min : 0;
}

// ตำแหน่งในกริด (0-based, แถวหลัก) ของ item
// - ถ้ามี field pos กำหนดไว้ ใช้ค่านั้น (ใช้ตอนคำนวณเฉพาะช่วงที่เลือก)
// - ไม่งั้นใช้ idIndex - offset ของโซน
function localIndex(item, fallbackIndex, offset) {
    if (item && item.pos != null) {
        const p = parseInt(item.pos);
        if (Number.isFinite(p)) return p;
    }
    const idx = (item && item.idIndex != null) ? parseInt(item.idIndex) : fallbackIndex;
    if (!Number.isFinite(idx)) return fallbackIndex;
    return idx - (offset || 0);
}

// แถว/คอลัมน์ของ item จากตำแหน่งในกริด
function gridPos(item, fallbackIndex, column, offset) {
    const col = Math.max(1, parseInt(column) || 1);
    const safe = localIndex(item, fallbackIndex, offset);
    return { r: Math.floor(safe / col), c: safe % col };
}

// ค่าเริ่มต้นของแถว (A = 1) รองรับโหมด AA
function rowOffset(cfg) {
    const mode = cfg.rowLetterMode || 'a';
    let off = letterToNum(cfg.rowStart || 'A') || 1;
    if (mode === 'aa' && String(cfg.rowStart || '').toUpperCase() === 'AA') off = 1;
    return off;
}

function colOffset(cfg) {
    return parseInt(cfg.colStart) || 1;
}

// ชื่อแถว เช่น A, B, C (หรือ 1,2,3 ถ้าทิศทางเป็นแนวนอน)
function rowLabel(r, c, rows, cols, cfg) {
    const dir = cfg.rowFormat || 'tb_asc';
    const off = rowOffset(cfg);
    const mode = cfg.rowLetterMode || 'a';
    const letter = (n) => numToLetter(n, mode);
    if (dir === 'tb_asc') return letter(r + off);
    if (dir === 'tb_desc') return letter(rows - 1 - r + off);
    if (dir === 'lr_asc') return letter(c + off);
    if (dir === 'lr_desc') return letter(cols - 1 - c + off);
    return letter(r + off);
}

// ชื่อคอลัมน์ เช่น 1, 2, 3
function colLabel(r, c, rows, cols, cfg) {
    const dir = cfg.colFormat || 'lr_asc';
    const off = colOffset(cfg);
    if (dir === 'lr_asc') return String(c + off);
    if (dir === 'lr_desc') return String(cols - 1 - c + off);
    if (dir === 'tb_asc') return String(r + off);
    if (dir === 'tb_desc') return String(rows - 1 - r + off);
    return String(c + off);
}

// สร้างชื่อที่นั่งตาม pattern: {area} {row} {col} {no}
// คืนค่า array ของชื่อเรียงตาม idIndex
function buildLabelMap(zone, cfg, runningNumbers) {
    const items = (zone && zone.items) || [];
    const rows = Math.max(1, parseInt((zone && zone.row) || cfg.row) || 1);
    const cols = Math.max(1, parseInt((zone && zone.column) || cfg.column) || 1);
    const pattern = cfg.labelPattern || '{area},{row},{col}';
    const area = ((zone && zone.area) || '').toUpperCase();
    const map = new Map();
    const offset = zoneIndexOffset(items);
    items.forEach((item, i) => {
        const { r, c } = gridPos(item, i, cols, offset);
        const rl = rowLabel(r, c, rows, cols, cfg);
        const cl = colLabel(r, c, rows, cols, cfg);
        const no = (runningNumbers && runningNumbers.get(String(item.idIndex ?? i))) || item.seatNo || '';
        map.set(String(item.idIndex ?? i), pattern
            .replace('{area}', area)
            .replace('{row}', rl)
            .replace('{col}', cl)
            .replace('{no}', no === '' || no == null ? '' : String(no)));
    });
    return map;
}

// คำนวณเลขที่นั่งต่อเนื่องข้ามทุกโซน
// opts: { start=1, scope='continuous'|'per_zone', skipRemoved=true, order='tabOrder' }
// คืน Map<zoneId, Map<itemKey, seatNo>>
function assignRunningNumbers(zones, opts = {}) {
    const start = parseInt(opts.start) || 1;
    const scope = opts.scope || 'continuous';
    const skipRemoved = opts.skipRemoved !== false;
    const result = new Map();

    const ordered = [...zones].sort((a, b) => {
        const ta = (a.zone_data && a.zone_data.tabOrder) ?? 999;
        const tb = (b.zone_data && b.zone_data.tabOrder) ?? 999;
        if (ta !== tb) return ta - tb;
        return String(a.area).localeCompare(String(b.area));
    });

    let counter = start;
    for (const zone of ordered) {
        const items = [...(zone.zone_data && zone.zone_data.items ? zone.zone_data.items : [])]
            .sort((a, b) => (a.idIndex ?? 0) - (b.idIndex ?? 0));
        const zoneMap = new Map();
        for (const item of items) {
            const key = String(item.idIndex ?? '');
            const removed = item.status === 'removed' || item.ignore === true;
            if (removed && skipRemoved) {
                zoneMap.set(key, null);
                continue;
            }
            zoneMap.set(key, counter);
            counter++;
        }
        result.set(String(zone.id), zoneMap);
        if (scope === 'per_zone') counter = start;
    }
    return result;
}

// ลำดับการอ่านที่นั่งตามทิศทางที่กำหนด
function buildOrder(rows, cols, align) {
    const order = [];
    const R = Math.max(0, rows), C = Math.max(0, cols);
    if (align === 'rtl') { for (let r = 0; r < R; r++) for (let c = C - 1; c >= 0; c--) order.push(r * C + c); }
    else if (align === 'ltr_bt') { for (let r = R - 1; r >= 0; r--) for (let c = 0; c < C; c++) order.push(r * C + c); }
    else if (align === 'rtl_bt') { for (let r = R - 1; r >= 0; r--) for (let c = C - 1; c >= 0; c--) order.push(r * C + c); }
    else if (align === 'ttb') { for (let c = 0; c < C; c++) for (let r = 0; r < R; r++) order.push(r * C + c); }
    else if (align === 'ttb_rl') { for (let c = C - 1; c >= 0; c--) for (let r = 0; r < R; r++) order.push(r * C + c); }
    else if (align === 'btt') { for (let c = 0; c < C; c++) for (let r = R - 1; r >= 0; r--) order.push(r * C + c); }
    else if (align === 'btt_rl') { for (let c = C - 1; c >= 0; c--) for (let r = R - 1; r >= 0; r--) order.push(r * C + c); }
    else { for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) order.push(r * C + c); }
    return order;
}

// จัด Channel (controller) + Pixel ID ให้ที่นั่งทั้งโซน
// channels: [{ name, min, max }]  opts: { rows, cols, align, ignoreMode: 'skip'|'reserve' }
// คืน Map<itemKey, {channel, pixelId}> โดย itemKey = idIndex ของที่นั่ง (ระดับ seat)
function assignChannels(items, channels, opts = {}) {
    const rows = Math.max(1, parseInt(opts.rows) || 1);
    const cols = Math.max(1, parseInt(opts.cols) || 1);
    const align = opts.align || 'ltr';
    const ignoreMode = opts.ignoreMode || 'skip';
    const list = [...(items || [])].sort((a, b) => (a.idIndex ?? 0) - (b.idIndex ?? 0));
    const offset = zoneIndexOffset(list);
    // แผนที่ตำแหน่งในกริด -> item (idIndex ของ API เป็นเลขต่อเนื่องทั้ง seat)
    const byPos = new Map();
    list.forEach((it, i) => byPos.set(localIndex(it, i, offset), it));

    const chs = (channels || []).map(c => ({
        name: parseInt(c.name) || 0,
        min: parseInt(c.min) || 0,
        max: parseInt(c.max) || 0
    })).filter(c => c.max >= c.min);

    let count = 0;
    const out = new Map();
    for (const pos of buildOrder(rows, cols, align)) {
        const it = byPos.get(pos);
        if (!it) continue;
        const key = it.idIndex ?? pos;
        if (it.status === 'removed' || it.ignore === true) {
            if (ignoreMode === 'reserve') count++;
            out.set(key, { channel: 0, pixelId: 0 });
            continue;
        }
        count++;
        if (chs.length === 0) { out.set(key, { channel: 0, pixelId: 0 }); continue; }
        let ci = 0, off = 1, v = 1;
        for (let w = 0; w < chs.length; w++) {
            const ch = chs[w];
            if (w === 0) v += ch.max - ch.min;
            else v += ch.max - ch.min + 1;
            if (count > v) { ci++; off += ch.max - ch.min + 1; }
            else break;
        }
        if (ci >= chs.length) { out.set(key, { channel: 0, pixelId: 0 }); continue; }
        out.set(key, { channel: chs[ci].name, pixelId: chs[ci].min + count - off });
    }
    return out; // Map<itemKey, {channel, pixelId}>
}

    return { numToLetter, letterToNum, gridPos, zoneIndexOffset, localIndex, rowLabel, colLabel, buildLabelMap, assignRunningNumbers, buildOrder, assignChannels };
});
