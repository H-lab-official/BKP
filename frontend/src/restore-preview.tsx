import { useState } from "react";
import { RestorePreviewMap, previewControllerKey } from "./restore-preview-map";
type Placement = { channel: number; position: { x: number; y: number } };
export interface RestorePreview {
  previewToken: string;
  hasControllers: boolean;
  zoneCount: number;
  changedCount: number;
  unchangedCount: number;
  channelChangedCount: number;
  positionChangedCount: number;
  addedCount: number;
  keptPlanCount: number;
  controllerPlanCount: number;
  controllerRevisionCount: number;
  settings: {
    seatId: string;
    beforeRadius: number | null;
    afterRadius: number;
    changed: boolean;
  }[];
  controllers: {
    id: string;
    seatId: string;
    areas: string[];
    before: Placement | null;
    after: Placement;
    added: boolean;
    channelChanged: boolean;
    positionChanged: boolean;
    changed: boolean;
  }[];
}
export function ControllerRestorePreview({
  preview,
}: {
  preview: RestorePreview;
}) {
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const rows = preview.controllers.filter(
    (r) =>
      (showAll || r.changed) &&
      `${r.id} ${r.seatId} ${r.areas.join(" ")}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <section
      aria-label="เปรียบเทียบ Controller ก่อน Restore"
      className="mb-5 space-y-3"
    >
      <p className="text-sm text-slate-300">
        เปรียบเทียบข้อมูลที่บันทึกให้ทีมในฐานข้อมูลกับไฟล์สำรอง · ไม่รวมร่างบนเครื่อง · ยังไม่กำหนด
        Pixel
      </p>
      {!preview.hasControllers ? (
        <p className="rounded-lg bg-amber-300/10 p-3 text-sm text-amber-200">
          ไฟล์รุ่นเก่า ไม่มี Controller — จะคงตำแหน่ง เลข Channel และประวัติ Controller
          ปัจจุบันทั้งหมด
        </p>
      ) : (
        <>
          <div className="rounded-lg bg-sky-300/5 p-3 text-sm" role="status">
            <p>
              เปลี่ยน {preview.changedCount} เครื่อง · ไม่เปลี่ยน{" "}
              {preview.unchangedCount} เครื่อง
            </p>
            <p className="mt-1 text-xs text-slate-400">
              เปลี่ยน Channel {preview.channelChangedCount} · ย้ายตำแหน่ง{" "}
              {preview.positionChangedCount} · เพิ่มใหม่ {preview.addedCount} เครื่อง
              (หนึ่งเครื่องอาจเปลี่ยนทั้ง Channel และตำแหน่ง)
            </p>
            <p className="mt-1 text-xs text-slate-400">
              กู้คืน {preview.controllerPlanCount} แผน · ประวัติในไฟล์{" "}
              {preview.controllerRevisionCount} เวอร์ชัน
              จะรวมกับประวัติเดิมและสร้างเวอร์ชันกู้คืนใหม่
            </p>
          </div>
          {preview.settings
            .filter((s) => s.changed)
            .map((s) => (
              <p key={s.seatId} className="text-xs text-amber-200">
                {s.seatId} · ระยะใกล้บนผัง: {s.beforeRadius ?? "ยังไม่มีแผน"} →{" "}
                {s.afterRadius} หน่วยผัง
              </p>
            ))}
          {preview.keptPlanCount > 0 && (
            <p className="text-xs text-slate-400">
              คงแผนที่ไม่มีในไฟล์ {preview.keptPlanCount} แผน
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
              />
              แสดง Controller ที่ไม่เปลี่ยนด้วย
            </label>
            <input
              aria-label="ค้นหา Controller ใน Preview"
              className="!w-64"
              placeholder="ค้นหา Controller / โซน"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <RestorePreviewMap
            rows={preview.controllers}
            selectedKey={selectedKey}
            onSelect={setSelectedKey}
            search={search}
          />
          <div className="max-h-[38vh] overflow-auto rounded-lg border border-white/10">
            <table aria-label="รายการเปลี่ยนแปลง Controller">
              <thead>
                <tr>
                  <th>Controller / โซน</th>
                  <th>การเปลี่ยน</th>
                  <th>Channel ปัจจุบัน → หลัง Restore</th>
                  <th>ตำแหน่ง X / Y ปัจจุบัน → หลัง Restore</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.seatId}:${r.id}`}>
                    <td className="whitespace-nowrap text-xs">
                      <button
                        type="button"
                        className="font-semibold text-sky-200 underline"
                        aria-label={`ดู ${r.id} บนผัง Preview`}
                        onClick={() => setSelectedKey(previewControllerKey(r))}
                      >
                        {r.id}
                      </button>
                      <p className="text-slate-400">{r.areas.join(" / ")}</p>
                      <p className="text-[10px] text-slate-500">{r.seatId}</p>
                    </td>
                    <td className="text-xs">
                      {r.added
                        ? "เพิ่มใหม่"
                        : r.changed
                          ? [
                              r.channelChanged && "Channel",
                              r.positionChanged && "ตำแหน่ง",
                            ]
                              .filter(Boolean)
                              .join(" + ")
                          : "ไม่เปลี่ยน"}
                    </td>
                    <td
                      className={`whitespace-nowrap text-xs ${r.channelChanged ? "bg-amber-300/5 text-amber-200" : "text-slate-400"}`}
                    >
                      {r.before?.channel ?? "—"} → {r.after.channel}
                    </td>
                    <td
                      className={`text-xs ${r.positionChanged ? "bg-amber-300/5 text-amber-200" : "text-slate-400"}`}
                    >
                      <p>
                        {r.before
                          ? `${r.before.position.x} / ${r.before.position.y}`
                          : "—"}
                      </p>
                      <p>
                        → {r.after.position.x} / {r.after.position.y}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && (
              <p className="p-4 text-sm text-slate-400">
                {preview.changedCount === 0 && !search && !showAll
                  ? "ไม่มีตำแหน่งหรือ Channel ของ Controller เปลี่ยนแปลง"
                  : "ไม่พบ Controller ตามตัวกรอง"}
              </p>
            )}
          </div>
        </>
      )}
      <p className="text-xs text-amber-200">
        Restore ทั้งไฟล์จะแทนที่ข้อมูลที่นั่งทุก Seat / Zone ด้วยข้อมูล {preview.zoneCount}{" "}
        โซนในไฟล์
      </p>
    </section>
  );
}
