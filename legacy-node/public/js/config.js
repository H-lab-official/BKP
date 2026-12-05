// ============================================================
// ค่าคงที่ฝั่งหน้าเว็บ
// ============================================================
export const ZOOM_LEVELS = [16, 24, 34, 48];
export const DEFAULT_ZOOM = 24;

export const GRID = {
    headTop: 22,      // ความสูงแถบหัวคอลัมน์
    headLeft: 46,     // ความกว้างแถบหัวแถว
    buffer: 6,        // โหลดเซลล์เกินขอบจอกี่ช่อง (ลดการกะพริบตอนเลื่อน)
    minCell: 8,
    maxCell: 64
};

export const SEAT_STATUS = {
    free: 'ว่าง',
    booked: 'ถูกจอง',
    removed: 'ตัดออก'
};

export const LABEL_PATTERN_HINT = '{row} {col} {area} {no}';
