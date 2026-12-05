import { useEffect, useState } from "react";
import { api, downloadJSON } from "./api";
import { Button, Field, Modal } from "./ui";
interface RemoteSeat {
  model?: { ID: number };
  ID?: number;
  name?: string;
}
interface Preview {
  mode: string;
  dryRun: boolean;
  publishAllowed: boolean;
  previewToken?: string | null;
  sourceSeatId: string;
  targetSeatId: string;
  baseVersions: Record<string, number>;
  sentBody: {
    ID: number;
    name: string;
    zoning: unknown[];
    seatCount: number;
    maxChannel: number;
  };
  comparison: {
    added: string[];
    replaced: string[];
    removed: string[];
    targetName: string;
    targetZoneCount: number;
  };
  pixelPlan: {
    controllerVersion?: number;
    controllers: {
      id: string;
      channel: number;
      devices: number;
      position: { x: number; y: number };
      ranges: { area: string; min: number; max: number }[];
    }[];
    assignments: {
      controllerId: string;
      area: string;
      name: string;
      channel: number;
      pixelId: number;
    }[];
    seatCount: number;
    copiedPixels?: boolean;
  };
}
export function UpstreamPreview({
  sourceSeatId,
  sourceName,
  initialTarget = "",
  canCreate,
  onClose,
  onSaved,
}: {
  sourceSeatId: string;
  sourceName: string;
  initialTarget?: string;
  canCreate: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [mode, setMode] = useState(initialTarget ? "existing" : "new"),
    [target, setTarget] = useState(initialTarget),
    [name, setName] = useState(sourceName),
    [seats, setSeats] = useState<RemoteSeat[]>([]),
    [preview, setPreview] = useState<Preview | null>(null),
    [busy, setBusy] = useState(false),
    [publishing, setPublishing] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [confirmPublish, setConfirmPublish] = useState(false),
    [confirmation, setConfirmation] = useState(""),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(0);
  async function loadSeats() {
    const d = await api<RemoteSeat[] | { result: RemoteSeat[] }>(
      "/proxy/seats",
    );
    setSeats(Array.isArray(d) ? d : d.result || []);
  }
  useEffect(() => {
    loadSeats().catch((e) => setError(e.message));
  }, []);
  async function prepare() {
    setBusy(true);
    setPreview(null);
    setError("");
    setNotice("");
    setConfirmPublish(false);
    setConfirmation("");
    try {
      setPreview(
        await api<Preview>("/upstream/preview", {
          mode,
          sourceSeatId,
          targetSeatId: target,
          templateSeatId: target,
          name,
        }),
      );
      setPage(0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const readyToPublish =
    preview?.mode === "existing" &&
    preview.targetSeatId === "90" &&
    preview.publishAllowed &&
    !!preview.previewToken;
  async function publish() {
    if (busy || !readyToPublish || !preview || confirmation !== "PUBLISH")
      return;
    setBusy(true);
    setPublishing(true);
    setError("");
    setNotice("");
    setConfirmPublish(false);
    setConfirmation("");
    // Require a fresh preview for any second attempt, including an uncertain response.
    setPreview(null);
    try {
      const result = await api<{
        success: boolean;
        seatCount: number;
        zoneCount: number;
        safetyBackupId: string;
      }>("/upstream/publish", {
        mode: preview.mode,
        sourceSeatId: preview.sourceSeatId,
        targetSeatId: preview.targetSeatId,
        previewToken: preview.previewToken,
        baseVersions: preview.baseVersions,
        confirm: "PUBLISH",
      });
      if (!result.success) {
        setError(
          `ยังยืนยันข้อมูลบน Seat 90 ไม่ได้ กรุณาตรวจเว็บเดิมก่อนลองส่งใหม่ · สำรองในแอป #${result.safetyBackupId}`,
        );
        return;
      }
      setNotice(
        `Publish ไป Seat 90 แล้ว · ตรวจกลับครบ ${result.zoneCount} โซน / ${result.seatCount.toLocaleString()} ที่นั่ง · สำรองในแอป #${result.safetyBackupId}`,
      );
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPublishing(false);
      setBusy(false);
    }
  }
  const filtered =
    preview?.pixelPlan.assignments.filter((a) =>
      `${a.controllerId} ${a.area} ${a.name} ${a.channel}/${a.pixelId}`
        .toLowerCase()
        .includes(search.toLowerCase()),
    ) || [];
  return (
    <Modal
      title="เชื่อมเว็บเดิม · สร้าง / คัดลอก / แก้ไข"
      wide
      onClose={() => !busy && onClose()}
    >
      <p className="mb-4 text-sm text-amber-200">
        ตรวจ Preview ก่อนส่งทั้งชุดไป Seat 90 การสร้าง Seat ว่างเป็นคำสั่งแยก
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="รูปแบบการทำงาน">
          <select
            aria-label="รูปแบบเชื่อมเว็บเดิม"
            disabled={busy}
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              setPreview(null);
              setConfirmPublish(false);
              setConfirmation("");
              setError("");
              setNotice("");
            }}
          >
            <option value="new">สร้างใหม่จากผังในแอปนี้</option>
            <option value="copy">คัดลอก Seat เว็บเดิมไปสร้างใหม่</option>
            <option value="existing">แก้ไข Seat เดิมด้วยผังในแอปนี้</option>
          </select>
        </Field>
        {mode !== "new" && (
          <Field
            label={
              mode === "copy" ? "Seat ต้นแบบบนเว็บเดิม" : "Seat ปลายทางบนเว็บเดิม"
            }
          >
            <select
              aria-label="เลือก Seat เว็บเดิม"
              disabled={busy}
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                setPreview(null);
                setConfirmPublish(false);
                setConfirmation("");
                setError("");
                setNotice("");
              }}
            >
              <option value="">เลือก Seat…</option>
              {seats.map((s) => {
                const id = s.model?.ID || s.ID;
                return (
                  <option key={id} value={id}>
                    {id} · {s.name || "ไม่มีชื่อ"}
                  </option>
                );
              })}
            </select>
          </Field>
        )}
        {mode !== "existing" && (
          <Field label="ชื่อ Seat ใหม่">
            <input
              aria-label="ชื่อ Seat ใหม่"
              value={name}
              disabled={busy}
              maxLength={160}
              onChange={(e) => {
                setName(e.target.value);
                setPreview(null);
              }}
            />
          </Field>
        )}
      </div>
      <p className="my-3 text-xs text-slate-400">
        {mode === "copy"
          ? "คัดลอกผังและ Channel/Pixel จาก Seat ต้นแบบ โดยล้าง ID ของ Seat/โซน/รายการเดิม ไม่เปลี่ยนต้นฉบับ"
          : "ใช้แผน Controller ที่บันทึกให้ทีมแล้ว จัด Pixel 1–170 ต่อเครื่อง ต่อเนื่องข้ามโซน และตรวจคู่ Channel/Pixel ซ้ำ"}
      </p>
      <div className="flex gap-2">
        <Button
          busy={busy}
          variant="primary"
          disabled={
            (mode !== "new" && !target) || (mode !== "existing" && !name.trim())
          }
          onClick={prepare}
        >
          {publishing
            ? "กำลังส่งและตรวจข้อมูลบน Seat 90…"
            : "สร้าง Preview ข้อมูลที่จะส่ง"}
        </Button>
        <Button
          disabled={busy}
          onClick={() => loadSeats().catch((e) => setError(e.message))}
        >
          รีเฟรช Seat
        </Button>
      </div>
      {error && (
        <p role="alert" className="my-3 text-sm text-rose-300">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="my-3 text-sm text-emerald-300">
          {notice}
        </p>
      )}
      {preview && (
        <div className="mt-5 space-y-4">
          <div className="rounded-xl border border-sky-300/20 p-4 text-sm">
            <p>
              PREVIEW · {preview.sentBody.name} ·{" "}
              {preview.mode === "existing"
                ? `Seat ${preview.targetSeatId}`
                : "Seat ใหม่ (ID 0 · ยังไม่สร้าง)"}
            </p>
            <p>
              {preview.sentBody.zoning.length} โซน ·{" "}
              {preview.sentBody.seatCount.toLocaleString()} ที่นั่ง ·{" "}
              {preview.pixelPlan.copiedPixels
                ? "ไม่มีข้อมูลพิกัด Controller จากต้นแบบ"
                : `${preview.pixelPlan.controllers.length} Controller`}
            </p>
            {preview.mode === "existing" && (
              <p className="mt-2 text-xs text-amber-200">
                ทั้งชุดจะแทนที่ {preview.comparison.targetZoneCount} โซนเดิม · เพิ่ม{" "}
                {preview.comparison.added.length} · ทับ{" "}
                {preview.comparison.replaced.length} · โซนปลายทางที่จะหาย:{" "}
                {preview.comparison.removed.join(", ") || "ไม่มี"}
              </p>
            )}
          </div>
          {readyToPublish && (
            <section
              className="space-y-3 rounded-xl border border-amber-400/30 p-4"
              aria-label="Publish ไป Seat 90"
            >
              {confirmPublish ? (
                <>
                  <p className="text-sm text-amber-100">
                    ยืนยันส่ง {preview.sentBody.zoning.length} โซน และ{" "}
                    {preview.sentBody.seatCount.toLocaleString()} ที่นั่งพร้อม
                    Channel/Pixel ไปแทนที่ผังบน Seat 90 · {preview.sentBody.name}
                  </p>
                  <Field label="พิมพ์ PUBLISH เพื่อยืนยัน">
                    <input
                      autoFocus
                      autoComplete="off"
                      spellCheck={false}
                      value={confirmation}
                      onChange={(e) => setConfirmation(e.target.value)}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="danger"
                      disabled={busy || confirmation !== "PUBLISH"}
                      onClick={() => void publish()}
                    >
                      ยืนยันส่งจริงไป Seat 90
                    </Button>
                    <Button
                      onClick={() => {
                        setConfirmPublish(false);
                        setConfirmation("");
                      }}
                    >
                      ยกเลิกการยืนยัน
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() => setConfirmPublish(true)}
                >
                  Publish ไป Seat 90
                </Button>
              )}
            </section>
          )}
          {preview.mode === "existing" &&
            preview.targetSeatId === "90" &&
            !readyToPublish && (
              <p className="text-xs text-amber-200">
                บันทึก Pixel และ Seat ปลายทางในแอป แล้วสร้าง Preview ใหม่เพื่อเปิด
                Publish
              </p>
            )}
          <p className="text-xs text-slate-400">
            ตำแหน่ง X/Y และรหัส CTRL อยู่ในฐานข้อมูลแอปและไฟล์ Preview ประกอบ
            เว็บเดิมไม่มีช่องรับพิกัด Controller โดยตรง ส่วนข้อมูลที่นั่งใช้ channel / pixelId
            และ channelsString ตามรูปแบบเว็บเดิม
          </p>
          {preview.pixelPlan.copiedPixels && (
            <p className="text-xs text-amber-200">
              โหมดคัดลอกคง Channel/Pixel จากต้นแบบ ยังไม่ได้สร้าง Pixel
              ใหม่หรือบันทึกสำเนาบนเว็บเดิม
            </p>
          )}
          {preview.pixelPlan.controllers.length > 0 && (
            <div className="max-h-52 overflow-auto">
              <table>
                <thead>
                  <tr>
                    <th>Controller / CH</th>
                    <th>ตำแหน่ง X/Y</th>
                    <th>ช่วง Pixel ต่อโซน</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.pixelPlan.controllers.map((c) => (
                    <tr key={c.id}>
                      <td>
                        {c.id} · CH {c.channel}
                      </td>
                      <td>
                        {c.position.x} / {c.position.y}
                      </td>
                      <td>
                        {c.ranges
                          .map((r) => `${r.area}: ${r.min}–${r.max}`)
                          .join(" · ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Field label="ค้นหาที่นั่ง / Channel / Pixel">
            <input
              aria-label="ค้นหา Pixel Preview"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </Field>
          <div className="max-h-64 overflow-auto">
            <table aria-label="ที่นั่งและ Pixel ที่จะส่ง">
              <thead>
                <tr>
                  <th>ที่นั่ง</th>
                  <th>Controller</th>
                  <th>Channel</th>
                  <th>Pixel</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(page * 100, (page + 1) * 100).map((a, i) => (
                  <tr key={i}>
                    <td>{a.name}</td>
                    <td>{a.controllerId}</td>
                    <td>{a.channel}</td>
                    <td>{a.pixelId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Button disabled={!page} onClick={() => setPage((p) => p - 1)}>
              ก่อนหน้า
            </Button>
            <span>
              {page + 1} / {Math.max(1, Math.ceil(filtered.length / 100))} ·{" "}
              {filtered.length.toLocaleString()} ที่นั่ง
            </span>
            <Button
              disabled={(page + 1) * 100 >= filtered.length}
              onClick={() => setPage((p) => p + 1)}
            >
              ถัดไป
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() =>
                downloadJSON(
                  preview,
                  `seat-${sourceSeatId}-${mode}-preview.json`,
                )
              }
            >
              ดาวน์โหลด Preview ทั้งชุด
            </Button>
            {mode !== "copy" && (
              <Button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    const r = await api<{
                      seatCount: number;
                      safetyBackupId: string;
                    }>("/controller-pixels/apply", {
                      sourceSeatId,
                      controllerVersion: preview.pixelPlan.controllerVersion,
                      baseVersions: preview.baseVersions,
                      ...(mode === "existing" ? { targetSeatId: target } : {}),
                    });
                    setPreview(null);
                    setNotice(
                      `บันทึก Pixel ${r.seatCount.toLocaleString()} ที่นั่งในแอปแล้ว · สำรองก่อนทำ #${r.safetyBackupId} · ยังไม่ส่งเว็บเดิม`,
                    );
                    onSaved();
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                บันทึก Pixel{mode === "existing" ? " และ Seat ปลายทาง" : ""} ในแอป
              </Button>
            )}
            {mode === "new" && canCreate && (
              <Button
                disabled={busy}
                onClick={async () => {
                  if (
                    !confirm(
                      `สร้าง Seat ว่างชื่อ ${name} บนเว็บเดิม? ยังไม่ส่งผังหรือ Pixel`,
                    )
                  )
                    return;
                  setBusy(true);
                  setError("");
                  try {
                    const r = await api<{ id: number; name: string }>(
                      "/upstream/targets",
                      { name, confirm: "CREATE_EMPTY_SEAT" },
                    );
                    await loadSeats();
                    setTarget(String(r.id));
                    setMode("existing");
                    setPreview(null);
                    setNotice(
                      `สร้าง Seat ${r.id} ว่างแล้ว กด Preview อีกครั้งก่อนบันทึก Pixel และผูกปลายทางในแอป`,
                    );
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                สร้าง Seat ว่างใหม่บนเว็บเดิม
              </Button>
            )}
          </div>
          <details>
            <summary className="cursor-pointer text-xs text-slate-400">
              ดู Payload รูปแบบเว็บเดิม
            </summary>
            <pre className="mt-2 max-h-72">
              {JSON.stringify(preview.sentBody, null, 2).slice(0, 25000)}
              {"\n… ดาวน์โหลด Preview เพื่อดูทั้งหมด"}
            </pre>
          </details>
        </div>
      )}
    </Modal>
  );
}
