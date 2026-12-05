// ============================================================
// UI helpers — toast, log, escapeHtml, สีผู้ใช้
// ============================================================
const $ = (sel) => document.querySelector(sel);

let toastTimer = null;

export function toast(msg, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.textContent = msg;
    $('#toastRoot').appendChild(el);
    clearTimeout(toastTimer);
    setTimeout(() => el.remove(), 4200);
}

export function log(msg, kind = 'info') {
    const el = document.createElement('div');
    el.className = 'l-' + kind;
    el.textContent = `[${new Date().toLocaleTimeString('th-TH', { hour12: false })}] ${msg}`;
    const box = $('#log');
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
    while (box.children.length > 120) box.removeChild(box.firstChild);
}

export function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
}

export function num(v, fallback = 0) {
    const n = parseInt(v);
    return Number.isFinite(n) ? n : fallback;
}
