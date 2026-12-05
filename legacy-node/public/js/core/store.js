// ============================================================
// Store — สถานะกลาง + pub/sub ง่าย ๆ
// ============================================================
const listeners = new Set();

export const state = {
    clientId: '',
    user: '',
    seatId: '',
    seatName: '',
    maxChannel: 0,
    seatModel: null,
    view: 'overview',        // 'overview' | 'zone'
    activeZoneId: null,
    zones: new Map(),         // id -> { id, area, status, version, zone_data }
    locks: new Map(),         // 'area:itemKey' -> { area, item_key, user_name, client_id }
    users: [],                // presence
    selection: null,          // { area, r1, c1, r2, c2 }
    anchor: null,
    zoom: 24,
    conn: 'connecting',
    logOpen: false
};

export function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

export function emit(reason = '') {
    for (const fn of listeners) {
        try { fn(state, reason); } catch (e) { console.error('[store] listener error', e); }
    }
}

export function update(patch, reason = '') {
    Object.assign(state, patch);
    emit(reason);
}

// ---------- ตัวช่วยจัดการข้อมูลโซน ----------
export function zoneList() {
    return [...state.zones.values()].sort((a, b) => {
        const ta = a.zone_data?.tabOrder ?? 999;
        const tb = b.zone_data?.tabOrder ?? 999;
        if (ta !== tb) return ta - tb;
        return String(a.area).localeCompare(String(b.area));
    });
}

export function getZone(id) { return state.zones.get(id) || null; }

export function activeZone() { return state.activeZoneId != null ? state.zones.get(state.activeZoneId) : null; }

export function itemsOf(zone) {
    const items = zone?.zone_data?.items || [];
    const map = new Map();
    items.forEach((it, i) => map.set(String(it.idIndex ?? i), it));
    return map;
}

// ------------------------------------------------------------
// ตำแหน่งในกริดของแต่ละโซน
// idIndex จาก API เป็นเลขต่อเนื่องทั้ง seat (VIP15: 0-26, VIP16: 26-52, Q: 52-447)
// ตำแหน่งในกริดจึง = idIndex - offset ของโซน (ไม่ใช่ idIndex ตรง ๆ)
// ------------------------------------------------------------
export function zoneOffset(items) {
    let min = Infinity;
    for (const it of items || []) {
        const v = parseInt(it && it.idIndex);
        if (Number.isFinite(v) && v < min) min = v;
    }
    return Number.isFinite(min) ? min : 0;
}

// แผนที่: ตำแหน่งในกริด (0-based) -> item
export function itemsByPos(zone) {
    const items = zone?.zone_data?.items || [];
    const map = new Map();
    if (!items.length) return map;

    const ids = items.map((it) => parseInt(it.idIndex));
    const allValid = ids.every((v) => Number.isFinite(v));
    const min = allValid ? Math.min(...ids) : 0;
    const max = allValid ? Math.max(...ids) : 0;
    // ถ้า idIndex ไม่ต่อเนื่อง (มีที่นั่งถูกลบกลางทาง) ให้ยึดลำดับใน array แทน
    const contiguous = allValid && (max - min + 1) === items.length;

    items.forEach((it, i) => {
        const id = parseInt(it.idIndex);
        const pos = (it.pos != null && Number.isFinite(parseInt(it.pos)))
            ? parseInt(it.pos)
            : (contiguous ? id - min : i);
        map.set(String(pos), it);
    });
    return map;
}

// idIndex จริงของที่นั่งที่อยู่ที่ตำแหน่ง (r, c) ในกริด
export function itemIdAt(zone, r, c) {
    const cols = parseInt(zone?.zone_data?.column) || 0;
    if (!cols) return null;
    const it = itemsByPos(zone).get(String(r * cols + c));
    if (!it) return null;
    const id = parseInt(it.idIndex);
    return Number.isFinite(id) ? id : null;
}

export function lockKey(area, itemKey) { return `${area}:${itemKey}`; }

export function lockOwner(area, itemKey) {
    return state.locks.get(lockKey(area, itemKey)) || null;
}

export function locksOfZone(area) {
    const out = [];
    for (const [k, v] of state.locks) {
        if (v.area === area) out.push({ ...v, key: k });
    }
    return out;
}

// ช่วง Channel ของโซน — อ่านจาก channelsString (JSON) เป็นหลัก
// เพราะฟิลด์ channels ที่มาจาก API เดิมเป็น .NET Hashtable ที่อ่านค่า name/min/max ไม่ได้
export function channelsOf(zone) {
    const zd = zone?.zone_data || {};
    const clean = (arr) => (Array.isArray(arr) ? arr.filter(
        (c) => c && typeof c === 'object' && !c.__type && c.name != null
    ) : []);

    if (typeof zd.channelsString === 'string' && zd.channelsString.trim()) {
        try {
            const parsed = JSON.parse(zd.channelsString);
            const arr = clean(parsed);
            if (arr.length) return arr;
        } catch (e) { /* JSON เสีย — ใช้ channels ต่อ */ }
    }
    return clean(zd.channels);
}

// ---------- สีประจำผู้ใช้ (ใช้กับ avatar + ล็อก) ----------
const PALETTE = ['#ffc531', '#4d8dff', '#2ecc8f', '#a98bff', '#38d3d3', '#ff8f6b', '#ff6b6b', '#7ad0ff', '#e2e85c', '#f57ab0'];
export function colorOf(name) {
    const s = String(name || '?');
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return PALETTE[h % PALETTE.length];
}

export function initials(name) {
    const s = String(name || '?').trim();
    if (!s) return '?';
    return s.length <= 2 ? s.toUpperCase() : s.slice(0, 2).toUpperCase();
}
