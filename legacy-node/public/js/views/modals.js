// ============================================================
// Modals — โหลด seat / Import pixel / Push A→B / Preview & Publish
// ============================================================
import { api } from '../core/api.js';
import { escapeHtml } from '../core/ui.js';
import { ctx } from '../core/context.js';
import { previewPayload, publishSeat, pushZones } from '../services/publisher.js';

const root = () => document.getElementById('modalRoot');

export function openModal({ title, bodyHTML, actions = [], wide = false, onMount }) {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}">
      <div class="modal-head"><h3>${title}</h3><span class="grow"></span>
        <button class="btn sm ghost" data-close>✕</button></div>
      <div class="modal-body">${bodyHTML}</div>
      <div class="modal-foot">
        ${actions.map((a, i) => `<button class="btn ${a.cls || ''}" data-act="${i}">${a.label}</button>`).join('')}
      </div>
    </div>`;
    root().appendChild(wrap);
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.querySelector('[data-close]').addEventListener('click', close);
    actions.forEach((a, i) => {
        wrap.querySelector(`[data-act="${i}"]`).addEventListener('click', async () => {
            const keep = await a.onClick?.({ close, modal: wrap });
            if (!keep) close();
        });
    });
    onMount?.(wrap, close);
    return { close, wrap };
}

// ---------------- โหลด seat จาก API ----------------
export function loadFromApiModal() {
    openModal({
        title: 'โหลดข้อมูล Seat จาก API',
        bodyHTML: '<div class="hint">กำลังโหลดรายชื่อ seat…</div>',
        actions: [{ label: 'ปิด', cls: 'ghost' }]
    });
    api.proxySeats().then((list) => {
        const seats = Array.isArray(list) ? list : (list.result || []);
        const body = document.querySelector('.modal-body');
        if (!body) return;
        if (!seats.length) { body.innerHTML = '<div class="hint">ไม่พบ seat ใน API</div>'; return; }
        body.innerHTML = `
      <div class="hint">เลือก seat ที่ต้องการ — ระบบจะดึงโซนทั้งหมดมาบันทึกลง DB (ข้อมูลเดิมใน DB จะถูกอัปเดต ไม่ลบ)</div>
      <table style="width:100%;border-collapse:collapse;font-size:12.5px">
        <tbody>
        ${seats.map((s) => {
            const id = s.model?.ID ?? s.ID;
            const zc = (s.zoning || []).length;
            return `<tr style="border-bottom:1px solid var(--line-soft)">
            <td style="padding:6px 4px;width:60px"><b>${id}</b></td>
            <td style="padding:6px 4px">${escapeHtml(s.name || '(ไม่มีชื่อ)')}</td>
            <td style="padding:6px 4px;width:110px;color:var(--text-mute)">${s.seatCount ?? 0} seats</td>
            <td style="padding:6px 4px;width:90px;color:var(--text-mute)">${zc ? zc + ' zones' : ''}</td>
            <td style="padding:6px 4px;width:90px;text-align:right">
              <button class="btn sm" data-seat="${id}">โหลด</button></td>
          </tr>`;
        }).join('')}
        </tbody>
      </table>`;
        body.querySelectorAll('[data-seat]').forEach((b) => {
            b.addEventListener('click', async () => {
                b.disabled = true; b.textContent = 'กำลังโหลด…';
                await ctx.loadSeatIntoDb(b.dataset.seat);
                b.textContent = 'โหลดแล้ว ✓';
            });
        });
    }).catch((e) => {
        const body = document.querySelector('.modal-body');
        if (body) body.innerHTML = `<div class="hint" style="color:#ff9a9a">โหลดรายชื่อ seat ไม่สำเร็จ: ${escapeHtml(e.message)}</div>`;
    });
}

// ---------------- Import จาก Pixel ----------------
export function importPixelModal() {
    const tag = prompt('Pixel Tag (เช่น PP KRIT day1):', '');
    if (!tag) return;
    openModal({
        title: 'Import โซนจาก Pixel Registration API',
        bodyHTML: `<div class="hint">กำลังดึงข้อมูล pixel ของ “${escapeHtml(tag)}” …</div>`,
        actions: [{ label: 'ปิด', cls: 'ghost' }]
    });
    api.proxyPixel(tag).then((data) => {
        const areas = Array.isArray(data) ? data : (data.data || []);
        const body = document.querySelector('.modal-body');
        if (!body) return;
        if (!areas.length) { body.innerHTML = '<div class="hint">ไม่พบข้อมูลสำหรับ tag นี้</div>'; return; }
        body.innerHTML = `<div class="hint">พบ ${areas.length} โซน — กด “นำเข้า” เพื่อสร้างโซนใน DB</div>`;
        const foot = document.querySelector('.modal-foot');
        const btn = document.createElement('button');
        btn.className = 'btn gold';
        btn.textContent = 'นำเข้าทั้งหมด';
        btn.addEventListener('click', async () => {
            btn.disabled = true; btn.textContent = 'กำลังนำเข้า…';
            const n = await ctx.importPixelAreas(areas);
            btn.textContent = `นำเข้าแล้ว ${n} โซน ✓`;
        });
        foot.insertBefore(btn, foot.firstChild);
    }).catch((e) => {
        const body = document.querySelector('.modal-body');
        if (body) body.innerHTML = `<div class="hint" style="color:#ff9a9a">ดึงข้อมูลไม่สำเร็จ: ${escapeHtml(e.message)}</div>`;
    });
}

// ---------------- Push โซน A -> B ----------------
export function pushModal() {
    openModal({
        title: 'Push โซนจาก Seat A → Seat B',
        bodyHTML: `
      <div class="row">
        <div class="field"><label>แหล่งข้อมูล A</label>
          <select id="pushSrc">
            <option value="db">จาก DB (seat ปัจจุบัน)</option>
            <option value="api">จาก API</option>
            <option value="seatid">จาก SEAT ID</option>
          </select></div>
        <div class="field"><label>Seat A</label><input id="pushA" type="text" value="${escapeHtml(ctx.seatId())}" /></div>
        <div class="field"><label>Seat B</label><input id="pushB" type="text" placeholder="7" /></div>
      </div>
      <label class="row tight"><input type="checkbox" id="pushOver" /> เขียนทับโซนที่ซ้ำ</label>
      <div class="hint">โซนที่ Seat B มี area ซ้ำ จะถูกข้าม (หรือเขียนทับถ้าเลือกไว้)</div>`,
        actions: [
            { label: 'ยกเลิก', cls: 'ghost' },
            {
                label: 'Push', cls: 'primary', onClick: async ({ modal }) => {
                    const mode = modal.querySelector('#pushSrc').value;
                    const a = modal.querySelector('#pushA').value.trim();
                    const b = modal.querySelector('#pushB').value.trim();
                    const overwrite = modal.querySelector('#pushOver').checked;
                    if (!a || !b) { ctx.toast('กรุณากรอก Seat A และ Seat B', 'err'); return true; }
                    try {
                        if (mode === 'api') {
                            const d = await api.proxySeat(a);
                            const data = d.data || d;
                            const n = await ctx.importSeatZones(a, data.zoning || []);
                            ctx.toast(`ดึงจาก API แล้ว ${n} โซน`, 'ok');
                        }
                        const res = await pushZones({ sourceSeatId: a, targetSeatId: b, overwrite });
                        ctx.toast(res.message || 'Push สำเร็จ', 'ok');
                    } catch (e) { ctx.toast('Push ไม่สำเร็จ: ' + e.message, 'err'); return true; }
                }
            }
        ]
    });
}

// ---------------- Preview / Publish ----------------
export function publishModal({ publish = false } = {}) {
    const seatId = ctx.seatId();
    openModal({
        title: publish ? 'Publish ขึ้น API (เขียนข้อมูลจริง)' : 'Preview — payload ที่จะส่งขึ้น API',
        wide: true,
        bodyHTML: '<div class="hint">กำลังสร้าง payload…</div>',
        actions: publish ? [
            { label: 'ยกเลิก', cls: 'ghost' },
            {
                label: 'ยืนยัน Publish', cls: 'gold', onClick: async () => {
                    try {
                        const res = await publishSeat();
                        if (res.success) ctx.toast('Publish สำเร็จ', 'ok');
                        else ctx.toast('Publish ไม่สำเร็จ: HTTP ' + res.apiStatus, 'err');
                        await ctx.reload();
                    } catch (e) { ctx.toast('Publish ผิดพลาด: ' + e.message, 'err'); }
                }
            }
        ] : [{ label: 'ปิด', cls: 'ghost' }]
    });

    previewPayload().then((res) => {
        const body = document.querySelector('.modal-body');
        if (!body) return;
        const b = res.sentBody;
        body.innerHTML = `
      <div class="row">
        <span class="pill">โซน ${b?.zoning?.length ?? 0}</span>
        <span class="pill">ที่นั่ง ${b?.seatCount ?? 0}</span>
        <span class="pill">idCount ${b?.idCount ?? 0}</span>
        <span class="pill">maxChannel ${b?.maxChannel ?? '-'}</span>
        ${res.dryRun ? '<span class="pill free">DRY RUN — ยังไม่ส่งจริง</span>' : ''}
      </div>
      <pre class="code">${escapeHtml(JSON.stringify(b, null, 2))}</pre>`;
    }).catch((e) => {
        const body = document.querySelector('.modal-body');
        if (body) body.innerHTML = `<div class="hint" style="color:#ff9a9a">${escapeHtml(e.message)}</div>`;
    });
}
