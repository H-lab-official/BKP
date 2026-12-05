// ============================================================
// Locks — จับล็อกที่นั่งที่กำลังแก้ (กันคนอื่นแก้ทันที)
// ============================================================
import { api } from './api.js';
import { state } from './store.js';
import { toast } from './ui.js';

let lockedKey = null;   // 'area:itemKey' ที่เราถืออยู่
let lockTimer = null;

export function currentLockKey() { return lockedKey; }

export async function lockCell(cell) {
    const zone = state.activeZoneId != null ? state.zones.get(state.activeZoneId) : null;
    if (!zone) return;
    const key = `${zone.area}:${cell.idx}`;
    if (lockedKey === key) return;
    await releaseLock();
    try {
        const res = await api.lock({
            seatId: state.seatId, area: zone.area, itemKey: String(cell.idx),
            user: state.user, clientId: state.clientId
        });
        if (res.ok) lockedKey = key;
        else toast(`ที่นั่งนี้กำลังถูก ${res.holder?.user_name || 'คนอื่น'} แก้อยู่`, 'err');
    } catch (e) { /* ignore */ }
}

export async function releaseLock() {
    if (!lockedKey) return;
    const [area, itemKey] = lockedKey.split(':');
    try {
        await api.unlock({ seatId: state.seatId, area, itemKey, clientId: state.clientId });
    } catch (e) { }
    lockedKey = null;
}

export function startLockHeartbeat() {
    clearInterval(lockTimer);
    lockTimer = setInterval(() => {
        if (!lockedKey) return;
        const [area, itemKey] = lockedKey.split(':');
        api.lock({
            seatId: state.seatId, area, itemKey, user: state.user, clientId: state.clientId, ttl: 45
        }).catch(() => { });
    }, 15000);
}
