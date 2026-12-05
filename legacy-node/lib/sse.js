// ============================================================
// SSE Hub — ช่องทาง realtime + presence + broadcast ให้ทุก route
// ============================================================
const db = require('../db');

const clients = new Map(); // clientId -> { id, user, zone, seatId, res, since }
let seq = 0;

function nextClientId() {
    return 'c' + (++seq) + '-' + Date.now().toString(36);
}

function sseSend(client, event, data) {
    try {
        client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch (e) { /* client หลุดไปแล้ว */ }
}

function broadcast(event, data, filter) {
    for (const c of clients.values()) {
        if (filter && !filter(c)) continue;
        sseSend(c, event, data);
    }
}

function presenceList() {
    return [...clients.values()].map(c => ({
        clientId: c.id, user: c.user, zone: c.zone, seatId: c.seatId, since: c.since
    }));
}

function broadcastPresence() {
    broadcast('presence', { users: presenceList() });
}

// ส่งรายการ lock ทั้งหมดของ seat ให้ทุกคนที่ดู seat นั้น
async function broadcastLocks(seatId) {
    try {
        const locks = await db.getLocks(seatId);
        broadcast('locks', { seatId, locks });
    } catch (e) { /* ignore */ }
}

// แจ้งทุกคนว่าโซนนี้เปลี่ยนแปลง
function broadcastZone(zone) {
    broadcast('zone_update', { zone });
}

// ลบ lock ที่หมดอายุ แล้วแจ้ง client ที่ดู seat นั้น (ไม่งั้น client จะขึ้นว่า "กำลังแก้" ค้างตลอด)
async function sweepExpiredLocks() {
    try {
        const removed = await db.cleanExpiredLocks();
        const seats = [...new Set(removed.map((r) => r.seat_id))];
        for (const seatId of seats) await broadcastLocks(seatId);
    } catch (e) { /* ignore */ }
}

module.exports = {
    clients, nextClientId, sseSend, broadcast,
    presenceList, broadcastPresence, broadcastLocks, broadcastZone, sweepExpiredLocks
};
