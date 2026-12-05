// ============================================================
// Inspector — เครื่องมือกำหนดเลขที่นั่ง/ชื่อ/ช่อง channel/สถานะ (แบบกลุ่ม)
// ============================================================
import { state, activeZone, itemsByPos, lockOwner, colorOf, channelsOf } from '../core/store.js';
import { api } from '../core/api.js';
import { escapeHtml } from '../core/ui.js';
import { ctx } from '../core/context.js';

export function renderInspector(root, force = false) {
    // ถ้าผู้ใช้กำลังพิมพ์อยู่ในช่องกรอกของตัวตรวจ อย่าเขียนทับ (จะทำให้ตัวอักษรหาย)
    const active = document.activeElement;
    if (!force && active && root.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) {
        return;
    }
    const zone = activeZone();
    if (!zone) {
        root.innerHTML = '<div class="panel-body"><div class="hint">เลือกโซนเพื่อเริ่มแก้ไข</div></div>';
        return;
    }
    const zd = zone.zone_data || {};
    const rows = parseInt(zd.row) || 0;
    const cols = parseInt(zd.column) || 0;
    const sel = state.selection;
    const sameZone = sel && sel.area === zone.area;

    let selCount = 0, lockedCount = 0, selFree = 0, selBooked = 0, selRemoved = 0;
    if (sameZone) {
        const byPos = itemsByPos(zone);
        for (let r = sel.r1; r <= sel.r2; r++) {
            for (let c = sel.c1; c <= sel.c2; c++) {
                const it = byPos.get(String(r * cols + c));
                if (!it) continue;
                selCount++;
                const st = it.status || (it.ignore ? 'removed' : 'free');
                if (st === 'booked') selBooked++; else if (st === 'removed') selRemoved++; else selFree++;
                const lk = lockOwner(zone.area, String(it.idIndex));
                if (lk && lk.client_id !== state.clientId) lockedCount++;
            }
        }
    }

    const others = [...state.locks.values()].filter((l) => l.area === zone.area && l.client_id !== state.clientId);

    root.innerHTML = `
    <div class="insp-section">
      <div class="insp-title">โซน</div>
      <div class="kv">
        <div class="k">ชื่อโซน</div><div class="v">${escapeHtml(zone.area)}</div>
        <div class="k">ขนาดกริด</div><div class="v">${rows} แถว × ${cols} คอลัมน์</div>
        <div class="k">ที่นั่งทั้งหมด</div><div class="v">${(zd.items || []).length}</div>
        <div class="k">version</div><div class="v">${zone.version}</div>
      </div>
    </div>

    <div class="insp-section">
      <div class="insp-title">ที่เลือก</div>
      ${sameZone ? `
      <div class="kv">
        <div class="k">จำนวน</div><div class="v">${selCount} ที่นั่ง</div>
        <div class="k">ช่วง</div><div class="v">R${sel.r1 + 1}-${sel.r2 + 1} / C${sel.c1 + 1}-${sel.c2 + 1}</div>
        <div class="k">สถานะ</div><div class="v">ว่าง ${selFree} · จอง ${selBooked} · ตัด ${selRemoved}</div>
        ${lockedCount ? `<div class="k">ล็อกโดยคนอื่น</div><div class="v" style="color:#a98bff">${lockedCount} ช่อง (ข้ามให้อัตโนมัติ)</div>` : ''}
      </div>` : '<div class="hint">ยังไม่ได้เลือกที่นั่ง — ลากเมาส์บนตารางเพื่อเลือกเป็นกลุ่ม</div>'}
    </div>

    <div class="insp-section">
      <div class="insp-title">ชื่อที่นั่ง (Label)</div>
      <div class="hint">ใช้ <span class="mono">{row}</span> <span class="mono">{col}</span> <span class="mono">{area}</span> <span class="mono">{no}</span> ได้</div>
      <div class="row">
        <input id="inspLabelPattern" class="tag-input" style="flex:1" value="${escapeHtml(zd.labelPattern || '{area},{row},{col}')}" />
      </div>
      <div class="row">
        <button class="btn sm" id="btnLabelSel" ${sameZone ? '' : 'disabled'}>ใช้กับที่เลือก</button>
        <button class="btn sm" id="btnLabelZone">ทั้งโซน</button>
      </div>
    </div>

    <div class="insp-section">
      <div class="insp-title">เลขที่นั่งต่อเนื่อง</div>
      <div class="row">
        <input id="inspSeatNoStart" type="number" value="${zd.seatNoStart || 1}" min="0" style="width:90px" />
        <button class="btn sm" id="btnSeatNoSel" ${sameZone ? '' : 'disabled'}>กำหนดให้ที่เลือก</button>
      </div>
      <div class="row">
        <button class="btn sm gold" id="btnSeatNoAll">จัดเลขต่อเนื่องทั้ง Seat</button>
      </div>
      <div class="hint">เรียงตามลำดับโซน (tabOrder) แล้วไล่แถว→คอลัมน์ในแต่ละโซน</div>
    </div>

    <div class="insp-section">
      <div class="insp-title">ช่อง Controller (Channel) + Pixel</div>
      <div class="row">
        <input id="inspChName" type="number" placeholder="name" value="1" style="width:74px" />
        <input id="inspChMin" type="number" placeholder="min" value="1" style="width:74px" />
        <input id="inspChMax" type="number" placeholder="max" value="170" style="width:74px" />
      </div>
      <div class="row">
        <button class="btn sm" id="btnChSel" ${sameZone ? '' : 'disabled'}>ใช้กับที่เลือก</button>
        <button class="btn sm" id="btnChZone">จัดทั้งโซน</button>
      </div>
      <div class="hint">ช่วงที่มีอยู่: ${channelsOf(zone).map((c) => `${c.name}(${c.min}-${c.max})`).join(', ') || '—'}</div>
    </div>

    <div class="insp-section">
      <div class="insp-title">สถานะที่นั่ง</div>
      <div class="chip-row">
        <span class="chip free ${sameZone && selFree ? 'on' : ''}" data-st="free">ว่าง</span>
        <span class="chip booked ${sameZone && selBooked ? 'on' : ''}" data-st="booked">ถูกจอง</span>
        <span class="chip removed ${sameZone && selRemoved ? 'on' : ''}" data-st="removed">ตัดออก</span>
      </div>
      <div class="hint">คลิกเพื่อเปลี่ยนสถานะของที่เลือกทั้งหมด</div>
    </div>

    <div class="insp-section">
      <div class="insp-title">กำลังแก้อยู่</div>
      ${others.length ? others.map((l) => `<div class="kv"><div class="k" style="color:${colorOf(l.user_name)}">${escapeHtml(l.user_name)}</div><div class="v">${escapeHtml(l.item_key)}</div></div>`).join('') : '<div class="hint">ไม่มีใครกำลังแก้โซนนี้</div>'}
    </div>`;

    wire(root, zone, sameZone);
}

