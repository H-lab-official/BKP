// ============================================================
// Context — ตัวเชื่อมระหว่างโมดูล (services เติมฟังก์ชันตอน boot)
// ============================================================
import { state } from './store.js';
import { toast, log } from './ui.js';

export const ctx = {
    toast,
    log,
    user: () => state.user,
    seatId: () => state.seatId,
    seatName: () => state.seatName,
    maxChannel: () => state.maxChannel || 0,
    seatModel: () => state.seatModel || null,

    // เติมโดย services/loader.js ตอน boot
    reload: async () => { },
    loadSeatIntoDb: async () => 0,
    importPixelAreas: async () => 0,
    importSeatZones: async () => 0,

    // เติมโดย main.js — ใช้รีเฟรชตัวตรวจหลังผู้ใช้แก้ค่าเสร็จ
    refreshInspector: async () => { }
};
