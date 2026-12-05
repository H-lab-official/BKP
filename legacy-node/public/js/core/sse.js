// ============================================================
// SSE client — realtime sync + presence
// ============================================================
let es = null;
let retry = 0;

export function connectSSE(seatId, user, handlers) {
    if (es) { es.close(); es = null; }
    const url = `/api/events?seat_id=${encodeURIComponent(seatId)}&user=${encodeURIComponent(user || '')}`;
    es = new EventSource(url);

    es.onopen = () => {
        retry = 0;
        handlers.onStatus?.('live');
    };
    es.onerror = () => {
        handlers.onStatus?.('down');
        // EventSource reconnect เองอยู่แล้ว แต่ถ้าหลุดเรื่อย ๆ ให้เปิดใหม่
        retry++;
        if (retry > 5) {
            es?.close();
            setTimeout(() => connectSSE(seatId, user, handlers), 3000);
        }
    };

    ['hello', 'zone_update', 'locks', 'presence', 'workspace_reset'].forEach((evt) => {
        es.addEventListener(evt, (e) => {
            let data = {};
            try { data = JSON.parse(e.data); } catch (err) { }
            handlers.onEvent?.(evt, data);
        });
    });

    return es;
}

export function disconnectSSE() {
    if (es) { es.close(); es = null; }
}
