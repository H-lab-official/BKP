// ============================================================
// Topbar — แถบบน: presence, ปุ่มคำสั่ง, เชื่อมต่อ
// ============================================================
import { state, colorOf, initials } from '../core/store.js';
import { api } from '../core/api.js';

export function renderPresence(box) {
    box.innerHTML = '';
    for (const u of state.users) {
        const el = document.createElement('div');
        el.className = 'avatar' + (u.clientId === state.clientId ? ' me' : '');
        el.style.background = colorOf(u.user || u.clientId);
        el.title = `${u.user || 'ไม่ระบุชื่อ'}${u.zone ? ' — ' + u.zone : ''}`;
        el.textContent = initials(u.user || '?');
        box.appendChild(el);
    }
}

export function setConnStatus(status) {
    const el = document.getElementById('conn');
    el.className = 'conn ' + (status === 'live' ? 'live' : 'down');
    document.getElementById('connText').textContent = status === 'live' ? 'สด' : 'ขาดการเชื่อมต่อ';
}

/**
 * ผูกปุ่มในแถบบน
 * handlers: { onViewChange, onZoom, onSeatIdChange, onUserChange, onLoadApi, onImportPixel,
 *             onPush, onPreview, onPublish, onAutoNumber, onAddZone, onToggleLog }
 */
export function bindTopbar(handlers) {
    document.getElementById('viewToggle').addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (b) handlers.onViewChange?.(b.dataset.view);
    });

    document.getElementById('btnLoadApi').addEventListener('click', () => handlers.onLoadApi?.());
    document.getElementById('btnImportPixel').addEventListener('click', () => handlers.onImportPixel?.());
    document.getElementById('btnPush').addEventListener('click', () => handlers.onPush?.());
    document.getElementById('btnPreview').addEventListener('click', () => handlers.onPreview?.());
    document.getElementById('btnPublish').addEventListener('click', () => handlers.onPublish?.());
    document.getElementById('btnAutoNumberAll').addEventListener('click', () => handlers.onAutoNumber?.());
    document.getElementById('btnAddZone').addEventListener('click', () => handlers.onAddZone?.());
    document.getElementById('btnToggleLog').addEventListener('click', () => handlers.onToggleLog?.());

    document.getElementById('seatId').addEventListener('change', (e) => handlers.onSeatIdChange?.(e.target.value.trim()));
    document.getElementById('seatName').addEventListener('input', (e) => { state.seatName = e.target.value; });
}

export function bindZoomSeg(onZoom) {
    const seg = document.getElementById('zoomSeg');
    seg.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        onZoom?.(parseInt(b.dataset.zoom) || 24);
    });
}
