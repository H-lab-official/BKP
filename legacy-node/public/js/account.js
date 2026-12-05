import { j } from './core/api.js';
import { escapeHtml as esc } from './core/ui.js';
const $ = id => document.getElementById(id);
const request = (url, body, method = 'POST') => j(url, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});
const time = value => new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false });
const actions = { 'zone.insert': 'สร้างโซน', 'zone.update': 'แก้ไขโซน', 'zone.delete': 'ลบโซน',
    'auth.setup': 'สร้างผู้ดูแลคนแรก', 'auth.login': 'เข้าสู่ระบบ', 'auth.login_failed': 'เข้าสู่ระบบไม่สำเร็จ',
    'auth.logout': 'ออกจากระบบ', 'auth.password_changed': 'เปลี่ยนรหัสผ่าน',
    'backup.created': 'สร้างจุดสำรอง', 'backup.downloaded': 'ดาวน์โหลดไฟล์สำรอง',
    'restore.full': 'Restore ทุก Seat', 'restore.zone': 'Restore โซน',
    'user.created': 'สร้างบัญชี', 'user.updated': 'แก้ไขบัญชี', 'request.completed': 'คำขอใช้งาน' };
let currentUser;
let cursor = null;
let rowCount = 0;
let pendingBackup = null;
let uploadSequence = 0;
function message(text = '', ok = false) {
    $('message').textContent = text;
    $('message').classList.toggle('ok', ok);
}
async function run(button, fn) {
    if (button?.disabled) return;
    if (button) button.disabled = true;
    message();
    try { await fn(); } catch (error) { message(error.message); }
    finally { if (button) button.disabled = false; }
}
async function showTab(name) {
    if (currentUser.role !== 'admin' && name !== 'account') return;
    for (const id of ['history','backups','users','account']) $(id).hidden = id !== name;
    document.querySelectorAll('[data-tab]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.tab === name)));
    message();
    location.hash = name;
    if (name === 'history') await loadHistory();
    if (name === 'backups') await loadBackups();
    if (name === 'users') await loadUsers();
}
async function loadHistory(more = false) {
    if (!more) { cursor = null; rowCount = 0; $('historyRows').innerHTML = ''; }
    const params = new URLSearchParams({ username: $('filterUser').value.trim(),
        seat_id: $('filterSeat').value.trim(), kind: $('filterKind').value });
    if (more && cursor) params.set('before', cursor);
    const data = await j('/api/audit?' + params);
    if (!more && !data.logs.length) $('historyRows').innerHTML = '<tr><td colspan="5" class="empty">ยังไม่มีประวัติที่ตรงกับเงื่อนไข</td></tr>';
    for (const log of data.logs) {
        const row = document.createElement('tr');
        const detail = log.details?.request || (log.details?.method ? `${log.details.method} ${log.details.path} · ${log.details.status}` : '');
        row.innerHTML = `<td>${esc(time(log.created_at))}<br><small>#${esc(log.id)}</small></td><td>${esc(log.username)}</td>
            <td>${esc(actions[log.action] || log.action)}<br><small>${esc(detail)}</small></td>
            <td>${esc(log.seat_id || '—')} / ${esc(log.area || '—')}</td><td><button>ดูรายละเอียด${log.zone_id ? ' / Restore' : ''}</button></td>`;
        row.querySelector('button').onclick = event => run(event.target, () => showDetail(log.id));
        $('historyRows').appendChild(row);
    }
    rowCount += data.logs.length;
    cursor = data.nextCursor;
    $('moreHistory').hidden = !cursor;
    $('historyCount').textContent = `แสดง ${rowCount} รายการ · เวลาไทย (UTC+7)`;
}
function summarize(log) {
    const before = log.before_data?.zone_data || {};
    const after = log.after_data?.zone_data || {};
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
        .filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
    const oldItems = new Map((before.items || []).map((item, index) => [String(item.idIndex ?? index), item]));
    const newItems = new Map((after.items || []).map((item, index) => [String(item.idIndex ?? index), item]));
    let changedItems = 0;
    for (const key of new Set([...oldItems.keys(),...newItems.keys()])) {
        if (JSON.stringify(oldItems.get(key)) !== JSON.stringify(newItems.get(key))) changedItems++;
    }
    return `<p>ฟิลด์โซนที่เปลี่ยน: ${esc(keys.join(', ') || 'ไม่มี (อาจเปลี่ยนสถานะ/ลำดับ)')}</p>
        <p>ที่นั่งก่อน ${oldItems.size} · หลัง ${newItems.size} · เปลี่ยน ${changedItems}</p>`;
}
async function showDetail(id) {
    const { log } = await j(`/api/audit/${id}`);
    const zone = log.action.startsWith('zone.');
    const clipped = value => {
        const json = JSON.stringify(value, null, 2);
        return json.length > 16000 ? json.slice(0,16000) + '\n… ตัวอย่าง 16,000 ตัวอักษรแรก (ดาวน์โหลดเพื่อดูทั้งหมด)' : json;
    };
    $('detailContent').innerHTML = `<p><b>${esc(actions[log.action] || log.action)}</b> · ${esc(log.username)} · ${esc(time(log.created_at))}</p>
        <p>Seat ${esc(log.seat_id || '—')} / Zone ${esc(log.area || '—')}</p><pre>${esc(JSON.stringify(log.details,null,2))}</pre>
        ${zone ? `${summarize(log)}<div class="grid"><div><h3>ก่อนเปลี่ยน</h3><pre>${esc(clipped(log.before_data))}</pre></div>
        <div><h3>หลังเปลี่ยน</h3><pre>${esc(clipped(log.after_data))}</pre></div></div>` : ''}
        <button id="downloadHistory">ดาวน์โหลดรายละเอียด JSON</button>
        ${zone ? '<div class="action-block"><p class="warning">Restore เฉพาะโซนนี้ สร้างจุดสำรองทุกโซนก่อนทำ และบันทึกประวัติใหม่ ไม่ส่งขึ้น API เดิม</p><div class="actions"><button class="danger" id="restoreBefore">คืนค่าก่อนเปลี่ยน</button><button class="danger" id="restoreAfter">คืนค่าหลังเปลี่ยน</button></div></div>' : ''}`;
    $('downloadHistory').onclick = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(log,null,2)], { type: 'application/json' }));
        const link = document.createElement('a'); link.href = url; link.download = `seat-history-${id}.json`; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    if (zone) for (const side of ['before','after']) {
        $(side === 'before' ? 'restoreBefore' : 'restoreAfter').onclick = event => run(event.target, async () => {
            const removing = !log[`${side}_data`];
            if (prompt(`Restore โซน ${log.area} เป็นสถานะ${side === 'before' ? 'ก่อน' : 'หลัง'}เปลี่ยน${removing ? ' (จะลบโซนนี้)' : ''}\nระบบจะสำรองก่อนทำ พิมพ์ RESTORE เพื่อยืนยัน`) !== 'RESTORE') return;
            const result = await request(`/api/audit/${id}/restore`, { side, confirm: 'RESTORE' });
            $('detailDialog').close(); await loadHistory();
            message(`Restore สำเร็จ · จุดสำรองก่อนทำ #${result.safetyBackupId}`, true);
        });
    }
    $('detailDialog').showModal();
}
async function loadBackups() {
    const { backups } = await j('/api/backups');
    $('backupRows').innerHTML = '';
    if (!backups.length) $('backupRows').innerHTML = '<tr><td colspan="5" class="empty">ยังไม่มีจุดสำรอง</td></tr>';
    for (const backup of backups) {
        const row = document.createElement('tr');
        row.innerHTML = `<td>${esc(time(backup.created_at))}<br><small>#${esc(backup.id)}</small></td>
            <td>${esc(backup.label)}</td><td>${esc(backup.created_by)}</td><td>${esc(backup.zone_count)}</td>
            <td><div class="actions"><a class="button" href="/api/backups/${encodeURIComponent(backup.id)}/download" download>ดาวน์โหลด</a><button class="danger">Restore</button></div></td>`;
        row.querySelector('button').onclick = event => run(event.target, async () => {
            if (prompt(`แทนที่ข้อมูลทุก Seat / Zone ด้วยจุดสำรอง #${backup.id} (${backup.zone_count} โซน)\nระบบจะสำรองก่อนทำ พิมพ์ RESTORE เพื่อยืนยัน`) !== 'RESTORE') return;
            const result = await request(`/api/backups/${backup.id}/restore`, { confirm: 'RESTORE' });
            await loadBackups(); message(`Restore สำเร็จ · จุดสำรองก่อนทำ #${result.safetyBackupId}`,true);
        });
        $('backupRows').appendChild(row);
    }
}
async function loadUsers() {
    const { users } = await j('/api/admin/users');
    $('userRows').innerHTML = '';
    for (const user of users) {
        const row = document.createElement('tr');
        row.innerHTML = `<td>${esc(user.username)}${user.id === currentUser.id ? ' <small>(คุณ)</small>' : ''}</td>
            <td>${esc(user.display_name)}</td><td>${user.role === 'admin' ? 'ผู้ดูแล' : 'ผู้แก้ไข'}</td>
            <td><span class="pill">${user.active ? 'ใช้งาน' : 'ปิดบัญชี'}</span></td><td></td>`;
        if (user.id !== currentUser.id) {
            const box = row.lastElementChild;
            const add = (label, fn) => {
                const button = document.createElement('button'); button.textContent = label;
                button.style.margin = '2px'; button.onclick = () => run(button, fn); box.appendChild(button);
            };
            add(user.active ? 'ปิดบัญชี' : 'เปิดบัญชี', async () => {
                if (!confirm(`${user.active ? 'ปิด' : 'เปิด'}บัญชี ${user.username}?`)) return;
                await request(`/api/admin/users/${user.id}`, { active: !user.active }, 'PATCH'); await loadUsers();
            });
            add('เปลี่ยนสิทธิ์', async () => {
                const role = user.role === 'admin' ? 'editor' : 'admin';
                if (!confirm(`เปลี่ยน ${user.username} เป็น${role === 'admin' ? 'ผู้ดูแล' : 'ผู้แก้ไข'}?`)) return;
                await request(`/api/admin/users/${user.id}`, { role }, 'PATCH'); await loadUsers();
            });
            add('รีเซ็ตรหัสผ่าน', async () => {
                // Use a password input, never a browser prompt that reveals the new password.
                $('detailContent').innerHTML = `<p>ตั้งรหัสผ่านใหม่ให้ ${esc(user.username)}</p><form id="resetForm">
                    <label>รหัสผ่านใหม่<input name="password" type="password" minlength="10" maxlength="128" required autocomplete="new-password"></label>
                    <button class="primary" style="margin-top:15px">บันทึกรหัสผ่าน</button><p class="message" id="resetError" role="alert"></p></form>`;
                $('resetForm').onsubmit = async event => {
                    event.preventDefault(); const button = event.submitter; button.disabled = true;
                    try {
                        const password = new FormData(event.target).get('password');
                        await request(`/api/admin/users/${user.id}`, { password }, 'PATCH');
                        $('detailDialog').close(); message('รีเซ็ตรหัสผ่านแล้ว',true);
                    } catch (error) { $('resetError').textContent = error.message; }
                    finally { button.disabled = false; }
                };
                $('detailDialog').showModal();
            });
        }
        $('userRows').appendChild(row);
    }
}
document.querySelectorAll('[data-tab]').forEach(button => button.onclick = () => run(button, () => showTab(button.dataset.tab)));
$('filters').onsubmit = event => { event.preventDefault(); run(event.submitter, () => loadHistory()); };
$('moreHistory').onclick = event => run(event.target, () => loadHistory(true));
$('refreshBackups').onclick = event => run(event.target, loadBackups);
$('closeDetail').onclick = () => $('detailDialog').close();
$('logout').onclick = event => run(event.target, async () => { await request('/api/auth/logout', {}); location.replace('/login'); });
$('createBackup').onsubmit = event => {
    event.preventDefault(); run(event.submitter, async () => {
        const result = await request('/api/backups', { label: $('backupLabel').value });
        const link = document.createElement('a'); link.href = `/api/backups/${result.id}/download`; link.download = ''; link.click();
        await loadBackups(); message(`สร้างจุดสำรอง #${result.id} แล้ว`,true);
    });
};
$('backupFile').onchange = async () => {
    const sequence = ++uploadSequence;
    pendingBackup = null; $('restoreFile').disabled = true; $('filePreview').hidden = true; message();
    const file = $('backupFile').files[0]; if (!file) return;
    try {
        if (file.size > 90 * 1024 * 1024) throw new Error('ไฟล์ต้องไม่เกิน 90 MB');
        const backup = JSON.parse(await file.text());
        const info = await request('/api/backups/validate', { backup });
        if (sequence !== uploadSequence) return;
        pendingBackup = backup;
        $('filePreview').innerHTML = `<p><b>${esc(file.name)}</b></p><p>${info.zoneCount} โซน · ${info.seatIds.length} Seat</p>
            <p>Seat: ${esc(info.seatIds.join(', ') || 'ไม่มีข้อมูล (จะล้างทุกโซน)')}</p><p>สำรองเมื่อ ${esc(time(info.createdAt))}</p><p>✓ รูปแบบและ Checksum ถูกต้อง</p>`;
        $('filePreview').hidden = false; $('restoreFile').disabled = false;
    } catch (error) { if (sequence === uploadSequence) message(error.message); }
};
$('restoreFile').onclick = event => run(event.target, async () => {
    if (!pendingBackup) return;
    if (prompt(`แทนที่ทุก Seat / Zone ด้วยไฟล์นี้ (${pendingBackup.zones.length} โซน)\nระบบจะสำรองก่อนทำ พิมพ์ RESTORE เพื่อยืนยัน`) !== 'RESTORE') return;
    const result = await request('/api/backups/restore', { backup: pendingBackup, confirm: 'RESTORE' });
    await loadBackups(); message(`Restore สำเร็จ · จุดสำรองก่อนทำ #${result.safetyBackupId}`,true);
});
$('addUser').onsubmit = event => {
    event.preventDefault(); run(event.submitter, async () => {
        await request('/api/admin/users', Object.fromEntries(new FormData(event.target)));
        event.target.reset(); await loadUsers(); message('เพิ่มบัญชีแล้ว',true);
    });
};
$('passwordForm').onsubmit = event => {
    event.preventDefault(); run(event.submitter, async () => {
        const fields = Object.fromEntries(new FormData(event.target));
        if (fields.password !== fields.confirmation) throw new Error('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน');
        await request('/api/auth/password', fields); location.replace('/login');
    });
};
try {
    const { user } = await j('/api/auth/me'); currentUser = user;
    $('identity').textContent = `${user.display_name} · ${user.role === 'admin' ? 'ผู้ดูแล' : 'ผู้แก้ไข'}`;
    if (user.role === 'admin') document.querySelectorAll('[data-admin]').forEach(element => element.hidden = false);
    const requested = location.hash.slice(1);
    await showTab(user.role !== 'admin' ? 'account' : ['history','backups','users','account'].includes(requested) ? requested : 'history');
} catch (error) { message(error.message); }
