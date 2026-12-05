// ============================================================
// Seat Collab — main.js (จุดประกอบทั้งระบบ)
//   core/*    : สถานะ, API, SSE, lock, UI helper
//   services/ : โหลดข้อมูล, publish
//   views/*   : ส่วนที่แสดงผลแต่ละชิ้น
// ============================================================
import { state, zoneList, activeZone, itemsByPos } from './core/store.js';
import { api, j } from './core/api.js';
import { connectSSE } from './core/sse.js';
import { ctx } from './core/context.js';
import { toast, log, escapeHtml } from './core/ui.js';
import { lockCell, releaseLock, startLockHeartbeat } from './core/locks.js';

import { createGrid } from './views/zoneGrid.js';
import { renderOverview } from './views/overview.js';
import { renderInspector } from './views/inspector.js';
import { renderSidebar } from './views/sidebar.js';
import { renderZoneSettings } from './views/zoneSettings.js';
import { renderPresence, setConnStatus, bindTopbar, bindZoomSeg } from './views/topbar.js';
import { loadFromApiModal, importPixelModal, pushModal, publishModal } from './views/modals.js';

import { loadPlan, loadSeatIntoDb, importPixelAreas, importSeatZones } from './services/loader.js';

const $ = (sel) => document.querySelector(sel);

// ---------------- ตารางที่นั่ง ----------------
const grid = createGrid({
    viewport: $('#gridViewport'),
    inner: $('#gridInner'),
    onSelection: (sel) => {
        renderSelInfo(sel);
        renderInspector($('#inspectorBody'));
    },
    onActivate: (cell) => lockCell(cell)
});

function renderSelInfo(sel) {
    const el = $('#selInfo');
    if (!sel) { el.textContent = 'ยังไม่ได้เลือก'; return; }
    const zone = activeZone();
    const cols = parseInt(zone?.zone_data?.column) || 0;
    const byPos = itemsByPos(zone);
    let n = 0;
    for (let r = sel.r1; r <= sel.r2; r++) {
        for (let c = sel.c1; c <= sel.c2; c++) if (byPos.has(String(r * cols + c))) n++;
    }
    el.textContent = `เลือก ${n} ที่นั่ง (แถว ${sel.r1 + 1}-${sel.r2 + 1}, คอลัมน์ ${sel.c1 + 1}-${sel.c2 + 1})`;
}

// ---------------- การวาดหน้าจอ ----------------
function renderAll(reason = '') {
    renderSidebar($('#zoneList'), focusZone);
    renderZoneSettings($('#zoneSettings'));
    renderOverview($('#overview'), { onFocus: focusZone });
    if (state.view === 'zone') {
        grid.render();
        renderSelInfo(state.selection);
    }
    renderInspector($('#inspectorBody'));
    renderPresence($('#presence'));

    const zones = zoneList();
    $('#overviewSub').textContent =
        `${zones.length} โซน · ${zones.reduce((n, z) => n + (z.zone_data?.items || []).length, 0)} ที่นั่ง`;
}

function focusZone(zoneId) {
    state.activeZoneId = zoneId;
    if (state.view !== 'zone') setView('zone');
    state.selection = null;
    state.anchor = null;
    const z = state.zones.get(zoneId);
    if (z) {
        const zd = z.zone_data || {};
        $('#zoneTitle').innerHTML = `${escapeHtml(z.area)} <small>${zd.row || 0}×${zd.column || 0} · ${(zd.items || []).length} ที่นั่ง</small>`;
    }
    grid.render();
    renderAll('focus');
}

