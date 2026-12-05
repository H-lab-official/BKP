// ============================================================
// API client — ห่อ fetch ไว้ที่เดียว (โยน error พร้อม status/data)
// ============================================================
async function j(url, opts) {
    const res = await fetch(url, opts);
    if (res.status === 401 && !url.startsWith('/api/auth/login')) {
        location.replace('/login');
    }
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { raw: text }; }
    if (!res.ok) {
        const err = new Error(data.error || res.statusText || ('HTTP ' + res.status));
        err.status = res.status;
        err.data = data;
        throw err;
    }
    return data;
}

const post = (url, body) => j(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});
const put = (url, body) => j(url, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});
const del = (url, body) => j(url, {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {})
});

export const api = {
    // collaboration
    plan: (seatId) => j(`/api/plan?seat_id=${encodeURIComponent(seatId)}`),
    locks: (seatId) => j(`/api/locks?seat_id=${encodeURIComponent(seatId)}`),
    lock: (payload) => post('/api/locks', payload),
    unlock: (payload) => del('/api/locks', payload),
    presence: (payload) => post('/api/presence', payload),

    // zone data
    zones: (seatId) => j(`/api/zones?seat_id=${encodeURIComponent(seatId)}`),
    saveZone: (payload) => post('/api/zones', payload),
    deleteZone: (id) => del(`/api/zones/${id}`),
    updateItems: (zoneId, baseVersion, updates) => post(`/api/zones/${zoneId}/items`, { baseVersion, updates }),
    updateMeta: (zoneId, baseVersion, patch) => put(`/api/zones/${zoneId}/meta`, { baseVersion, patch }),
    regenerate: (zoneId, body) => post(`/api/zones/${zoneId}/regenerate`, body),
    assignChannels: (zoneId, body) => post(`/api/zones/${zoneId}/assign-channels`, body),
    labels: (body) => post('/api/numbering/labels', body),
    runningNumbers: (body) => post('/api/numbering/running', body),

    // API จริง
    proxySeat: (id) => j(`/api/proxy/seat?id=${encodeURIComponent(id)}`),
    proxySeats: () => j('/api/proxy/seats'),
    proxyPixel: (tag) => j(`/api/proxy/pixel?tag=${encodeURIComponent(tag)}`),
    publish: (body) => post('/api/publish', body),
    copyZones: (body) => post('/api/zones/copy', body)
};

export { j };
