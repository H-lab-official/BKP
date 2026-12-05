// ============================================================
// Publisher — ส่งข้อมูลขึ้น API (preview / publish / push)
// ============================================================
import { api } from '../core/api.js';
import { state } from '../core/store.js';
import { ctx } from '../core/context.js';

function payloadBase() {
    return {
        seat_id: state.seatId,
        name: ctx.seatName(),
        maxChannel: ctx.maxChannel(),
        brunCount: 1,
        model: ctx.seatModel()
    };
}

// ดู payload ที่จะส่ง โดยไม่ยิงจริง
export function previewPayload() {
    return api.publish({ ...payloadBase(), dry_run: true });
}

// เขียนข้อมูลขึ้น API จริง
export function publishSeat() {
    return api.publish(payloadBase());
}

// คัดลอกโซนจาก Seat A ไป Seat B
export async function pushZones({ sourceSeatId, targetSeatId, overwrite }) {
    const res = await api.copyZones({
        source_seat_id: sourceSeatId,
        target_seat_id: targetSeatId,
        created_by: ctx.user(),
        overwrite: !!overwrite
    });
    await ctx.reload();
    return res;
}