function setView(view) {
    state.view = view;
    $('#viewOverview').style.display = view === 'overview' ? 'flex' : 'none';
    $('#viewZone').style.display = view === 'zone' ? 'flex' : 'none';
    document.querySelectorAll('#viewToggle button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    if (view === 'zone') { grid.render(); grid.focusZone(); }
}

// ---------------- realtime ----------------
function setupSSE() {
    connectSSE(state.seatId, state.user, {
        onStatus: (st) => setConnStatus(st),
        onEvent: (evt, data) => {
            if (evt === 'hello') {
                state.clientId = data.clientId || '';
                state.users = data.users || [];
                renderAll('hello');
            } else if (evt === 'workspace_reset') {
                state.selection = null;
                state.anchor = null;
                loadPlan();
            } else if (evt === 'zone_update') {
                const z = data.zone;
                // ข้ามข้อมูลของ seat อื่น (broadcast ไปทั้งเซิร์ฟเวอร์)
                if (z && String(z.seat_id) === String(state.seatId)) {
                    state.zones.set(z.id, z);
                    grid.paintCells();
                    renderAll('zone_update');
                }
            } else if (evt === 'locks') {
                // รับเฉพาะ lock ของ seat ที่เราดูอยู่
                if (data.seatId && String(data.seatId) !== String(state.seatId)) return;
                state.locks = new Map();
                (data.locks || []).forEach((l) => state.locks.set(`${l.area}:${l.item_key}`, l));
                grid.paintCells();
                renderAll('locks');
            } else if (evt === 'presence') {
                state.users = data.users || [];
                renderPresence($('#presence'));
            }
        }
    });
    startLockHeartbeat();
}

// ---------------- คำสั่งจากแถบบน ----------------
function wireUI() {
    bindTopbar({
        onViewChange: setView,
        onLoadApi: () => loadFromApiModal(),
        onImportPixel: () => importPixelModal(),
        onPush: () => pushModal(),
        onPreview: () => publishModal({ publish: false }),
        onPublish: () => {
            if (!confirm('Publish ขึ้น API จริง? ข้อมูลของ seat นี้จะถูกเขียนทับ')) return;
            publishModal({ publish: true });
        },
        onAutoNumber: async () => {
            const start = parseInt(prompt('เริ่มเลขที่นั่งที่', '1')) || 1;
            try {
                const res = await api.runningNumbers({ seatId: state.seatId, start, scope: 'continuous', skipRemoved: true });
                toast(`จัดเลขที่นั่งต่อเนื่องให้ ${res.updated} โซน`, 'ok');
            } catch (e) { toast('ไม่สำเร็จ: ' + e.message, 'err'); }
        },
        onAddZone: async () => {
            const area = (prompt('ชื่อโซน (area):', 'ZONE' + (zoneList().length + 1)) || '').toUpperCase();
            if (!area) return;
            const zd = {
                area, row: 10, column: 10, tabOrder: zoneList().length,
                rowFormat: 'tb_asc', colFormat: 'lr_asc', rowStart: 'A', colStart: '1',
                rowLetterMode: 'a', labelPattern: '{area},{row},{col}',
                alignment: 'ltr', assignAlignment: 'ltr', ignoreMode: 'skip', nameIgnoreMode: 'reserve',
                channels: [{ name: 1, min: 1, max: 170 }],
                channelsString: JSON.stringify([{ name: 1, min: 1, max: 170 }]),
                channelCount: 1, items: [], seatCount: 0, isHorizontal: true
            };
            try {
                await api.saveZone({ seat_id: state.seatId, area, zone_data: zd, created_by: state.user });
                toast(`เพิ่มโซน ${area} แล้ว`, 'ok');
            } catch (e) { toast('เพิ่มโซนไม่สำเร็จ: ' + e.message, 'err'); }
        },
        onToggleLog: () => {
            state.logOpen = !state.logOpen;
            $('#log').classList.toggle('hide', !state.logOpen);
        },
        onSeatIdChange: async (seatId) => {
            if (!seatId) return;
            state.seatId = seatId;
            state.activeZoneId = null;
            state.selection = null;
            await loadPlan();
            setupSSE();
        }
    });

    bindZoomSeg((zoom) => {
        state.zoom = zoom;
        grid.render();
        renderSelInfo(state.selection);
    });

    $('#btnFit').addEventListener('click', () => {
        grid.fit();
        document.querySelectorAll('#zoomSeg button').forEach((x) => x.classList.toggle('on', parseInt(x.dataset.zoom) === state.zoom));
        renderSelInfo(state.selection);
    });
    $('#btnZoneLabels').addEventListener('click', () => $('#zLabels')?.click());
    $('#btnZoneChannels').addEventListener('click', () => $('#zAssignCh')?.click());

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.selection) {
            state.selection = null;
            grid.paintCells();
            renderSelInfo(null);
            renderInspector($('#inspectorBody'));
        }
    });
    window.addEventListener('beforeunload', () => { releaseLock(); });
}

// ---------------- boot ----------------
async function boot() {
    const { user } = await j('/api/auth/me');
    const params = new URLSearchParams(location.search);
    state.user = user.display_name;
    state.seatId = params.get('seat') || $('#seatId').value || '6';
    $('#userName').value = state.user;
    $('#seatId').value = state.seatId;
    $('#btnLogout').addEventListener('click', async () => {
        try {
            await j('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
            location.replace('/login');
        } catch (error) { toast(error.message, 'err'); }
    });

    // ผูก service เข้ากับ context
    ctx.reload = loadPlan;
    ctx.loadSeatIntoDb = loadSeatIntoDb;
    ctx.importPixelAreas = importPixelAreas;
    ctx.importSeatZones = importSeatZones;
    ctx.onDataLoaded = () => renderAll('plan');
    ctx.refreshInspector = () => renderInspector($('#inspectorBody'), true);

    wireUI();
    $('#log').classList.toggle('hide', !state.logOpen);
    setupSSE();
    loadPlan();
    setView('overview');
    renderAll('boot');
    log('พร้อมใช้งาน — ชื่อผู้ใช้: ' + (state.user || '(ยังไม่ได้ใส่)'));
}

boot().catch(error => console.error('Boot:', error.message));
