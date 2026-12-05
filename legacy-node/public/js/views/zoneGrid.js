// ============================================================
// Zone Grid — ตารางที่นั่งของโซน (virtualized DOM) + เลือกเป็นกลุ่ม
// ============================================================
import { state, itemsByPos, lockOwner } from '../core/store.js';
import { escapeHtml } from '../core/ui.js';
import { GRID } from '../config.js';

const HEAD_TOP = GRID.headTop;
const HEAD_LEFT = GRID.headLeft;
const BUFFER = GRID.buffer;

export function createGrid({ viewport, inner, onSelection, onActivate }) {
    const headCol = document.createElement('div');
    const headRow = document.createElement('div');
    const headCorner = document.createElement('div');
    headCol.className = 'grid-head col';
    headRow.className = 'grid-head row';
    headCorner.className = 'grid-head corner';

    // เลเยอร์หัวตารางลอยอยู่บน viewport (ไม่เลื่อนตาม content)
    Object.assign(headCol.style, {
        position: 'absolute', top: '0', left: HEAD_LEFT + 'px', right: '0', height: HEAD_TOP + 'px',
        overflow: 'hidden', pointerEvents: 'none', zIndex: '2'
    });
    Object.assign(headRow.style, {
        position: 'absolute', top: HEAD_TOP + 'px', left: '0', bottom: '0', width: HEAD_LEFT + 'px',
        overflow: 'hidden', pointerEvents: 'none', zIndex: '2'
    });

    const wrap = viewport.parentElement;
    wrap.appendChild(headCol);
    wrap.appendChild(headRow);
    wrap.appendChild(headCorner);

    let zone = null;
    let rows = 0, cols = 0, cell = state.zoom;
    let lastRange = { r0: -1, r1: -1, c0: -1, c1: -1 };
    let dragging = false;

    // ---------------- geometry ----------------
    function cellAt(clientX, clientY) {
        const rect = viewport.getBoundingClientRect();
        const x = clientX - rect.left + viewport.scrollLeft - HEAD_LEFT;
        const y = clientY - rect.top + viewport.scrollTop - HEAD_TOP;
        const c = Math.floor(x / cell);
        const r = Math.floor(y / cell);
        if (r < 0 || c < 0 || r >= rows || c >= cols) return null;
        return { r, c };
    }

    // ---------------- render ----------------
    function render() {
        zone = state.activeZoneId != null ? state.zones.get(state.activeZoneId) : null;
        if (!zone) {
            inner.innerHTML = '<div class="grid-empty">เลือกโซนจากรายการซ้าย หรือกด “ภาพรวมทุก Zone”</div>';
            headCol.innerHTML = ''; headRow.innerHTML = '';
            lastRange = { r0: -1, r1: -1, c0: -1, c1: -1 };
            return;
        }
        const zd = zone.zone_data || {};
        rows = Math.max(0, parseInt(zd.row) || 0);
        cols = Math.max(0, parseInt(zd.column) || 0);
        cell = state.zoom;

        inner.style.width = (HEAD_LEFT + cols * cell) + 'px';
        inner.style.height = (HEAD_TOP + rows * cell) + 'px';
        if (!rows || !cols) {
            inner.innerHTML = '<div class="grid-empty">โซนนี้ยังไม่มีขนาดกริด — ตั้งค่าแถว/คอลัมน์ที่แถบด้านซ้าย</div>';
            lastRange = { r0: -1, r1: -1, c0: -1, c1: -1 };
            renderHeaders();
            return;
        }
        inner.innerHTML = '';
        lastRange = { r0: -1, r1: -1, c0: -1, c1: -1 };
        renderHeaders();
        renderCells(true);
    }

    function visibleRange() {
        return {
            r0: Math.max(0, Math.floor(viewport.scrollTop / cell) - BUFFER),
            r1: Math.min(rows - 1, Math.floor((viewport.scrollTop + viewport.clientHeight - HEAD_TOP) / cell) + BUFFER),
            c0: Math.max(0, Math.floor(viewport.scrollLeft / cell) - BUFFER),
            c1: Math.min(cols - 1, Math.floor((viewport.scrollLeft + viewport.clientWidth - HEAD_LEFT) / cell) + BUFFER)
        };
    }

    function renderHeaders() {
        if (!zone || !rows || !cols) { headCol.innerHTML = ''; headRow.innerHTML = ''; return; }
        const zd = zone.zone_data || {};
        const cfg = {
            rowFormat: zd.rowFormat || 'tb_asc', colFormat: zd.colFormat || 'lr_asc',
            rowStart: zd.rowStart || 'A', colStart: zd.colStart || '1', rowLetterMode: zd.rowLetterMode || 'a'
        };
        const N = window.SeatNumbering;
        const { r0, r1, c0, c1 } = visibleRange();

        let h = '';
        for (let c = c0; c <= c1; c++) {
            const label = N.colLabel(0, c, rows, cols, cfg);
            h += `<div style="position:absolute;left:${c * cell}px;width:${cell}px;top:0;height:${HEAD_TOP}px;display:grid;place-items:center;">${label}</div>`;
        }
        headCol.innerHTML = h;

        h = '';
        for (let r = r0; r <= r1; r++) {
            const label = N.rowLabel(r, 0, rows, cols, cfg);
            h += `<div style="position:absolute;top:${r * cell}px;height:${cell}px;left:0;width:${HEAD_LEFT}px;display:grid;place-items:center;">${label}</div>`;
        }
        headRow.innerHTML = h;

        // เลื่อนตาม scroll
        headCol.style.transform = `translateX(${-viewport.scrollLeft}px)`;
        headRow.style.transform = `translateY(${-viewport.scrollTop}px)`;
    }

    function renderCells(force) {
        if (!rows || !cols) return;
        const { r0, r1, c0, c1 } = visibleRange();
        if (!force && r0 === lastRange.r0 && r1 === lastRange.r1 && c0 === lastRange.c0 && c1 === lastRange.c1) {
            paintCells();
            return;
        }
        lastRange = { r0, r1, c0, c1 };

        const byPos = itemsByPos(zone);
        const frag = document.createDocumentFragment();
        const tiny = cell < 19;
        const rich = cell >= 32;
        for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
                const pos = r * cols + c;
                const item = byPos.get(String(pos));
                const d = document.createElement('div');
                d.className = 'cell' + (tiny ? ' tiny' : '');
                d.dataset.r = r; d.dataset.c = c;
                // dataset.idx = idIndex จริงของที่นั่ง (ระดับ seat) ใช้ตอนล็อก/อัปเดต
                d.dataset.idx = item ? (item.idIndex ?? '') : '';
                d.dataset.pos = pos;
                d.style.left = (HEAD_LEFT + c * cell) + 'px';
                d.style.top = (HEAD_TOP + r * cell) + 'px';
                d.style.width = cell + 'px';
                d.style.height = cell + 'px';
                if (!item) { d.style.visibility = 'hidden'; }
                else {
                    const st = item.status || (item.ignore ? 'removed' : 'free');
                    d.classList.add(st);
                    d.dataset.status = st;
                    const label = item.name || '';
                    // ช่องเล็ก: ตัด prefix ชื่อโซนออก เช่น "VIP15,1,1" -> "1,1"
                    const short = label.includes(',') ? label.slice(label.indexOf(',') + 1) : label;
                    const show = cell >= 34 ? label : short;
                    const no = item.seatNo != null && item.seatNo !== '' ? item.seatNo : '';
                    const ch = item.channel ? 'ch' + item.channel : '';
                    d.innerHTML = tiny
                        ? ''
                        : `<span class="lbl">${escapeHtml(show)}</span>` +
                        (rich && no ? `<span class="no">#${no}</span>` : '') +
                        (rich && ch ? `<span class="ch">${ch}</span>` : '');
                    d.title = `${label}${no ? '  #' + no : ''}${ch ? '  ' + ch : ''}`;
                }
                frag.appendChild(d);
            }
        }
        inner.innerHTML = '';
        inner.appendChild(frag);
        paintCells();
    }

    // อัปเดตสีของเซลล์ที่เลือก / ถูกล็อก โดยไม่ต้อง rebuild ทั้งหมด
    function paintCells() {
        const sel = state.selection;
        const area = zone?.area;
        const cells = inner.querySelectorAll('.cell');
        for (const el of cells) {
            const r = +el.dataset.r, c = +el.dataset.c, idx = el.dataset.idx;
            let selected = false;
            if (sel && sel.area === area) {
                selected = r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2;
            }
            el.classList.toggle('sel', selected);
            const lk = lockOwner(area, idx);
            el.classList.toggle('locked', !!lk && lk.client_id !== state.clientId);
            el.classList.toggle('mine', !!lk && lk.client_id === state.clientId);
            const st = el.dataset.status;
            if (st) el.classList.toggle('booked', st === 'booked');
            el.classList.toggle('removed', st === 'removed');
            el.classList.toggle('free', st === 'free');
        }
    }

    // ---------------- selection ----------------
    function setSel(r1, c1, r2, c2) {
        if (r1 > r2) [r1, r2] = [r2, r1];
        if (c1 > c2) [c1, c2] = [c2, c1];
        state.selection = { area: zone?.area, r1, c1, r2, c2 };
        paintCells();
        onSelection?.(state.selection);
    }

    viewport.addEventListener('pointerdown', (ev) => {
        const t = ev.target.closest('.cell');
        if (!t || !zone) return;
        const r = +t.dataset.r, c = +t.dataset.c;
        dragging = true;
        viewport.setPointerCapture?.(ev.pointerId);
        if (ev.shiftKey && state.anchor) {
            setSel(state.anchor.r, state.anchor.c, r, c);
        } else {
            state.anchor = { r, c };
            setSel(r, c, r, c);
            // ล็อกเฉพาะช่องที่มีที่นั่งจริง (dataset.idx = idIndex ระดับ seat)
            if (t.dataset.idx !== '') onActivate?.({ r, c, idx: t.dataset.idx });
        }
        ev.preventDefault();
    });

    viewport.addEventListener('pointermove', (ev) => {
        if (!dragging) return;
        const p = cellAt(ev.clientX, ev.clientY);
        if (!p || !state.anchor) return;
        setSel(state.anchor.r, state.anchor.c, p.r, p.c);
    });

    window.addEventListener('pointerup', (ev) => {
        if (!dragging) return;
        dragging = false;
        const p = cellAt(ev.clientX, ev.clientY);
        if (p && state.anchor) setSel(state.anchor.r, state.anchor.c, p.r, p.c);
    });

    viewport.addEventListener('scroll', () => {
        renderHeaders();
        renderCells(false);
    });

    function fit() {
        if (!rows || !cols) return;
        const w = (viewport.clientWidth - HEAD_LEFT - 10) / cols;
        const h = (viewport.clientHeight - HEAD_TOP - 10) / rows;
        const size = Math.max(GRID.minCell, Math.min(GRID.maxCell, Math.floor(Math.min(w, h))));
        state.zoom = size;
        render();
        onSelection?.(state.selection);
    }

    function focusZone() {
        viewport.scrollTop = 0;
        viewport.scrollLeft = 0;
        renderHeaders();
        renderCells(true);
    }

    return { render, fit, focusZone, paintCells, get zone() { return zone; } };
}
