// ============================================================
// Zone Settings — ตั้งค่าโซน (ขนาดกริด รูปแบบชื่อ ช่วง channel)
// ============================================================
import { activeZone, channelsOf } from '../core/store.js';
import { api } from '../core/api.js';
import { escapeHtml } from '../core/ui.js';
import { ctx } from '../core/context.js';

export function renderZoneSettings(box) {
    const zone = activeZone();
    if (!zone) {
        box.innerHTML = '<div class="hint">เลือกโซนจากรายการด้านบนเพื่อแก้ขนาด รูปแบบชื่อที่นั่ง และช่วง Channel</div>';
        return;
    }
    const zd = zone.zone_data || {};
    const channels = channelsOf(zone);

    box.innerHTML = `
    <div class="row"><span class="grow" style="font-weight:700">${escapeHtml(zone.area)}</span>
      <button class="btn sm danger" id="zDel">ลบโซน</button></div>
    <div class="row">
      <div class="field"><label>แถว</label><input id="zRow" type="number" value="${zd.row || 0}" /></div>
      <div class="field"><label>คอลัมน์</label><input id="zCol" type="number" value="${zd.column || 0}" /></div>
      <button class="btn sm primary" id="zRegen">สร้างกริด</button>
    </div>
    <div class="sep"></div>
    <div class="row">
      <div class="field"><label>ทิศแถว</label>
        <select id="zRowFmt">
          ${['tb_asc', 'tb_desc', 'lr_asc', 'lr_desc'].map((v) => `<option value="${v}" ${zd.rowFormat === v ? 'selected' : ''}>${v}</option>`).join('')}
        </select></div>
      <div class="field"><label>เริ่มแถว</label><input id="zRowStart" value="${escapeHtml(zd.rowStart || 'A')}" /></div>
    </div>
    <div class="row">
      <div class="field"><label>ทิศคอลัมน์</label>
        <select id="zColFmt">
          ${['lr_asc', 'lr_desc', 'tb_asc', 'tb_desc'].map((v) => `<option value="${v}" ${zd.colFormat === v ? 'selected' : ''}>${v}</option>`).join('')}
        </select></div>
      <div class="field"><label>เริ่มคอลัมน์</label><input id="zColStart" value="${escapeHtml(zd.colStart || '1')}" /></div>
    </div>
    <div class="row">
      <div class="field"><label>ตัวอักษรแถว</label>
        <select id="zLetterMode">
          <option value="a" ${zd.rowLetterMode !== 'aa' ? 'selected' : ''}>A B C</option>
          <option value="aa" ${zd.rowLetterMode === 'aa' ? 'selected' : ''}>AA AB AC</option>
        </select></div>
      <div class="field"><label>ทิศจัดช่อง</label>
        <select id="zAlign">
          ${['ltr', 'rtl', 'ltr_bt', 'rtl_bt', 'ttb', 'btt'].map((v) => `<option value="${v}" ${(zd.alignment || 'ltr') === v ? 'selected' : ''}>${v}</option>`).join('')}
        </select></div>
    </div>
    <div class="sep"></div>
    <div class="insp-title">ช่วง Channel</div>
    <div class="hint">name = ชื่อช่อง controller, min/max = ช่วง pixel</div>
    <div id="zChannels">
      ${channels.map((c, i) => `<div class="row tight" style="margin-bottom:4px">
        <input type="number" value="${c.name}" data-ch="name" data-i="${i}" style="width:62px" />
        <input type="number" value="${c.min}" data-ch="min" data-i="${i}" style="width:62px" />
        <input type="number" value="${c.max}" data-ch="max" data-i="${i}" style="width:62px" />
        <button class="btn sm danger" data-chdel="${i}">✕</button>
      </div>`).join('')}
    </div>
    <div class="row">
      <button class="btn sm" id="zAddCh">+ ช่วง Channel</button>
      <button class="btn sm" id="zSaveCh">บันทึกช่วง</button>
    </div>
    <div class="sep"></div>
    <div class="row">
      <button class="btn sm" id="zLabels">สร้างชื่อที่นั่งทั้งโซน</button>
      <button class="btn sm" id="zAssignCh">จัด Channel ทั้งโซน</button>
    </div>`;

    const patch = () => ({
        row: parseInt(box.querySelector('#zRow').value) || 0,
        column: parseInt(box.querySelector('#zCol').value) || 0,
        rowFormat: box.querySelector('#zRowFmt').value,
        colFormat: box.querySelector('#zColFmt').value,
        rowStart: box.querySelector('#zRowStart').value.trim() || 'A',
        colStart: box.querySelector('#zColStart').value.trim() || '1',
        rowLetterMode: box.querySelector('#zLetterMode').value,
        alignment: box.querySelector('#zAlign').value,
        assignAlignment: box.querySelector('#zAlign').value,
        labelPattern: zd.labelPattern || '{area},{row},{col}'
    });

    box.querySelector('#zRegen').addEventListener('click', async () => {
        const p = patch();
        if (!confirm(`สร้างกริดใหม่ ${p.row}×${p.column} ? รายการที่นั่งเดิมที่ไม่อยู่ในกริดจะหาย`)) return;
        try {
            await api.regenerate(zone.id, { baseVersion: zone.version, row: p.row, column: p.column, config: p });
            ctx.toast('สร้างกริดใหม่แล้ว', 'ok');
        } catch (e) { ctx.toast('สร้างกริดไม่สำเร็จ: ' + e.message, 'err'); }
    });

    box.querySelector('#zSaveCh').addEventListener('click', async () => {
        const chs = [];
        box.querySelectorAll('#zChannels .row').forEach((row) => {
            const name = row.querySelector('[data-ch="name"]').value;
            const min = row.querySelector('[data-ch="min"]').value;
            const max = row.querySelector('[data-ch="max"]').value;
            if (name === '') return;
            chs.push({ name: parseInt(name) || 0, min: parseInt(min) || 0, max: parseInt(max) || 0 });
        });
        try {
            await api.updateMeta(zone.id, zone.version, {
                channels: chs, channelsString: JSON.stringify(chs), channelCount: chs.length
            });
            ctx.toast('บันทึกช่วง Channel แล้ว', 'ok');
        } catch (e) { ctx.toast('บันทึกไม่สำเร็จ: ' + e.message, 'err'); }
    });

    box.querySelector('#zAddCh').addEventListener('click', () => {
        const last = channels[channels.length - 1] || { name: 1, min: 1, max: 170 };
        const next = { name: (last.name || 0) + 1, min: 1, max: 170 };
        api.updateMeta(zone.id, zone.version, {
            channels: [...channels, next],
            channelsString: JSON.stringify([...channels, next]),
            channelCount: channels.length + 1
        }).catch((e) => ctx.toast('เพิ่มไม่สำเร็จ: ' + e.message, 'err'));
    });

    box.querySelectorAll('[data-chdel]').forEach((b) => {
        b.addEventListener('click', () => {
            const i = parseInt(b.dataset.chdel);
            const chs = channels.filter((_, k) => k !== i);
            api.updateMeta(zone.id, zone.version, {
                channels: chs, channelsString: JSON.stringify(chs), channelCount: chs.length
            }).catch((e) => ctx.toast('ลบไม่สำเร็จ: ' + e.message, 'err'));
        });
    });

    box.querySelector('#zLabels').addEventListener('click', async () => {
        try {
            await api.labels({ zoneId: zone.id, baseVersion: zone.version, config: patch() });
            ctx.toast('สร้างชื่อที่นั่งใหม่แล้ว', 'ok');
        } catch (e) { ctx.toast('ไม่สำเร็จ: ' + e.message, 'err'); }
    });

    box.querySelector('#zAssignCh').addEventListener('click', async () => {
        try {
            await api.assignChannels(zone.id, {
                baseVersion: zone.version, channels: channels,
                align: zd.alignment || 'ltr', ignoreMode: zd.ignoreMode || 'skip'
            });
            ctx.toast('จัด Channel ทั้งโซนแล้ว', 'ok');
        } catch (e) { ctx.toast('ไม่สำเร็จ: ' + e.message, 'err'); }
    });

    box.querySelector('#zDel').addEventListener('click', async () => {
        if (!confirm(`ลบโซน ${zone.area} ?`)) return;
        try {
            await api.deleteZone(zone.id);
            ctx.toast('ลบโซนแล้ว', 'ok');
        } catch (e) { ctx.toast('ลบไม่สำเร็จ: ' + e.message, 'err'); }
    });
}
