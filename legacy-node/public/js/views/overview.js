// ============================================================
// Overview — ภาพรวมทุกโซน (mini map + สถานะ)
// ============================================================
import { state, zoneList, itemsByPos } from '../core/store.js';
import { escapeHtml } from '../core/ui.js';

const COLORS = {
    free: '#1b2540',
    booked: '#4a3a10',
    removed: '#2a1620',
    locked: '#7a5cc8'
};

export function renderOverview(root, { onFocus }) {
    const zones = zoneList();
    root.innerHTML = '';

    if (!zones.length) {
        root.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
            <div class="big">ยังไม่มี Zone ใน seat นี้</div>
            <div>กด “โหลด API” หรือ “Import Pixel” เพื่อเริ่ม</div>
        </div>`;
        return;
    }

    for (const zone of zones) {
        const card = document.createElement('div');
        card.className = 'zone-card';
        card.dataset.zoneId = zone.id;

        const zd = zone.zone_data || {};
        const rows = parseInt(zd.row) || 0;
        const cols = parseInt(zd.column) || 0;
        const items = zd.items || [];
        const counts = { free: 0, booked: 0, removed: 0 };
        items.forEach((it) => {
            const st = it.status || (it.ignore ? 'removed' : 'free');
            counts[st] = (counts[st] || 0) + 1;
        });
        const hasNo = items.filter((i) => i.seatNo != null && i.seatNo !== '').length;
        const hasCh = items.filter((i) => i.channel).length;
        const locks = [...state.locks.values()].filter((l) => l.area === zone.area).length;

        card.innerHTML = `
      <div class="zc-head">
        <span class="zc-area">${escapeHtml(zone.area)}</span>
        <span class="pill ${zone.status === 'posted' ? 'posted' : 'draft'}">${zone.status || 'draft'}</span>
        ${locks ? `<span class="pill lock">${locks} ถูกแก้</span>` : ''}
        <span class="grow"></span>
        <span class="hint">${rows}×${cols}</span>
      </div>
      <canvas height="140"></canvas>
      <div class="zc-stats">
        <span>ที่นั่ง <b>${items.length}</b></span>
        <span>มีเลข <b>${hasNo}</b></span>
        <span>ผูก ch <b>${hasCh}</b></span>
        <span>ว่าง <b>${counts.free || 0}</b></span>
        <span>จอง <b>${counts.booked || 0}</b></span>
        <span>ตัด <b>${counts.removed || 0}</b></span>
      </div>`;

        const canvas = card.querySelector('canvas');
        drawMini(canvas, zone);

        canvas.addEventListener('click', () => onFocus(zone.id));
        card.querySelector('.zc-head').addEventListener('click', () => onFocus(zone.id));
        root.appendChild(card);
    }
}

function drawMini(canvas, zone) {
    const zd = zone.zone_data || {};
    const rows = Math.max(1, parseInt(zd.row) || 1);
    const cols = Math.max(1, parseInt(zd.column) || 1);
    const items = zd.items || [];

    const cssW = canvas.parentElement.clientWidth || 300;
    const w = Math.max(80, Math.floor(cssW));
    const h = Math.max(60, Math.min(190, Math.round(w * (rows / cols) * 0.6) || 140));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.height = h + 'px';
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, w, h);

    // วาดลง canvas ขนาดเท่ากริดแล้วย่อขยาย (เร็วกว่าวาดทีละชิ้นเมื่อข้อมูลเยอะ)
    const off = document.createElement('canvas');
    off.width = cols; off.height = rows;
    const octx = off.getContext('2d');
    const img = octx.createImageData(cols, rows);
    const byPos = itemsByPos(zone);
    const rgb = {
        free: [47, 74, 122],
        booked: [138, 106, 24],
        removed: [90, 40, 52]
    };
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const it = byPos.get(String(r * cols + c));
            const st = it ? (it.status || (it.ignore ? 'removed' : 'free')) : null;
            const color = st ? rgb[st] : [11, 17, 32];
            const p = ((r * cols + c) * 4);
            img.data[p] = color[0]; img.data[p + 1] = color[1]; img.data[p + 2] = color[2]; img.data[p + 3] = 255;
        }
    }
    octx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    const scale = Math.min(w / cols, h / rows);
    const dw = cols * scale, dh = rows * scale;
    ctx.drawImage(off, (w - dw) / 2, (h - dh) / 2, dw, dh);
}