function wire(root, zone, sameZone) {
    const cols = parseInt(zone.zone_data?.column) || 0;
    const byPos = itemsByPos(zone);

    // ที่นั่งที่เลือก -> [{ pos, id }] โดย id = idIndex จริง (ระดับ seat) ใช้อัปเดต/ล็อก
    const selectedItems = () => {
        const sel = state.selection;
        if (!sel || sel.area !== zone.area) return [];
        const out = [];
        for (let r = sel.r1; r <= sel.r2; r++) {
            for (let c = sel.c1; c <= sel.c2; c++) {
                const pos = r * cols + c;
                const it = byPos.get(String(pos));
                if (!it) continue;
                const lk = lockOwner(zone.area, String(it.idIndex));
                if (lk && lk.client_id !== state.clientId) continue; // ข้ามช่องที่คนอื่นล็อก
                out.push({ pos, id: it.idIndex });
            }
        }
        return out.sort((a, b) => a.pos - b.pos);
    };

    const send = async (updates) => {
        if (!updates.length) { ctx.toast('ไม่มีที่นั่งที่เลือก (หรือถูกคนอื่นล็อกอยู่)', 'err'); return; }
        try {
            const res = await api.updateItems(zone.id, zone.version, updates);
            ctx.toast(`อัปเดต ${res.changed} ที่นั่งแล้ว`, 'ok');
        } catch (e) {
            if (e.status === 409) {
                ctx.toast('มีคนแก้โซนนี้ไปก่อน — กำลังรีโหลดข้อมูลล่าสุด', 'err');
                ctx.reload();
            } else ctx.toast('แก้ไขไม่สำเร็จ: ' + e.message, 'err');
        }
    };

    // ---- ชื่อที่นั่ง ----
    const patternInput = root.querySelector('#inspLabelPattern');
    const applyLabel = (items) => {
        const cfg = Object.assign({}, zone.zone_data, { labelPattern: patternInput.value });
        const N = window.SeatNumbering;
        const labels = N.buildLabelMap(zone.zone_data, cfg, null);
        const updates = items.map((it) => ({
            itemKey: String(it.id),
            patch: { label: labels.get(String(it.id)) }
        }));
        send(updates);
    };
    root.querySelector('#btnLabelSel')?.addEventListener('click', () => applyLabel(selectedItems()));
    root.querySelector('#btnLabelZone')?.addEventListener('click', async () => {
        try {
            const res = await api.labels({
                zoneId: zone.id, baseVersion: zone.version,
                config: {
                    rowFormat: zone.zone_data.rowFormat, colFormat: zone.zone_data.colFormat,
                    rowStart: zone.zone_data.rowStart, colStart: zone.zone_data.colStart,
                    rowLetterMode: zone.zone_data.rowLetterMode,
                    labelPattern: patternInput.value
                }
            });
            ctx.toast(`สร้างชื่อที่นั่งใหม่ ${(res.zone.zone_data.items || []).length} ช่อง`, 'ok');
        } catch (e) { ctx.toast('สร้างชื่อไม่สำเร็จ: ' + e.message, 'err'); }
    });

    // ---- เลขที่นั่ง ----
    root.querySelector('#btnSeatNoSel')?.addEventListener('click', () => {
        const start = parseInt(root.querySelector('#inspSeatNoStart').value) || 1;
        const items = selectedItems();
        const updates = items.map((it, i) => ({ itemKey: String(it.id), patch: { seatNo: start + i } }));
        send(updates);
    });
    root.querySelector('#btnSeatNoAll')?.addEventListener('click', async () => {
        const start = parseInt(root.querySelector('#inspSeatNoStart').value) || 1;
        try {
            const res = await api.runningNumbers({ seatId: state.seatId, start, scope: 'continuous', skipRemoved: true });
            ctx.toast(`จัดเลขที่นั่งต่อเนื่องให้ ${res.updated} โซน`, 'ok');
        } catch (e) { ctx.toast('จัดเลขไม่สำเร็จ: ' + e.message, 'err'); }
    });

    // ---- channel ----
    const applyChannel = (items) => {
        const name = parseInt(root.querySelector('#inspChName').value) || 0;
        const min = parseInt(root.querySelector('#inspChMin').value) || 0;
        const max = parseInt(root.querySelector('#inspChMax').value) || 0;
        const N = window.SeatNumbering;
        // สร้างรายการจำลองเรียงตามตำแหน่งในกริด (pos) แล้วให้ engine จัด channel/pixel
        const fake = items.map((it, k) => ({ idIndex: it.id, pos: k, ignore: false, status: 'free' }));
        const map = N.assignChannels(
            fake,
            [{ name, min, max }],
            { rows: 1, cols: items.length, align: 'ltr', ignoreMode: 'skip' }
        );
        const updates = items.map((it) => {
            const v = map.get(it.id) || { channel: 0, pixelId: 0 };
            return { itemKey: String(it.id), patch: { channel: v.channel, pixelId: v.pixelId } };
        });
        send(updates);
    };
    root.querySelector('#btnChSel')?.addEventListener('click', () => applyChannel(selectedItems()));
    root.querySelector('#btnChZone')?.addEventListener('click', async () => {
        const name = parseInt(root.querySelector('#inspChName').value) || 0;
        const min = parseInt(root.querySelector('#inspChMin').value) || 0;
        const max = parseInt(root.querySelector('#inspChMax').value) || 0;
        try {
            await api.assignChannels(zone.id, {
                baseVersion: zone.version,
                channels: [{ name, min, max }],
                align: zone.zone_data.alignment || 'ltr',
                ignoreMode: zone.zone_data.ignoreMode || 'skip'
            });
            ctx.toast('จัด Channel ทั้งโซนแล้ว', 'ok');
        } catch (e) { ctx.toast('จัด Channel ไม่สำเร็จ: ' + e.message, 'err'); }
    });

    // ---- สถานะ ----
    root.querySelectorAll('.chip[data-st]').forEach((chip) => {
        chip.addEventListener('click', () => {
            const st = chip.dataset.st;
            const items = selectedItems();
            const updates = items.map((it) => ({ itemKey: String(it.id), patch: { status: st } }));
            send(updates);
        });
    });

    // ---- แก้ค่าเสร็จแล้วค่อยรีเฟรชตัวตรวจ (ไม่รีเฟรชระหว่างพิมพ์) ----
    root.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('change', () => ctx.refreshInspector());
    });
}
