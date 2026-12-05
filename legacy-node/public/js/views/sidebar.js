// ============================================================
// Sidebar — รายการ Zone (สถานะ/ล็อก/จำนวนที่นั่ง)
// ============================================================
import { state, zoneList } from '../core/store.js';
import { escapeHtml } from '../core/ui.js';

export function renderSidebar(listEl, onFocus) {
    const zones = zoneList();
    listEl.innerHTML = '';
    if (!zones.length) {
        listEl.innerHTML = '<div class="hint" style="padding:6px">ยังไม่มีโซน</div>';
        return;
    }
    for (const z of zones) {
        const zd = z.zone_data || {};
        const items = zd.items || [];
        const count = (st) => items.filter((i) => (i.status || (i.ignore ? 'removed' : 'free')) === st).length;
        const locks = [...state.locks.values()].filter((l) => l.area === z.area).length;

        const el = document.createElement('div');
        el.className = 'zone-item' + (state.activeZoneId === z.id ? ' active' : '');
        el.innerHTML = `
      <div class="z-head">
        <span class="z-area">${escapeHtml(z.area)}</span>
        <span class="grow"></span>
        ${locks ? `<span class="pill lock">${locks}</span>` : ''}
        <span class="pill ${z.status === 'posted' ? 'posted' : 'draft'}">${z.status || 'draft'}</span>
      </div>
      <div class="z-meta">
        <span>${zd.row || 0}×${zd.column || 0}</span>
        <span>${items.length} ที่นั่ง</span>
        <span class="pill free">${count('free')}</span>
        <span class="pill booked">${count('booked')}</span>
        <span class="pill removed">${count('removed')}</span>
      </div>`;
        el.addEventListener('click', () => onFocus(z.id));
        listEl.appendChild(el);
    }
}
