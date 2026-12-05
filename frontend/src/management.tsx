import { useState, useEffect, useRef } from "react";
import {
  History,
  Archive,
  Users,
  KeyRound,
  ArrowLeft,
  LogOut,
  Download,
  RotateCcw,
  Plus,
  Search,
  Shield,
  FileJson,
  CheckCircle2,
  RefreshCw,
} from "lucide-react";
import type { User, AuditLog, BackupInfo, BackupFile } from "./types";
import { api, ApiError, downloadJSON, downloadURL, time } from "./api";
import {
  ControllerRestorePreview,
  type RestorePreview,
} from "./restore-preview";
import { Brand, Button, Field, Modal, Empty, useNotice, useTask } from "./ui";

const actionNames: Record<string, string> = {
  "zone.insert": "สร้างโซน",
  "zone.update": "แก้ไขโซน",
  "zone.delete": "ลบโซน",
  "controller_plan.save": "บันทึกแผน Controller",
  "controller_plan.restore": "ย้อนแผน Controller",
  "pixel_plan.applied": "บันทึก Pixel ตามแผน Controller",
  "upstream.empty_seat.attempt": "เริ่มสร้าง Seat ว่างบนเว็บเดิม",
  "upstream.empty_seat.created": "สร้าง Seat ว่างบนเว็บเดิม",
  "auth.setup": "สร้างผู้ดูแลคนแรก",
  "auth.login": "เข้าสู่ระบบ",
  "auth.login_failed": "เข้าสู่ระบบไม่สำเร็จ",
  "auth.logout": "ออกจากระบบ",
  "auth.password_changed": "เปลี่ยนรหัสผ่าน",
  "backup.created": "สร้างจุดสำรอง",
  "backup.downloaded": "ดาวน์โหลดไฟล์สำรอง",
  "restore.full": "Restore ทุก Seat",
  "restore.zone": "Restore โซน",
  "user.created": "สร้างบัญชี",
  "user.updated": "แก้ไขบัญชี",
  "request.completed": "คำขอใช้งาน",
  "publish.attempt": "เริ่มส่งข้อมูลขึ้นระบบเดิม",
  "publish.result": "ผลการส่งข้อมูลขึ้นระบบเดิม",
};
type Tab = "history" | "backups" | "users" | "account";
interface RestoreTarget {
  path: string;
  body: Record<string, unknown>;
  description: string;
}
export default function Management({
  user,
  onLogout,
}: {
  user: User;
  onLogout: () => Promise<void>;
}) {
  const initial = location.hash.slice(1) as Tab;
  const [tab, setTab] = useState<Tab>(
    user.role === "admin" &&
      ["history", "backups", "users", "account"].includes(initial)
      ? initial
      : user.role === "admin"
        ? "history"
        : "account",
  );
  const [logs, setLogs] = useState<AuditLog[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [filters, setFilters] = useState({ username: "", seat_id: "", kind: "" }),
    [backups, setBackups] = useState<BackupInfo[]>([]),
    [users, setUsers] = useState<User[]>([]);
  const [detail, setDetail] = useState<AuditLog | null>(null),
    [restore, setRestore] = useState<RestoreTarget | null>(null),
    [confirmation, setConfirmation] = useState("");
  const [file, setFile] = useState<BackupFile | null>(null),
    [fileName, setFileName] = useState(""),
    [fileInfo, setFileInfo] = useState<{
      zoneCount: number;
      seatIds: string[];
      createdAt: string;
      hasControllers: boolean;
      controllerPlanCount: number;
      controllerRevisionCount: number;
      controllerCount: number;
    } | null>(null),
    [resetUser, setResetUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const [restorePreview, setRestorePreview] = useState<RestorePreview | null>(
    null,
  );
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [previewReviewed, setPreviewReviewed] = useState(false);
  const previewSequence = useRef(0);
  const { busy, run } = useTask();
  const notify = useNotice();
  const fileSequence = useRef(0),
    loadSequence = useRef(0);
  async function loadHistory(more = false) {
    const query = new URLSearchParams(filters);
    if (more && cursor) query.set("before", cursor);
    const result = await api<{ logs: AuditLog[]; nextCursor: string | null }>(
      "/audit?" + query,
    );
    setLogs((old) => (more ? [...old, ...result.logs] : result.logs));
    setCursor(result.nextCursor);
  }
  async function loadBackups() {
    setBackups((await api<{ backups: BackupInfo[] }>("/backups")).backups);
  }
  async function loadUsers() {
    setUsers((await api<{ users: User[] }>("/admin/users")).users);
  }
  async function load() {
    const seq = ++loadSequence.current;
    setLoading(true);
    setError("");
    try {
      if (tab === "history") await loadHistory();
      if (tab === "backups") await loadBackups();
      if (tab === "users") await loadUsers();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      if (seq === loadSequence.current) setLoading(false);
    }
  }
  useEffect(() => {
    location.hash = tab;
    load();
  }, [tab]);
  function beginRestore(target: RestoreTarget) {
    previewSequence.current++;
    setDetail(null);
    setRestore(target);
    setConfirmation("");
    setRestorePreview(null);
    setPreviewReviewed(false);
    setPreviewError("");
    if (target.path.startsWith("/backups/")) void loadRestorePreview(target);
  }
  async function loadRestorePreview(target: RestoreTarget) {
    const seq = ++previewSequence.current;
    setPreviewLoading(true);
    setRestorePreview(null);
    setPreviewReviewed(false);
    setConfirmation("");
    setPreviewError("");
    try {
      const result = await api<RestorePreview>(
        target.path.replace(/\/restore$/, "/preview"),
        target.body,
      );
      if (seq === previewSequence.current) setRestorePreview(result);
    } catch (e) {
      if (seq === previewSequence.current)
        setPreviewError((e as Error).message);
    } finally {
      if (seq === previewSequence.current) setPreviewLoading(false);
    }
  }
  const tabs: { id: Tab; label: string; icon: typeof History }[] = [
    ...(user.role === "admin"
      ? [
          { id: "history" as Tab, label: "ประวัติการกระทำ", icon: History },
          { id: "backups" as Tab, label: "สำรอง / Restore", icon: Archive },
          { id: "users" as Tab, label: "จัดการผู้ใช้", icon: Users },
        ]
      : []),
    { id: "account", label: "บัญชีของฉัน", icon: KeyRound },
  ];
  return (
    <div className="min-h-dvh">
      <header className="flex flex-wrap items-center gap-5 border-b border-slate-700/40 bg-[#151c29] px-6 py-4">
        <Brand />
        <a
          href="/"
          className="flex items-center gap-2 text-xs text-slate-400 hover:text-slate-100"
        >
          <ArrowLeft size={14} />
          กลับพื้นที่จัดที่นั่ง
        </a>
        <span className="ml-auto text-xs text-slate-400">
          {user.display_name}
        </span>
        <Button variant="ghost" onClick={() => run(onLogout)}>
          <LogOut size={15} />
          ออกจากระบบ
        </Button>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-8 md:px-8">
        <div className="mb-8 flex items-center justify-between">
          <div>
            <p className="mb-2 text-[10px] tracking-[.2em] text-slate-500">
              TEAM WORKSPACE
            </p>
            <h1 className="text-2xl font-semibold">บัญชีและประวัติ</h1>
            <p className="mt-2 text-sm text-slate-500">
              ตรวจสอบการทำงานของทีม และย้อนคืนข้อมูลในพื้นที่จัดที่นั่ง
            </p>
          </div>
          <span className="pill hidden !text-amber-200 sm:inline-flex">
            <Shield size={13} />
            {user.role === "admin" ? "ผู้ดูแลระบบ" : "ผู้แก้ไข"}
          </span>
        </div>
        <nav className="mb-6 flex flex-wrap gap-2" aria-label="ส่วนจัดการ">
          {tabs.map(({ id, label, icon: Icon }) => (
            <Button
              key={id}
              variant={tab === id ? "primary" : "ghost"}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              <Icon size={15} />
              {label}
            </Button>
          ))}
        </nav>
        {error && (
          <p role="alert" className="mb-4 text-rose-300">
            {error}
          </p>
        )}
        {tab === "history" && (
          <section className="panel">
            <div className="mb-6 flex justify-between">
              <div>
                <h2 className="text-lg font-semibold">ประวัติการกระทำ</h2>
                <p className="mt-1 text-xs text-slate-500">
                  บันทึกชื่อบัญชี เวลา และข้อมูลก่อน/หลังแก้ไข · เวลาไทย UTC+7
                </p>
              </div>
              <Button onClick={() => run(() => loadHistory())} disabled={busy}>
                <RefreshCw size={14} />
              </Button>
            </div>
            <form
              className="mb-5 flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                run(() => loadHistory());
              }}
            >
              <Field label="บัญชี">
                <input
                  value={filters.username}
                  onChange={(e) =>
                    setFilters((old) => ({ ...old, username: e.target.value }))
                  }
                  placeholder="ทุกบัญชี"
                  maxLength={64}
                />
              </Field>
              <Field label="Seat ID">
                <input
                  value={filters.seat_id}
                  onChange={(e) =>
                    setFilters((old) => ({ ...old, seat_id: e.target.value }))
                  }
                  placeholder="ทุก Seat"
                  maxLength={50}
                />
              </Field>
              <Field label="ประเภท">
                <select
                  value={filters.kind}
                  onChange={(e) =>
                    setFilters((old) => ({ ...old, kind: e.target.value }))
                  }
                >
                  <option value="">ทั้งหมด</option>
                  <option value="zones">การเปลี่ยนข้อมูลโซน</option>
                </select>
              </Field>
              <Button type="submit" variant="primary" busy={busy}>
                <Search size={14} />
                ค้นหา
              </Button>
            </form>
            <div className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    <th>เวลา / รายการ</th>
                    <th>บัญชี</th>
                    <th>การกระทำ</th>
                    <th>Seat / Zone</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => (
                    <tr key={log.id}>
                      <td className="whitespace-nowrap text-xs text-slate-400">
                        {time(log.created_at)}
                        <p className="mt-1 text-[10px] text-slate-600">
                          #{log.id}
                        </p>
                      </td>
                      <td>
                        <span className="pill !text-slate-300">
                          {log.username}
                        </span>
                      </td>
                      <td>
                        <span className="text-xs">
                          {actionNames[log.action] || log.action}
                        </span>
                        <p className="mt-1 text-[10px] text-slate-500">
                          {String(
                            log.details?.request ||
                              (log.details?.method
                                ? `${log.details.method} ${log.details.path} · ${log.details.status}`
                                : ""),
                          )}
                        </p>
                      </td>
                      <td className="text-xs text-slate-400">
                        {log.seat_id || "—"} / {log.area || "—"}
                      </td>
                      <td>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            run(async () =>
                              setDetail(
                                (
                                  await api<{ log: AuditLog }>(
                                    `/audit/${log.id}`,
                                  )
                                ).log,
                              ),
                            )
                          }
                        >
                          รายละเอียด{log.zone_id ? " / Restore" : ""}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!logs.length && (
                <Empty>
                  {loading ? "กำลังโหลด…" : "ไม่พบรายการที่ตรงกับเงื่อนไข"}
                </Empty>
              )}
            </div>
            <div className="mt-5 flex items-center justify-between">
              <small className="text-slate-500">
                แสดง {logs.length} รายการ
              </small>
              {cursor && (
                <Button
                  busy={busy}
                  onClick={() => run(() => loadHistory(true))}
                >
                  โหลดรายการถัดไป
                </Button>
              )}
            </div>
          </section>
        )}
        {tab === "backups" && (
          <>
            <div className="mb-6 grid gap-5 md:grid-cols-2">
              <section className="panel">
                <div className="mb-5 grid size-11 place-items-center rounded-xl bg-amber-300/10 text-amber-200">
                  <Archive size={21} />
                </div>
                <h2 className="text-lg font-semibold">
                  สำรองทุก Seat / Zone และ Controller
                </h2>
                <p className="mb-5 mt-2 text-sm leading-relaxed text-slate-400">
                  ไฟล์ JSON เดียว รวมทุกโซน ข้อมูลที่นั่ง และแผน Controller ที่บันทึกให้ทีมแล้ว
                  ทั้งตำแหน่ง เลข Channel ต้นแบบโซนที่ดูแล และประวัติทุกเวอร์ชัน
                </p>
                <form
                  className="space-y-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const label = new FormData(event.currentTarget).get(
                      "label",
                    );
                    run(async () => {
                      const result = await api<{ id: string }>("/backups", {
                        label,
                      });
                      downloadURL(`/api/backups/${result.id}/download`);
                      await loadBackups();
                      notify(`สร้างจุดสำรอง #${result.id} แล้ว`);
                    });
                  }}
                >
                  <Field label="ชื่อจุดสำรอง">
                    <input
                      name="label"
                      placeholder="เช่น ก่อนจัดเลขรอบใหม่"
                      maxLength={160}
                    />
                  </Field>
                  <Button type="submit" variant="primary" busy={busy}>
                    <Download size={14} />
                    สร้างและดาวน์โหลดไฟล์สำรอง
                  </Button>
                </form>
                <p className="mt-5 text-[11px] leading-relaxed text-slate-500">
                  บันทึกร่าง Controller ให้ทีมก่อนสำรอง ร่างบนเครื่องไม่รวมในไฟล์ บัญชี สิทธิ์
                  และประวัติการกระทำทั่วไปไม่ย้ายตามไฟล์ Restore รวมประวัติ Controller
                  จากไฟล์กับประวัติเดิม และสร้างเวอร์ชันกู้คืนใหม่
                </p>
              </section>
              <section className="panel">
                <div className="mb-5 grid size-11 place-items-center rounded-xl bg-sky-300/10 text-sky-200">
                  <RotateCcw size={21} />
                </div>
                <h2 className="text-lg font-semibold">Restore จากไฟล์</h2>
                <p className="mb-5 mt-2 text-sm text-slate-400">
                  ตรวจสอบไฟล์ จำนวนโซน แผน Controller และประวัติก่อนกู้คืน
                </p>
                <Field label="ไฟล์ .json (ไม่เกิน 90 MB)">
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={async (event) => {
                      const seq = ++fileSequence.current;
                      setFile(null);
                      setFileInfo(null);
                      const file = event.currentTarget.files?.[0];
                      if (!file) return;
                      run(async () => {
                        if (file.size > 90 * 1024 * 1024)
                          throw new Error("ไฟล์ต้องไม่เกิน 90 MB");
                        const data = JSON.parse(
                          await file.text(),
                        ) as BackupFile;
                        const info = await api<{
                          zoneCount: number;
                          seatIds: string[];
                          createdAt: string;
                          hasControllers: boolean;
                          controllerPlanCount: number;
                          controllerRevisionCount: number;
                          controllerCount: number;
                        }>("/backups/validate", { backup: data });
                        if (seq !== fileSequence.current) return;
                        setFile(data);
                        setFileName(file.name);
                        setFileInfo(info);
                      });
                    }}
                  />
                </Field>
                {fileInfo && (
                  <div className="my-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-xs">
                    <p className="mb-2 flex items-center gap-2 font-medium text-emerald-300">
                      <CheckCircle2 size={14} />
                      รูปแบบและ Checksum ถูกต้อง
                    </p>
                    <p>{fileName}</p>
                    <p className="mt-1 text-slate-400">
                      {fileInfo.zoneCount} โซน · {fileInfo.seatIds.length} Seat
                      · {time(fileInfo.createdAt)}
                    </p>
                    <p className="mt-1 break-all text-slate-500">
                      Seat:{" "}
                      {fileInfo.seatIds.join(", ") || "ไม่มีข้อมูล (จะล้างทุกโซน)"}
                    </p>
                    <p className="mt-2 text-slate-400">
                      {fileInfo.hasControllers
                        ? `${fileInfo.controllerPlanCount} แผน · ${fileInfo.controllerCount} Controller · ${fileInfo.controllerRevisionCount} ประวัติ`
                        : "ไฟล์รุ่นเก่า ไม่มีแผน Controller — คงแผนและประวัติ Controller ปัจจุบันไว้"}
                    </p>
                  </div>
                )}
                <Button
                  variant="danger"
                  className="mt-4"
                  disabled={!file || busy}
                  onClick={() =>
                    beginRestore({
                      path: "/backups/restore",
                      body: { backup: file },
                      description: `ไฟล์ ${fileName} (${fileInfo?.zoneCount} โซน) แทนที่ข้อมูลทุก Seat / Zone · ${fileInfo?.hasControllers ? `กู้คืน ${fileInfo.controllerPlanCount} แผน Controller รวม ${fileInfo.controllerRevisionCount} ประวัติ` : "ไฟล์รุ่นเก่า คง Controller ปัจจุบัน"}`,
                    })
                  }
                >
                  <RotateCcw size={14} />
                  Restore ทั้งไฟล์
                </Button>
                <p className="mt-4 text-[11px] leading-relaxed text-amber-200/70">
                  จะสร้างจุดสำรองก่อน restore อัตโนมัติ สามารถย้อนกลับได้
                  และไม่ส่งข้อมูลขึ้นระบบเดิม แผน Controller ที่ไม่มีในไฟล์จะคงไว้ และไม่กำหนด
                  Pixel เพิ่ม
                </p>
              </section>
            </div>
            <section className="panel">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold">จุดสำรองในระบบ</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    แสดง 100 รายการล่าสุด รวมจุดสำรองอัตโนมัติก่อน Restore และ Publish
                  </p>
                </div>
                <Button disabled={busy} onClick={() => run(loadBackups)}>
                  <RefreshCw size={14} />
                </Button>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>วันที่</th>
                      <th>ชื่อจุดสำรอง</th>
                      <th>ผู้สร้าง</th>
                      <th>โซน</th>
                      <th>Controller / ประวัติ</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {backups.map((backup) => (
                      <tr key={backup.id}>
                        <td className="whitespace-nowrap text-xs text-slate-400">
                          {time(backup.created_at)}
                          <p className="mt-1 text-[10px] text-slate-600">
                            #{backup.id}
                          </p>
                        </td>
                        <td className="text-xs">{backup.label}</td>
                        <td className="text-xs text-slate-400">
                          {backup.created_by}
                        </td>
                        <td className="text-xs">{backup.zone_count}</td>
                        <td className="text-xs">
                          {backup.format_version >= 2
                            ? `${backup.controller_plan_count} แผน / ${backup.controller_revision_count} ประวัติ`
                            : "รุ่นเก่า · ไม่มี Controller"}
                        </td>
                        <td>
                          <div className="flex gap-2">
                            <a
                              className="btn btn-default"
                              download
                              href={`/api/backups/${backup.id}/download`}
                            >
                              <Download size={13} />
                              ดาวน์โหลด
                            </a>
                            <Button
                              variant="danger"
                              disabled={busy}
                              onClick={() =>
                                beginRestore({
                                  path: `/backups/${backup.id}/restore`,
                                  body: {},
                                  description: `จุดสำรอง #${backup.id} — ${backup.label} (${backup.zone_count} โซน) แทนที่ข้อมูลทุก Seat / Zone · ${backup.format_version >= 2 ? `กู้คืน ${backup.controller_plan_count} แผน Controller รวม ${backup.controller_revision_count} ประวัติ` : "คง Controller ปัจจุบัน"}`,
                                })
                              }
                            >
                              Restore
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!backups.length && (
                  <Empty>{loading ? "กำลังโหลด…" : "ยังไม่มีจุดสำรอง"}</Empty>
                )}
              </div>
            </section>
          </>
        )}
        {tab === "users" && (
          <>
            <section className="panel mb-6">
              <div className="mb-5 flex justify-between">
                <div>
                  <h2 className="text-lg font-semibold">บัญชีของทีม</h2>
                  <p className="mt-2 text-xs leading-relaxed text-slate-500">
                    ผู้แก้ไขจัด Seat และ Publish ได้ · ผู้ดูแลจัดการบัญชี ดูประวัติ และ
                    Restore ได้
                  </p>
                </div>
                <Button disabled={busy} onClick={() => run(loadUsers)}>
                  <RefreshCw size={14} />
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>บัญชี</th>
                      <th>ชื่อ</th>
                      <th>สิทธิ์</th>
                      <th>สถานะ</th>
                      <th>จัดการ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((member) => (
                      <tr key={member.id}>
                        <td className="text-xs">
                          {member.username}
                          {member.id === user.id && (
                            <small className="ml-2 text-slate-500">คุณ</small>
                          )}
                        </td>
                        <td className="text-xs text-slate-400">
                          {member.display_name}
                        </td>
                        <td>
                          <span className="pill">
                            {member.role === "admin" ? "ผู้ดูแล" : "ผู้แก้ไข"}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`text-xs ${member.active ? "text-emerald-400" : "text-rose-400"}`}
                          >
                            {member.active ? "ใช้งาน" : "ปิดบัญชี"}
                          </span>
                        </td>
                        <td>
                          {member.id !== user.id && (
                            <div className="flex flex-wrap gap-1">
                              <Button
                                disabled={busy}
                                onClick={() =>
                                  run(async () => {
                                    if (
                                      !confirm(
                                        `${member.active ? "ปิด" : "เปิด"}บัญชี ${member.username}?`,
                                      )
                                    )
                                      return;
                                    await api(
                                      `/admin/users/${member.id}`,
                                      { active: !member.active },
                                      "PATCH",
                                    );
                                    await loadUsers();
                                  })
                                }
                              >
                                {member.active ? "ปิดบัญชี" : "เปิดบัญชี"}
                              </Button>
                              <Button
                                disabled={busy}
                                onClick={() =>
                                  run(async () => {
                                    const role =
                                      member.role === "admin"
                                        ? "editor"
                                        : "admin";
                                    if (
                                      !confirm(
                                        `เปลี่ยน ${member.username} เป็น${role === "admin" ? "ผู้ดูแล" : "ผู้แก้ไข"}?`,
                                      )
                                    )
                                      return;
                                    await api(
                                      `/admin/users/${member.id}`,
                                      { role },
                                      "PATCH",
                                    );
                                    await loadUsers();
                                  })
                                }
                              >
                                เปลี่ยนสิทธิ์
                              </Button>
                              <Button onClick={() => setResetUser(member)}>
                                รีเซ็ตรหัสผ่าน
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-4 text-[11px] text-slate-500">
                ปิดบัญชี เปลี่ยนสิทธิ์ หรือรีเซ็ตรหัสผ่าน จะยกเลิก session ของบัญชีนั้นทุกอุปกรณ์
              </p>
            </section>
            <section className="panel">
              <h2 className="mb-5 text-lg font-semibold">เพิ่มสมาชิก</h2>
              <form
                className="max-w-xl space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const data = Object.fromEntries(new FormData(form));
                  run(async () => {
                    await api("/admin/users", data);
                    form.reset();
                    await loadUsers();
                    notify("เพิ่มบัญชีแล้ว");
                  });
                }}
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="ชื่อบัญชี">
                    <input
                      name="username"
                      required
                      minLength={3}
                      maxLength={64}
                      pattern="[a-zA-Z0-9_.\-]{3,64}"
                      autoComplete="off"
                    />
                  </Field>
                  <Field label="ชื่อที่แสดง">
                    <input name="display_name" required maxLength={100} />
                  </Field>
                  <Field label="รหัสผ่านเริ่มต้น (10–128 ตัว)">
                    <input
                      name="password"
                      type="password"
                      required
                      minLength={10}
                      maxLength={128}
                      autoComplete="new-password"
                    />
                  </Field>
                  <Field label="สิทธิ์">
                    <select name="role">
                      <option value="editor">ผู้แก้ไข</option>
                      <option value="admin">ผู้ดูแล</option>
                    </select>
                  </Field>
                </div>
                <Button type="submit" variant="primary" busy={busy}>
                  <Plus size={15} />
                  สร้างบัญชี
                </Button>
              </form>
            </section>
          </>
        )}
        {tab === "account" && (
          <section className="panel max-w-2xl">
            <h2 className="text-lg font-semibold">บัญชีของฉัน</h2>
            <div className="my-5 flex gap-3">
              <span className="pill">{user.username}</span>
              <span className="pill">
                {user.role === "admin" ? "ผู้ดูแล" : "ผู้แก้ไข"}
              </span>
            </div>
            <h3 className="section-title">เปลี่ยนรหัสผ่าน</h3>
            <p className="mb-5 text-xs text-slate-500">
              เมื่อเปลี่ยนแล้วจะออกจากระบบทุกอุปกรณ์ กรุณาเข้าสู่ระบบอีกครั้ง
            </p>
            <form
              className="max-w-md space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                const data = Object.fromEntries(
                  new FormData(event.currentTarget),
                );
                run(async () => {
                  if (data.password !== data.confirmation)
                    throw new Error("รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน");
                  await api("/auth/password", data);
                  location.assign("/login");
                });
              }}
            >
              <Field label="รหัสผ่านเดิม">
                <input
                  name="currentPassword"
                  type="password"
                  required
                  maxLength={128}
                  autoComplete="current-password"
                />
              </Field>
              <Field label="รหัสผ่านใหม่ (10–128 ตัว)">
                <input
                  name="password"
                  type="password"
                  required
                  minLength={10}
                  maxLength={128}
                  autoComplete="new-password"
                />
              </Field>
              <Field label="ยืนยันรหัสผ่านใหม่">
                <input
                  name="confirmation"
                  type="password"
                  required
                  minLength={10}
                  maxLength={128}
                  autoComplete="new-password"
                />
              </Field>
              <Button type="submit" variant="primary" busy={busy}>
                <KeyRound size={14} />
                เปลี่ยนรหัสผ่าน
              </Button>
            </form>
          </section>
        )}
      </main>
      {detail && (
        <Modal
          title={`ประวัติ #${detail.id}`}
          onClose={() => setDetail(null)}
          wide
        >
          <div className="mb-5 flex flex-wrap gap-2">
            <span className="pill !text-slate-200">
              {actionNames[detail.action] || detail.action}
            </span>
            <span className="pill">{detail.username}</span>
            <span className="pill">{time(detail.created_at)}</span>
            {detail.zone_id && (
              <span className="pill">
                Seat {detail.seat_id} / Zone {detail.area}
              </span>
            )}
          </div>
          <pre className="mb-5 max-h-32">
            {JSON.stringify(detail.details, null, 2)}
          </pre>
          {detail.action.startsWith("controller_plan.") && (
            <div className="mb-5 grid gap-4 md:grid-cols-2">
              {(["before", "after"] as const).map((side) => (
                <div key={side}>
                  <h3 className="mb-2 text-xs font-medium">
                    {side === "before" ? "แผนก่อนเปลี่ยน" : "แผนหลังเปลี่ยน"}
                  </h3>
                  <pre className="max-h-72">
                    {JSON.stringify(detail[`${side}_data`], null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          )}
          {detail.action.startsWith("zone.") && (
            <>
              <ChangeSummary log={detail} />
              <div className="mb-5 grid gap-4 md:grid-cols-2">
                {(["before", "after"] as const).map((side) => (
                  <div key={side}>
                    <h3 className="mb-2 text-xs font-medium">
                      {side === "before" ? "ก่อนเปลี่ยน" : "หลังเปลี่ยน"}
                    </h3>
                    <pre className="max-h-72">
                      {JSON.stringify(detail[`${side}_data`], null, 2)?.slice(
                        0,
                        16000,
                      ) || "ไม่มีข้อมูล"}
                      {(JSON.stringify(detail[`${side}_data`])?.length || 0) >
                      16000
                        ? "\n… ดาวน์โหลด JSON เพื่อดูทั้งหมด"
                        : ""}
                    </pre>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="flex flex-wrap justify-between gap-3">
            <Button
              onClick={() =>
                downloadJSON(detail, `seat-history-${detail.id}.json`)
              }
            >
              <FileJson size={14} />
              ดาวน์โหลดรายละเอียด JSON
            </Button>
            {detail.action.startsWith("zone.") && (
              <div className="flex flex-wrap gap-2">
                {(["before", "after"] as const).map((side) => (
                  <Button
                    key={side}
                    variant="danger"
                    onClick={() =>
                      beginRestore({
                        path: `/audit/${detail.id}/restore`,
                        body: { side },
                        description: `โซน ${detail.area} ใน Seat ${detail.seat_id} เป็นสถานะ${side === "before" ? "ก่อน" : "หลัง"}เปลี่ยน #${detail.id}${detail[`${side}_data`] ? "" : " (จะลบโซนนี้)"}`,
                      })
                    }
                  >
                    คืนค่า{side === "before" ? "ก่อน" : "หลัง"}เปลี่ยน
                  </Button>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}
      {restore && (
        <Modal
          title={
            restore.path.startsWith("/backups/")
              ? "Preview ก่อน Restore"
              : "ยืนยัน Restore"
          }
          wide={restore.path.startsWith("/backups/")}
          onClose={() => !busy && setRestore(null)}
        >
          <p className="mb-4 text-sm leading-relaxed text-slate-300">
            {restore.description}
          </p>
          {restore.path.startsWith("/backups/") && (
            <>
              {previewLoading && (
                <p role="status" className="mb-4 text-sm text-slate-400">
                  กำลังเปรียบเทียบกับข้อมูลทีม…
                </p>
              )}
              {previewError && (
                <p role="alert" className="mb-4 text-sm text-rose-300">
                  {previewError}
                </p>
              )}
              {restorePreview && (
                <ControllerRestorePreview
                  key={restorePreview.previewToken}
                  preview={restorePreview}
                />
              )}
              <div className="mb-4 flex justify-end gap-2">
                <Button
                  disabled={busy || previewLoading}
                  onClick={() => void loadRestorePreview(restore)}
                >
                  รีเฟรช Preview
                </Button>
                {!previewReviewed && (
                  <Button
                    variant="primary"
                    disabled={busy || previewLoading || !restorePreview}
                    onClick={() => setPreviewReviewed(true)}
                  >
                    ต่อไป: ยืนยัน Restore
                  </Button>
                )}
              </div>
            </>
          )}
          <div className="mb-5 rounded-xl border border-amber-300/25 bg-amber-300/5 p-4 text-xs leading-relaxed text-amber-200">
            ระบบจะเก็บจุดสำรองปัจจุบันก่อนทำ และบันทึกการกู้คืนเป็นประวัติใหม่
            <br />
            บัญชีผู้ใช้และประวัติเดิมยังอยู่ · ไม่ส่งข้อมูลขึ้นระบบเดิม
          </div>
          {(!restore.path.startsWith("/backups/") || previewReviewed) && (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                run(async () => {
                  if (
                    restore.path.startsWith("/backups/") &&
                    (!restorePreview || previewLoading)
                  )
                    return;
                  let result: { safetyBackupId: string };
                  try {
                    result = await api<{ safetyBackupId: string }>(
                      restore.path,
                      {
                        ...restore.body,
                        confirm: confirmation,
                        ...(restorePreview
                          ? { previewToken: restorePreview.previewToken }
                          : {}),
                      },
                    );
                  } catch (error) {
                    if (
                      error instanceof ApiError &&
                      error.status === 409 &&
                      restore.path.startsWith("/backups/")
                    )
                      await loadRestorePreview(restore);
                    throw error;
                  }
                  setRestore(null);
                  setFile(null);
                  setFileInfo(null);
                  await load();
                  notify(
                    `Restore สำเร็จ · จุดสำรองก่อนทำ #${result.safetyBackupId}`,
                  );
                });
              }}
            >
              <Field label="พิมพ์ RESTORE เพื่อยืนยัน">
                <input
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  autoComplete="off"
                  autoFocus
                  required
                />
              </Field>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => setRestore(null)}
                >
                  ยกเลิก
                </Button>
                <Button
                  type="submit"
                  variant="danger"
                  busy={busy}
                  disabled={confirmation !== "RESTORE"}
                >
                  <RotateCcw size={14} />
                  Restore
                </Button>
              </div>
            </form>
          )}
          {restore.path.startsWith("/backups/") && !previewReviewed && (
            <div className="flex justify-end">
              <Button disabled={busy} onClick={() => setRestore(null)}>
                ยกเลิก
              </Button>
            </div>
          )}
        </Modal>
      )}
      {resetUser && (
        <Modal
          title={`ตั้งรหัสผ่านใหม่ · ${resetUser.username}`}
          onClose={() => !busy && setResetUser(null)}
        >
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const data = Object.fromEntries(
                new FormData(event.currentTarget),
              );
              run(async () => {
                if (data.password !== data.confirmation)
                  throw new Error("รหัสผ่านทั้งสองช่องไม่ตรงกัน");
                await api(
                  `/admin/users/${resetUser.id}`,
                  { password: data.password },
                  "PATCH",
                );
                setResetUser(null);
                notify("รีเซ็ตรหัสผ่านแล้ว");
              });
            }}
          >
            <Field label="รหัสผ่านใหม่ (10–128 ตัว)">
              <input
                name="password"
                type="password"
                required
                minLength={10}
                maxLength={128}
                autoComplete="new-password"
              />
            </Field>
            <Field label="ยืนยันรหัสผ่านใหม่">
              <input
                name="confirmation"
                type="password"
                required
                minLength={10}
                maxLength={128}
                autoComplete="new-password"
              />
            </Field>
            <p className="text-xs text-slate-500">
              บัญชีนี้จะออกจากระบบทุกอุปกรณ์ และต้องเข้าสู่ระบบด้วยรหัสผ่านใหม่
            </p>
            <Button type="submit" variant="primary" busy={busy}>
              บันทึกรหัสผ่านใหม่
            </Button>
          </form>
        </Modal>
      )}
    </div>
  );
}
function ChangeSummary({ log }: { log: AuditLog }) {
  const before = log.before_data?.zone_data,
    after = log.after_data?.zone_data;
  const changed = [
    ...new Set([...Object.keys(before || {}), ...Object.keys(after || {})]),
  ].filter(
    (key) => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]),
  );
  const old = new Map(
    (before?.items || []).map((item, i) => [String(item.idIndex ?? i), item]),
  );
  const next = new Map(
    (after?.items || []).map((item, i) => [String(item.idIndex ?? i), item]),
  );
  const count = [...new Set([...old.keys(), ...next.keys()])].filter(
    (key) => JSON.stringify(old.get(key)) !== JSON.stringify(next.get(key)),
  ).length;
  return (
    <div className="mb-4 rounded-xl border border-slate-700/50 p-4 text-xs text-slate-400">
      <p>ฟิลด์โซนที่เปลี่ยน: {changed.join(", ") || "ไม่มี (อาจเปลี่ยนสถานะ/ลำดับ)"}</p>
      <p className="mt-2">
        ที่นั่งก่อน {old.size.toLocaleString()} · หลัง {next.size.toLocaleString()} ·
        เปลี่ยน {count.toLocaleString()}
      </p>
    </div>
  );
}
