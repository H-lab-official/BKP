import { useEffect, useState } from "react";
import { api, time } from "./api";
import { Modal, Button } from "./ui";
import { controllerPlan } from "./controller-overlay";
import type { SharedControllerPlan } from "./controller-draft";
interface Revision {
  id: string;
  version: number;
  created_by: string;
  created_at: string;
  action: string;
  restored_from: string | null;
  data?: SharedControllerPlan["data"];
}
const path = `/controller-plans/${encodeURIComponent(controllerPlan.taskId)}/history`;
export function ControllerHistory({
  onClose,
  onRestore,
  canRestore,
  dirty,
  busy,
  currentVersion,
}: {
  onClose: () => void;
  onRestore: (id: string) => Promise<boolean>;
  canRestore: boolean;
  dirty: boolean;
  busy: boolean;
  currentVersion: number;
}) {
  const [rows, setRows] = useState<Revision[]>([]),
    [selected, setSelected] = useState<Revision | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  async function load(before?: number) {
    setLoading(true);
    try {
      const data = await api<{ revisions: Revision[] }>(
        path + (before ? `?before=${before}` : ""),
      );
      setRows((old) => (before ? [...old, ...data.revisions] : data.revisions));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [currentVersion]);
  return (
    <Modal title="ประวัติแผน Controller ของทีม" onClose={onClose} wide>
      <p className="mb-3 text-xs text-slate-400">
        เวอร์ชันปัจจุบัน {currentVersion} · ย้อนเวอร์ชันจะสร้างประวัติรายการใหม่ · ไม่เปลี่ยน
        Pixel
      </p>
      {error && (
        <p role="alert" className="mb-3 text-rose-300">
          {error}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="max-h-[55vh] overflow-auto">
          <table>
            <thead>
              <tr>
                <th>เวอร์ชัน / ผู้บันทึก</th>
                <th>เวลา</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>V{r.version}</strong>
                    <div>{r.created_by}</div>
                    <small>
                      {r.action.endsWith("restore") ? "ย้อนแผน" : "บันทึกแผน"}
                    </small>
                  </td>
                  <td className="!text-[11px]">{time(r.created_at)}</td>
                  <td>
                    <Button
                      disabled={busy || loading}
                      onClick={async () => {
                        setLoading(true);
                        try {
                          const data = await api<{ revision: Revision }>(
                            `${path}/${r.id}`,
                          );
                          setSelected(data.revision);
                        } catch (e) {
                          setError((e as Error).message);
                        } finally {
                          setLoading(false);
                        }
                      }}
                    >
                      ดูแผน V{r.version}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && !rows.length && (
            <p className="p-4 text-slate-400">ยังไม่มีประวัติแผนทีม</p>
          )}
          {rows.length >= 40 && (
            <Button
              disabled={loading}
              onClick={() => load(rows.at(-1)?.version)}
            >
              โหลดประวัติเพิ่ม
            </Button>
          )}
        </div>
        <div>
          {selected?.data ? (
            <>
              <h3 className="mb-2 font-semibold">
                แผน V{selected.version} · {selected.created_by}
              </h3>
              <p className="mb-3 text-xs text-slate-400">
                ระยะใกล้ {selected.data.nearRadius} หน่วยผัง
              </p>
              <div className="max-h-[37vh] overflow-auto">
                <table>
                  <thead>
                    <tr>
                      <th>Controller</th>
                      <th>CH</th>
                      <th>ตำแหน่ง X / Y</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(selected.data.overrides).map(([id, c]) => (
                      <tr key={id}>
                        <td>{id}</td>
                        <td>{c.channel}</td>
                        <td>
                          {Math.round(c.position.x)} /{" "}
                          {Math.round(c.position.y)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button
                variant="primary"
                disabled={
                  !canRestore ||
                  dirty ||
                  busy ||
                  selected.version === currentVersion
                }
                onClick={async () => {
                  if (
                    !confirm(
                      `ย้อนแผนทีมไปใช้ตำแหน่งและ Channel ของ V${selected.version}? ระบบจะบันทึกเป็นเวอร์ชันใหม่`,
                    )
                  )
                    return;
                  setError("");
                  if (await onRestore(selected.id)) {
                    setSelected(null);
                    await load();
                  }
                }}
              >
                ใช้แผน V{selected.version}
              </Button>
              {!canRestore && (
                <p className="mt-2 text-xs text-slate-400">
                  ผู้ดูแลระบบเป็นผู้ย้อนเวอร์ชัน
                </p>
              )}
              {dirty && (
                <p className="mt-2 text-xs text-amber-300">
                  บันทึกร่างหรือโหลดแผนทีมล่าสุดก่อนย้อน
                </p>
              )}
            </>
          ) : (
            <p className="p-4 text-sm text-slate-400">
              เลือกเวอร์ชันเพื่อดูตำแหน่งและ Channel ก่อนย้อน
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
