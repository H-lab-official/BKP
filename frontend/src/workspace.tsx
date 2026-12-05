import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  LayoutGrid,
  Plus,
  ChevronRight,
  ChevronLeft,
  ArrowUp,
  ArrowDown,
  Download,
  Upload,
  Copy,
  Send,
  Eye,
  Settings2,
  Users,
  LogOut,
  History,
  Undo2,
  Search,
  Hash,
  MousePointer2,
  Maximize,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type {
  User,
  Zone,
  ZoneData,
  SeatItem,
  Selection,
  Lock,
  Presence,
  Plan,
  ExternalSeat,
  PublishResult,
} from "./types";
import { api, ApiError, downloadJSON } from "./api";
import { Brand, Button, Field, Modal, Empty, useNotice, useTask } from "./ui";
import { SeatGrid, MiniGrid, selectedItems } from "./grid";
import { VenuePlan, defaultVenueCamera, type VenueCamera } from "./venue-plan";
import { UpstreamPreview } from "./upstream-preview";
import { WiringPlanner } from "./wiring-planner";
import {
  defaults,
  channelsOf,
  fetchSeat,
  importZones,
  importPixels,
  type PixelArea,
} from "./imports";

type ModalKind =
  "add" | "import" | "pixel" | "copy" | "publish" | "upstream" | null;
interface Preview extends PublishResult {
  baseVersions: Record<string, number>;
}
export default function Workspace({
  user,
  onLogout,
}: {
  user: User;
  onLogout: () => Promise<void>;
}) {
  const [seatId, setSeatId] = useState(
    new URLSearchParams(location.search).get("seat") ||
      localStorage.getItem("seatcollab.seat") ||
      "6",
  );
  const [draftSeat, setDraftSeat] = useState(seatId);
  const autoSelectSeat = useRef(
    !new URLSearchParams(location.search).has("seat") &&
      !localStorage.getItem("seatcollab.seat"),
  );
  const [seatOptions, setSeatOptions] = useState<
    { seat_id: string; zone_count: number; name?: string | null }[]
  >([]);
  const [seatName, setSeatName] = useState("");
  const [metadata, setMetadata] = useState<ExternalSeat | null>(null);
  const [zones, setZones] = useState<Zone[]>([]),
    [locks, setLocks] = useState<Lock[]>([]),
    [people, setPeople] = useState<Presence[]>([]);
  const [clientId, setClientId] = useState(""),
    [connected, setConnected] = useState(false),
    [loading, setLoading] = useState(true),
    [activeId, setActiveId] = useState<number | null>(null);
  const [view, setView] = useState<"overview" | "zone">("overview"),
    [selection, setSelection] = useState<Selection | null>(null),
    [zoom, setZoom] = useState(34),
    [search, setSearch] = useState("");
  const [modal, setModal] = useState<ModalKind>(null),
    [preview, setPreview] = useState<Preview | null>(null),
    [externalSeats, setExternalSeats] = useState<ExternalSeat[]>([]),
    [importId, setImportId] = useState(""),
    [progress, setProgress] = useState("");
  const [settings, setSettings] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [zoneListOpen, setZoneListOpen] = useState(false);
  const [overviewMode, setOverviewMode] = useState<"map" | "cards" | "wiring">(
    "map",
  );
  const [venueCameras, setVenueCameras] = useState<Record<string, VenueCamera>>(
    {},
  );
  const updateVenueCamera = useCallback(
    (next: VenueCamera | ((current: VenueCamera) => VenueCamera)) => {
      setVenueCameras((current) => ({
        ...current,
        [seatId]:
          typeof next === "function"
            ? next(current[seatId] || defaultVenueCamera)
            : next,
      }));
    },
    [seatId],
  );
  const notify = useNotice(),
    { busy, run } = useTask();
  const requestVersion = useRef(0),
    selectedLock = useRef<{ area: string; itemKey: string } | null>(null),
    clientRef = useRef(""),
    reloadRef = useRef<() => Promise<void>>(async () => {});
  const active = zones.find((z) => z.id === activeId) || null;
  const project = zones[0]?.zone_data.project;
  const localOnly = !/^\d+$/.test(seatId) || project?.localOnly === true;
  const chosen = useMemo(
    () => (active ? selectedItems(active, selection) : []),
    [active, selection],
  );
  const sorted = useMemo(
    () =>
      [...zones].sort(
        (a, b) =>
          (Number(a.zone_data.tabOrder) ?? 999) -
            (Number(b.zone_data.tabOrder) ?? 999) ||
          a.area.localeCompare(b.area),
      ),
    [zones],
  );
  const reload = useCallback(async () => {
    const seq = ++requestVersion.current;
    try {
      const plan = await api<Plan>(
        `/plan?seat_id=${encodeURIComponent(seatId)}`,
      );
      if (seq !== requestVersion.current) return;
      setZones(plan.zones);
      if (plan.zones[0]?.zone_data.project)
        setSeatName(plan.zones[0].zone_data.project.name);
      setLocks(plan.locks);
      setActiveId((old) => (plan.zones.some((z) => z.id === old) ? old : null));
    } catch (error) {
      notify(error instanceof Error ? error.message : "โหลดข้อมูลไม่สำเร็จ", true);
    } finally {
      if (seq === requestVersion.current) setLoading(false);
    }
  }, [seatId, notify]);
  reloadRef.current = reload;
  useEffect(() => {
    setLoading(true);
    setZones([]);
    setMetadata(null);
    setSeatName("");
    setPreview(null);
    setActiveId(null);
    setSelection(null);
    setView("overview");
    reloadRef.current();
    api<{
      seats: { seat_id: string; zone_count: number; name?: string | null }[];
    }>("/seats")
      .then((data) => {
        setSeatOptions(data.seats);
        if (autoSelectSeat.current) {
          autoSelectSeat.current = false;
          if (
            data.seats.length &&
            !data.seats.some((s) => s.seat_id === seatId)
          ) {
            setSeatId(data.seats[0].seat_id);
            setDraftSeat(data.seats[0].seat_id);
          }
        }
      })
      .catch(() => {});
    return () => {
      requestVersion.current++;
    };
  }, [seatId]);
  useEffect(() => {
    localStorage.setItem("seatcollab.seat", seatId);
  }, [seatId]);
  useEffect(() => {
    const source = new EventSource(
      `/api/events?seat_id=${encodeURIComponent(seatId)}`,
    );
    let mounted = true;
    source.onopen = () => setConnected(true);
    source.onerror = () => {
      setConnected(false);
      api<{ user: User }>("/auth/me").catch((error) => {
        if (error instanceof ApiError && error.status === 401)
          location.assign("/login");
      });
    };
    source.addEventListener("hello", (event) => {
      const data = JSON.parse(event.data) as {
        clientId: string;
        users: Presence[];
      };
      clientRef.current = data.clientId;
      setClientId(data.clientId);
      setPeople(data.users);
    });
    source.addEventListener("zone_update", (event) => {
      const { zone } = JSON.parse(event.data) as { zone: Zone };
      if (String(zone.seat_id) === seatId)
        setZones((old) =>
          old.some((z) => z.id === zone.id)
            ? old.map((z) => (z.id === zone.id ? zone : z))
            : [...old, zone],
        );
    });
    source.addEventListener("workspace_reset", () => {
      setSelection(null);
      reloadRef.current();
    });
    source.addEventListener("controller_plan_update", (event) => {
      const data = JSON.parse(event.data) as {
        seatId: string;
        version: number;
      };
      if (data.seatId === seatId)
        window.dispatchEvent(
          new CustomEvent("controller-plan-updated", { detail: data }),
        );
    });
    source.addEventListener("presence", (event) =>
      setPeople((JSON.parse(event.data) as { users: Presence[] }).users),
    );
    source.addEventListener("locks", (event) => {
      const data = JSON.parse(event.data) as { seatId: string; locks: Lock[] };
      if (String(data.seatId) === seatId) setLocks(data.locks);
    });
    const heartbeat = setInterval(() => {
      if (!mounted || !selectedLock.current || !clientRef.current) return;
      api("/locks", {
        seatId,
        ...selectedLock.current,
        clientId: clientRef.current,
      }).catch(() => {
        selectedLock.current = null;
      });
    }, 15000);
    return () => {
      mounted = false;
      source.close();
      clearInterval(heartbeat);
      selectedLock.current = null;
      clientRef.current = "";
    };
  }, [seatId]);
  useEffect(() => {
    if (clientId)
      api("/presence", { clientId, zone: active?.area || "", seatId }).catch(
        () => {},
      );
  }, [clientId, active?.area, seatId]);
  async function release() {
    const held = selectedLock.current;
    selectedLock.current = null;
    if (held && clientRef.current)
      await api(
        "/locks",
        { ...held, seatId, clientId: clientRef.current },
        "DELETE",
      ).catch(() => {});
  }
  async function activate(item: SeatItem) {
    if (!active || !clientRef.current) return;
    const key = { area: active.area, itemKey: String(item.idIndex) };
    if (
      selectedLock.current?.area === key.area &&
      selectedLock.current.itemKey === key.itemKey
    )
      return;
    await release();
    try {
      const result = await api<{ ok: boolean; holder?: Lock }>("/locks", {
        seatId,
        ...key,
        clientId: clientRef.current,
      });
      if (result.ok) selectedLock.current = key;
      else notify(`ที่นั่งกำลังถูก ${result.holder?.user_name || "คนอื่น"} แก้ไข`, true);
    } catch (error) {
      notify((error as Error).message, true);
    }
  }
  function focus(id: number) {
    release();
    setActiveId(id);
    setView("zone");
    setSelection(null);
  }
  async function mutate(fn: () => Promise<unknown>, success = "บันทึกแล้ว") {
    await run(async () => {
      try {
        await fn();
        notify(success);
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          await reloadRef.current();
          setSelection(null);
        }
        throw error;
      }
    });
  }
  const count = zones.reduce(
    (sum, z) =>
      sum +
      (z.zone_data.items || []).filter(
        (it) => !it.ignore && it.status !== "removed",
      ).length,
    0,
  );
  const pending = zones.filter((z) => z.status !== "posted").length;
  const visible = sorted.filter((z) =>
    z.area.toLowerCase().includes(search.toLowerCase()),
  );
  async function move(zone: Zone, direction: number) {
    const order = [...sorted];
    const index = order.findIndex((z) => z.id === zone.id);
    const next = index + direction;
    if (next < 0 || next >= order.length) return;
    [order[index], order[next]] = [order[next], order[index]];
    await mutate(
      () =>
        api("/zones/reorder", {
          seat_id: seatId,
          orders: order.map((z, i) => ({ area: z.area, tabOrder: i })),
        }),
      "เปลี่ยนลำดับโซนแล้ว",
    );
  }
  async function openImport() {
    setModal("import");
    setImportId(seatId);
    setProgress("กำลังโหลดรายชื่อ Seat…");
    try {
      const data = await api<ExternalSeat[] | { result: ExternalSeat[] }>(
        "/proxy/seats",
      );
      setExternalSeats(Array.isArray(data) ? data : data.result || []);
      setProgress("");
    } catch (error) {
      setProgress((error as Error).message);
    }
  }
  async function preparePublish() {
    if (localOnly) return;
    setPreview(null);
    setModal("publish");
    await run(async () => {
      const data = await api<Preview>("/publish", {
        seat_id: seatId,
        name: seatName,
        model: metadata?.model,
        maxChannel: metadata?.maxChannel,
        dry_run: true,
      });
      setPreview(data);
    });
  }
  return (
    <div className="relative flex h-dvh min-h-[420px] flex-col overflow-hidden">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-700/50 bg-[#151c29] px-3">
        <Brand />
        <select
          aria-label="เลือกงาน"
          className="!w-auto max-w-[min(32vw,350px)] !py-1.5 !text-xs"
          value={seatOptions.some((s) => s.seat_id === seatId) ? seatId : ""}
          onChange={(event) => {
            const id = event.target.value;
            if (!id) return;
            setDraftSeat(id);
            setSeatId(id);
            history.replaceState({}, "", `/?seat=${encodeURIComponent(id)}`);
          }}
        >
          <option value="" disabled>
            เลือกงาน / Seat
          </option>
          {seatOptions.map((s) => (
            <option key={s.seat_id} value={s.seat_id}>
              {s.name || `Seat ${s.seat_id}`} · {s.zone_count} โซน
            </option>
          ))}
        </select>
        <Button
          aria-expanded={manageOpen}
          onClick={() => setManageOpen((v) => !v)}
        >
          <Settings2 size={14} />
          จัดการงาน
        </Button>
        <div className="ml-auto flex items-center gap-3">
          <span
            className={`hidden items-center gap-1.5 text-[11px] sm:flex ${connected ? "text-emerald-400" : "text-slate-500"}`}
          >
            <i
              className={`size-1.5 rounded-full ${connected ? "bg-emerald-400" : "bg-slate-500"}`}
            />
            {connected ? "เชื่อมต่อสด" : "กำลังเชื่อมต่อ"}
          </span>
          <a
            href="/account"
            className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-slate-800"
          >
            <span className="grid size-8 place-items-center rounded-full border border-amber-200/20 bg-amber-200/10 text-xs font-semibold text-amber-200">
              {user.display_name.slice(0, 2)}
            </span>
            <span className="hidden text-xs sm:block">
              {user.display_name}
              <small className="block text-[10px] text-slate-500">
                {user.role === "admin" ? "ผู้ดูแล" : "ผู้แก้ไข"}
              </small>
            </span>
          </a>
          <Button
            variant="ghost"
            aria-label="ออกจากระบบ"
            onClick={() => run(onLogout)}
          >
            <LogOut size={16} />
          </Button>
        </div>
      </header>
      {manageOpen && (
        <div
          aria-label="จัดการงานและเชื่อมต่อ"
          className="absolute inset-x-2 top-14 z-40 flex max-h-[70dvh] flex-wrap items-center gap-2 overflow-y-auto rounded-xl border border-slate-600 bg-[#131a26] p-4 shadow-xl"
        >
          <div className="flex w-full items-center gap-3 text-xs text-slate-300">
            <strong>{project?.name || seatName || "จัดการงาน"}</strong>
            {project && (
              <span>
                {project.venue} · {project.dates.join(" / ")}
              </span>
            )}
            <Button className="ml-auto" onClick={() => setManageOpen(false)}>
              ปิดจัดการงาน
            </Button>
          </div>
          {user.role === "admin" && (
            <div className="flex w-full gap-4 py-1 text-xs">
              <a className="text-sky-200 underline" href="/account#history">
                ประวัติการทำงาน
              </a>
              <a className="text-sky-200 underline" href="/account#backups">
                สำรอง / Restore
              </a>
            </div>
          )}

          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (draftSeat.trim()) {
                setSeatId(draftSeat.trim());
                history.replaceState(
                  {},
                  "",
                  `/?seat=${encodeURIComponent(draftSeat.trim())}`,
                );
              }
            }}
          >
            <label htmlFor="seatId" className="text-[11px] text-slate-500">
              Seat ID
            </label>
            <input
              id="seatId"
              list="seatOptions"
              className={`${localOnly ? "w-44" : "w-20"} !py-1.5`}
              value={draftSeat}
              onChange={(e) => setDraftSeat(e.target.value)}
            />
            <datalist id="seatOptions">
              {seatOptions.map((s) => (
                <option key={s.seat_id} value={s.seat_id}>
                  {s.name || ""} · {s.zone_count} zones
                </option>
              ))}
            </datalist>
            <Button type="submit">เปิด</Button>
          </form>
          <input
            aria-label="ชื่อ Seat"
            className="w-40 !py-1.5"
            placeholder="ชื่อ Seat"
            value={seatName}
            readOnly={!!project}
            onChange={(e) => setSeatName(e.target.value)}
          />
          <div className="mx-1 hidden h-5 w-px bg-slate-700 md:block" />
          <Button disabled={busy} onClick={openImport}>
            <Download size={14} />
            โหลด API
          </Button>
          <Button disabled={busy} onClick={() => setModal("pixel")}>
            <Upload size={14} />
            Import Pixel
          </Button>
          <a
            className="btn btn-default"
            href={
              project?.id === "between-my-lips-2026"
                ? "/registration?tag=PP%20KRIT%20BETWEEN"
                : "/registration"
            }
            target="_blank"
            rel="noopener"
          >
            ตรวจการลงทะเบียน Pixel
          </a>
          <Button onClick={() => setModal("copy")}>
            <Copy size={14} />
            Push A→B
          </Button>
          <div className="ml-auto flex items-center gap-2">
            {project?.id === "between-my-lips-2026" && (
              <Button disabled={busy} onClick={() => setModal("upstream")}>
                เชื่อมเว็บเดิม / จัด Pixel
              </Button>
            )}
            <span className="mr-2 hidden text-[11px] text-slate-500 md:inline">
              {localOnly
                ? zones.length &&
                  zones.every((z) =>
                    z.zone_data.items.every(
                      (i) =>
                        i.ignore ||
                        i.status === "removed" ||
                        (Number(i.channel) > 0 && Number(i.pixelId) > 0),
                    ),
                  )
                  ? pending === 0 && project?.upstreamTargetSeatId
                    ? `ส่งผังครบไป Seat ${project.upstreamTargetSeatId} แล้ว`
                    : "Pixel จัดแล้ว · มีโซนรอ Publish"
                  : "งานใหม่ · Channel/Pixel รอจัด"
                : `${pending} โซนรอส่ง`}
            </span>
            <Button
              disabled={busy || !zones.length || localOnly}
              onClick={preparePublish}
            >
              <Eye size={14} />
              Preview
            </Button>
            <Button
              variant="primary"
              disabled={busy || !zones.length || localOnly}
              onClick={preparePublish}
            >
              <Send size={14} />
              Publish
            </Button>
          </div>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <aside
          className={`${zoneListOpen ? "flex" : "hidden"} w-56 shrink-0 flex-col border-r border-slate-700/40 bg-[#141b28] max-md:w-40`}
        >
          <div className="flex items-center gap-2 px-4 pt-5">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-slate-400">
              Zones
            </h2>
            <span className="pill !py-0">{zones.length}</span>
            <Button
              variant="ghost"
              className="ml-auto !p-1"
              aria-label="เพิ่มโซน"
              onClick={() => setModal("add")}
            >
              <Plus size={17} />
            </Button>
          </div>
          <div className="relative mx-3 my-3">
            <Search
              className="absolute left-2.5 top-2.5 text-slate-500"
              size={13}
            />
            <input
              aria-label="ค้นหาโซน"
              className="w-full !py-2 !pl-8 !text-xs"
              placeholder="ค้นหาโซน…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            className={`mx-2 mb-2 flex items-center gap-2 rounded-lg p-3 text-xs ${view === "overview" ? "bg-amber-300/10 text-amber-200" : "text-slate-400 hover:bg-slate-800"}`}
            onClick={() => {
              setView("overview");
              setSelection(null);
              release();
            }}
          >
            <LayoutGrid size={15} />
            ภาพรวมทุกโซน
          </button>
          <div className="min-h-0 flex-1 overflow-y-auto px-2">
            {visible.map((zone) => (
              <div
                key={zone.id}
                className={`group mb-1 flex items-center rounded-lg ${view === "zone" && activeId === zone.id ? "border border-amber-300/20 bg-amber-300/8" : "border border-transparent hover:bg-slate-800/60"}`}
              >
                <button
                  className="min-w-0 flex-1 p-3 text-left"
                  onClick={() => focus(zone.id)}
                >
                  <div className="flex items-center gap-2">
                    <i
                      className={`size-1.5 rounded-full ${zone.status === "posted" ? "bg-emerald-400" : zone.status === "ready" ? "bg-sky-400" : "bg-amber-300"}`}
                    />
                    <span className="truncate text-xs font-semibold">
                      {zone.area}
                    </span>
                  </div>
                  <p className="mt-1.5 pl-3.5 text-[10px] text-slate-500">
                    {zone.zone_data.row} × {zone.zone_data.column} ·{" "}
                    {(zone.zone_data.items || [])
                      .filter((it) => !it.ignore)
                      .length.toLocaleString()}{" "}
                    seats
                  </p>
                </button>
                <div className="hidden flex-col pr-1 group-hover:flex">
                  <button
                    disabled={busy}
                    aria-label={`เลื่อน ${zone.area} ขึ้น`}
                    onClick={() => move(zone, -1)}
                  >
                    <ArrowUp size={12} />
                  </button>
                  <button
                    disabled={busy}
                    aria-label={`เลื่อน ${zone.area} ลง`}
                    onClick={() => move(zone, 1)}
                  >
                    <ArrowDown size={12} />
                  </button>
                </div>
              </div>
            ))}
            {!visible.length && !loading && <Empty>ยังไม่มีโซน</Empty>}
          </div>
          <div className="m-3 rounded-xl border border-slate-700/40 bg-slate-800/30 p-3">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Users size={14} />
              {people.filter((p) => p.seatId === seatId).length} คนใน Seat นี้
            </div>
            <div className="mt-3 flex -space-x-1">
              {people
                .filter((p) => p.seatId === seatId)
                .slice(0, 8)
                .map((p) => (
                  <span
                    title={`${p.user} ${p.zone ? "· " + p.zone : ""}`}
                    key={p.clientId}
                    className="grid size-7 place-items-center rounded-full border-2 border-[#1a2332] bg-violet-300/20 text-[9px] text-violet-200"
                  >
                    {p.user.slice(0, 2)}
                  </span>
                ))}
            </div>
          </div>
        </aside>
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden p-2">
          <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
            <Button
              aria-pressed={zoneListOpen}
              aria-label="แสดงหรือซ่อนรายการโซน"
              onClick={() => setZoneListOpen((v) => !v)}
            >
              <LayoutGrid size={14} />
              <span className="hidden sm:inline">โซน</span>
            </Button>
            <div>
              <h1 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
                {view === "overview"
                  ? "ภาพรวมทุกโซน"
                  : active?.area || "เลือกโซน"}
                <span className="text-xs font-normal text-slate-500">
                  {view === "overview"
                    ? `${zones.length} โซน · ${count.toLocaleString()} ที่นั่ง`
                    : active
                      ? `${active.zone_data.row} แถว × ${active.zone_data.column} คอลัมน์`
                      : ""}
                </span>
              </h1>
            </div>
            <div className="ml-auto flex flex-wrap gap-1">
              {project?.id === "between-my-lips-2026" &&
                (view === "overview" ? (
                  <div className="flex gap-1" aria-label="รูปแบบผังรวม">
                    <Button
                      aria-pressed={overviewMode === "map"}
                      variant={overviewMode === "map" ? "primary" : "default"}
                      onClick={() => setOverviewMode("map")}
                    >
                      ผังเวที
                    </Button>
                    <Button
                      aria-pressed={overviewMode === "cards"}
                      variant={overviewMode === "cards" ? "primary" : "default"}
                      onClick={() => setOverviewMode("cards")}
                    >
                      รายการโซน
                    </Button>
                    <Button
                      aria-pressed={overviewMode === "wiring"}
                      variant={
                        overviewMode === "wiring" ? "primary" : "default"
                      }
                      onClick={() => setOverviewMode("wiring")}
                    >
                      Wiring / 3D
                    </Button>
                  </div>
                ) : (
                  <Button
                    onClick={() => {
                      setView("overview");
                      setOverviewMode("map");
                      setSelection(null);
                    }}
                  >
                    กลับผังรวม
                  </Button>
                ))}
              {view === "zone" && (
                <>
                  <Button
                    onClick={() => setZoom((old) => Math.max(12, old - 6))}
                    aria-label="ย่อ"
                  >
                    <ChevronLeft size={15} />
                  </Button>
                  <span className="self-center text-xs text-slate-400">
                    {zoom}px
                  </span>
                  <Button
                    onClick={() => setZoom((old) => Math.min(70, old + 6))}
                    aria-label="ขยาย"
                  >
                    <ChevronRight size={15} />
                  </Button>
                  <Button
                    onClick={() =>
                      setZoom(
                        active
                          ? Math.max(
                              12,
                              Math.min(
                                40,
                                Math.floor(
                                  (window.innerWidth - 760) /
                                    Number(active.zone_data.column),
                                ),
                              ),
                            )
                          : 34,
                      )
                    }
                  >
                    <Maximize size={14} />
                  </Button>
                  <Button onClick={() => setSettings(true)}>
                    <Settings2 size={14} />
                    ตั้งค่าโซน
                  </Button>
                </>
              )}
              <Button
                aria-label="รีเฟรชข้อมูล"
                disabled={busy}
                onClick={() => reloadRef.current()}
              >
                <RefreshCw size={14} />
              </Button>
            </div>
          </div>
          <div
            className={`${view === "overview" ? "hidden" : "flex"} mb-2 flex-wrap items-center gap-4 text-[10px] text-slate-400`}
          >
            {[
              ["#243e4b", "ว่าง"],
              ["#806321", "ถูกจอง"],
              ["#432334", "ตัดออก"],
              ["#5d427c", "คนอื่นกำลังแก้"],
              ["#a17b28", "ที่เลือก"],
            ].map(([color, label]) => (
              <span key={label} className="flex items-center gap-1.5">
                <i
                  className="size-2 rounded-sm"
                  style={{ background: color }}
                />
                {label}
              </span>
            ))}
            <span className="ml-auto">
              {overviewMode === "wiring" && view === "overview"
                ? "Wiring เป็นร่างบนเครื่องนี้ กดบันทึกร่างเพื่อเก็บ"
                : "บันทึกอัตโนมัติในพื้นที่ทีม"}
            </span>
          </div>
          {loading ? (
            <Empty>กำลังโหลดแผนที่นั่ง…</Empty>
          ) : view === "overview" &&
            project?.id === "between-my-lips-2026" &&
            overviewMode === "wiring" ? (
            <WiringPlanner zones={sorted} />
          ) : view === "overview" &&
            project?.id === "between-my-lips-2026" &&
            overviewMode === "map" ? (
            <VenuePlan
              canRestore={user.role === "admin"}
              zones={sorted}
              search={search}
              onOpen={focus}
              camera={venueCameras[seatId] || defaultVenueCamera}
              onCameraChange={updateVenueCamera}
            />
          ) : view === "overview" ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4">
                {visible.map((zone) => (
                  <button
                    key={zone.id}
                    onClick={() => focus(zone.id)}
                    className="rounded-xl border border-slate-700/40 bg-[#171f2e] p-4 text-left transition hover:border-amber-300/50 hover:bg-[#1c2738]"
                  >
                    <div className="flex items-center justify-between">
                      <strong className="text-sm">{zone.area}</strong>
                      <span
                        className={`pill ${zone.status === "posted" ? "!text-emerald-400" : "!text-amber-300/80"}`}
                      >
                        {zone.status === "posted"
                          ? "ส่งแล้ว"
                          : zone.status === "ready"
                            ? "พร้อมส่ง"
                            : "กำลังจัด"}
                      </span>
                    </div>
                    <MiniGrid zone={zone} />
                    <div className="flex justify-between text-[10px] text-slate-500">
                      <span>
                        {(zone.zone_data.items || [])
                          .filter((it) => !it.ignore)
                          .length.toLocaleString()}{" "}
                        ที่นั่ง
                      </span>
                      <span>
                        {channelsOf(zone.zone_data).length} channels{" "}
                        <ChevronRight size={10} className="inline" />
                      </span>
                    </div>
                  </button>
                ))}
              </div>
              {!zones.length && (
                <div className="panel mt-6 text-center">
                  <Empty>เริ่มจากโหลดข้อมูล API หรือเพิ่มโซนใหม่</Empty>
                  <Button onClick={openImport}>
                    <Download size={15} />
                    โหลดจากระบบเดิม
                  </Button>
                </div>
              )}
            </div>
          ) : active ? (
            <SeatGrid
              key={active.id}
              zone={active}
              zoom={zoom}
              selection={selection}
              onSelection={setSelection}
              locks={locks}
              clientId={clientId}
              onActivate={activate}
            />
          ) : (
            <Empty>เลือกโซนจากรายการด้านซ้าย</Empty>
          )}
          <div className="mt-3 flex justify-between text-[10px] text-slate-600">
            <span>
              <ShieldCheck size={11} className="mr-1 inline" />
              การแก้ไขผูกกับบัญชี {user.username}
            </span>
            <span>
              {active && view === "zone"
                ? `Version ${active.version} · ลากเพื่อเลือกหลายที่นั่ง`
                : "ข้อมูลในพื้นที่ทีมจะส่งขึ้นระบบเดิมเมื่อกด Publish เท่านั้น"}
            </span>
          </div>
        </main>
        {view === "zone" && active && (
          <Inspector
            zone={active}
            selection={selection}
            selected={chosen}
            onSelect={setSelection}
            busy={busy}
            mutate={mutate}
            onSettings={() => setSettings(true)}
          />
        )}
      </div>
      {settings && active && (
        <ZoneSettings
          key={active.id}
          zone={active}
          onClose={() => setSettings(false)}
          mutate={mutate}
          busy={busy}
        />
      )}
      {modal === "add" && (
        <Modal title="เพิ่มโซนใหม่" onClose={() => setModal(null)}>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const data = Object.fromEntries(
                new FormData(event.currentTarget),
              );
              mutate(async () => {
                const zone = await api<Zone>("/zones", {
                  seat_id: seatId,
                  area: String(data.area).toUpperCase(),
                  zone_data: {
                    ...defaults,
                    row: Number(data.row),
                    column: Number(data.column),
                    items: [],
                    tabOrder: zones.length,
                  },
                });
                await api(`/zones/${zone.id}/regenerate`, {
                  baseVersion: zone.version,
                  row: Number(data.row),
                  column: Number(data.column),
                  config: defaults,
                });
                setModal(null);
                setActiveId(zone.id);
                setView("zone");
              }, "เพิ่มโซนแล้ว");
            }}
          >
            <Field label="ชื่อโซน">
              <input
                name="area"
                required
                maxLength={50}
                autoFocus
                placeholder="เช่น VIP A"
              />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="แถว">
                <input
                  name="row"
                  type="number"
                  required
                  min={1}
                  max={5000}
                  defaultValue={10}
                />
              </Field>
              <Field label="คอลัมน์">
                <input
                  name="column"
                  type="number"
                  required
                  min={1}
                  max={5000}
                  defaultValue={10}
                />
              </Field>
            </div>
            <Button type="submit" variant="primary" busy={busy}>
              <Plus size={15} />
              สร้างโซน
            </Button>
          </form>
        </Modal>
      )}
      {modal === "import" && (
        <Modal
          title="โหลดข้อมูลจากระบบเดิม"
          onClose={() => !busy && setModal(null)}
          wide
        >
          <p className="mb-4 text-sm text-slate-400">
            เลือก Seat เพื่อโหลดโซนเข้าพื้นที่ทีม หากมีข้อมูลเดิมจะคงเลขที่นั่ง สถานะ และช่วง
            Channel ที่ทีมจัดไว้
          </p>
          <form
            className="mb-4 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              run(async () => {
                if (!confirm(`โหลด Seat ${importId} จากระบบเดิมเข้าพื้นที่ทีม?`))
                  return;
                const data = await fetchSeat(importId);
                setProgress("กำลังนำเข้า…");
                const n = await importZones(importId, data.zoning, (count) =>
                  setProgress(`นำเข้าแล้ว ${count} โซน…`),
                );
                setSeatId(importId);
                setDraftSeat(importId);
                setMetadata(data);
                setSeatName(data.name || "");
                setModal(null);
                await reloadRef.current();
                notify(`นำเข้า ${n} โซนแล้ว`);
              });
            }}
          >
            <input
              aria-label="Seat ID ที่จะโหลด"
              value={importId}
              onChange={(e) => setImportId(e.target.value)}
              required
              className="w-28"
            />
            <Button type="submit" variant="primary" busy={busy}>
              นำเข้า Seat
            </Button>
          </form>
          <p className="text-xs text-amber-200" role="status">
            {progress}
          </p>
          <div className="max-h-80 overflow-auto">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>ชื่อ</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {externalSeats.map((seat, i) => {
                  const id = String(seat.model?.ID ?? seat.ID ?? seat.id ?? i);
                  return (
                    <tr key={id}>
                      <td>{id}</td>
                      <td>{seat.name || "ไม่มีชื่อ"}</td>
                      <td>
                        <Button disabled={busy} onClick={() => setImportId(id)}>
                          เลือก
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
      {modal === "pixel" && (
        <Modal
          title="Import Pixel Registration"
          onClose={() => !busy && setModal(null)}
        >
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const tag = String(new FormData(event.currentTarget).get("tag"));
              run(async () => {
                const data = await api<PixelArea[] | { data: PixelArea[] }>(
                  `/proxy/pixel?tag=${encodeURIComponent(tag)}`,
                );
                const areas = Array.isArray(data) ? data : data.data || [];
                if (!areas.length) throw new Error("ไม่พบข้อมูล Pixel");
                if (!confirm(`นำเข้า ${areas.length} โซนเข้า Seat ${seatId}?`))
                  return;
                const n = await importPixels(seatId, areas);
                setModal(null);
                await reloadRef.current();
                notify(`นำเข้า ${n} โซนแล้ว`);
              });
            }}
          >
            <Field label="Pixel Tag">
              <input name="tag" required placeholder="เช่น PP KRIT day1" />
            </Field>
            <p className="text-xs text-slate-500">
              นำเข้าข้อมูลเป็นโซนใน Seat {seatId} เพื่อจัดร่วมกันก่อนส่งกลับระบบเดิม
            </p>
            <Button type="submit" variant="primary" busy={busy}>
              ตรวจสอบและนำเข้า
            </Button>
          </form>
        </Modal>
      )}
      {modal === "copy" && (
        <Modal
          title="คัดลอกโซน Seat A → Seat B"
          onClose={() => !busy && setModal(null)}
        >
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const data = Object.fromEntries(
                new FormData(event.currentTarget),
              );
              mutate(async () => {
                const result = await api<{ message: string }>("/zones/copy", {
                  source_seat_id: data.source,
                  target_seat_id: data.target,
                  overwrite: data.overwrite === "on",
                });
                setModal(null);
                notify(result.message);
              });
            }}
          >
            <div className="grid grid-cols-2 gap-4">
              <Field label="Seat A (ต้นทางในพื้นที่ทีม)">
                <input name="source" required defaultValue={seatId} />
              </Field>
              <Field label="Seat B (ปลายทาง)">
                <input name="target" required />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input name="overwrite" type="checkbox" />
              เขียนทับโซนที่ชื่อซ้ำ
            </label>
            <p className="text-xs text-slate-500">
              คัดลอกเฉพาะในพื้นที่ทีม ยังไม่ส่งข้อมูลขึ้นระบบเดิม
            </p>
            <Button type="submit" variant="primary" busy={busy}>
              คัดลอกโซน
            </Button>
          </form>
        </Modal>
      )}
      {modal === "upstream" && (
        <UpstreamPreview
          sourceSeatId={seatId}
          sourceName={seatName}
          initialTarget={String(project?.upstreamTargetSeatId || "")}
          canCreate={user.role === "admin"}
          onClose={() => setModal(null)}
          onSaved={() => void reloadRef.current()}
        />
      )}
      {modal === "publish" && (
        <Modal
          title={`ตรวจสอบก่อน Publish · Seat ${seatId}`}
          onClose={() => !busy && setModal(null)}
          wide
        >
          {preview ? (
            <>
              <div className="mb-5 flex flex-wrap gap-2">
                <span className="pill !text-emerald-400">PREVIEW · ยังไม่ส่ง</span>
                <span className="pill">
                  {preview.sentBody.zoning.length} โซน
                </span>
                <span className="pill">
                  {preview.sentBody.seatCount.toLocaleString()} ที่นั่ง
                </span>
                <span className="pill">
                  แก้ไข {preview.modifiedAreas.length} โซน
                </span>
              </div>
              <p className="mb-4 text-sm text-amber-200">
                Publish จะส่งข้อมูล Seat ทั้งชุดกลับระบบเดิม ระบบจะสำรองข้อมูลก่อนส่ง
                และตรวจว่าข้อมูลไม่เปลี่ยนหลัง Preview
              </p>
              <pre className="mb-4 max-h-80">
                {JSON.stringify(preview.sentBody, null, 2).slice(0, 30000)}
                {JSON.stringify(preview.sentBody).length > 30000
                  ? "\n… ดาวน์โหลด JSON เพื่อดูทั้งหมด"
                  : ""}
              </pre>
              <div className="flex flex-wrap justify-between gap-3">
                <Button
                  onClick={() =>
                    downloadJSON(
                      preview.sentBody,
                      `seat-${seatId}-publish-preview.json`,
                    )
                  }
                >
                  <Download size={14} />
                  ดาวน์โหลด Payload
                </Button>
                <Button
                  variant="primary"
                  busy={busy}
                  onClick={() =>
                    run(async () => {
                      if (
                        prompt(
                          `ส่งข้อมูล Seat ${seatId} ทั้งชุดขึ้นระบบเดิม?\nพิมพ์ PUBLISH เพื่อยืนยัน`,
                        ) !== "PUBLISH"
                      )
                        return;
                      const result = await api<PublishResult>("/publish", {
                        seat_id: seatId,
                        name: seatName,
                        model: metadata?.model,
                        maxChannel: metadata?.maxChannel,
                        baseVersions: preview.baseVersions,
                        confirm: "PUBLISH",
                      });
                      if (!result.success)
                        throw new Error(
                          `ระบบเดิมตอบ HTTP ${result.apiStatus} กรุณาตรวจสอบก่อนส่งใหม่`,
                        );
                      setModal(null);
                      notify("Publish ขึ้นระบบเดิมสำเร็จ");
                      await reloadRef.current();
                    })
                  }
                >
                  <Send size={14} />
                  ยืนยัน Publish ทั้งชุด
                </Button>
              </div>
            </>
          ) : (
            <Empty>
              {busy
                ? "กำลังเตรียมข้อมูล Preview…"
                : "เตรียม Preview ไม่สำเร็จ กรุณาปิดแล้วลองใหม่"}
            </Empty>
          )}
        </Modal>
      )}
    </div>
  );
}

type Mutate = (fn: () => Promise<unknown>, message?: string) => Promise<void>;
function Inspector({
  zone,
  selection,
  selected,
  onSelect,
  busy,
  mutate,
  onSettings,
}: {
  zone: Zone;
  selection: Selection | null;
  selected: SeatItem[];
  onSelect: (s: Selection | null) => void;
  busy: boolean;
  mutate: Mutate;
  onSettings: () => void;
}) {
  const [pattern, setPattern] = useState(
      zone.zone_data.labelPattern || "{area},{row},{col}",
    ),
    [start, setStart] = useState(1),
    [channel, setChannel] = useState(1),
    [min, setMin] = useState(1),
    [max, setMax] = useState(170),
    [label, setLabel] = useState("");
  useEffect(() => {
    if (selected.length === 1) setLabel(selected[0].name || "");
  }, [selected.length, selected[0]?.idIndex]);
  const keys = selected.map((it) => String(it.idIndex));
  const send = (
    patch: (item: SeatItem, index: number) => Record<string, unknown>,
  ) =>
    mutate(
      () =>
        api(`/zones/${zone.id}/items`, {
          baseVersion: zone.version,
          updates: selected.map((it, i) => ({
            itemKey: String(it.idIndex),
            patch: patch(it, i),
          })),
        }),
      `บันทึก ${selected.length} ที่นั่งแล้ว`,
    );
  return (
    <aside className="w-64 shrink-0 overflow-y-auto border-l border-slate-700/40 bg-[#141b28] max-lg:w-56 max-md:hidden">
      <div className="border-b border-slate-700/40 p-5">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <MousePointer2 size={15} className="text-amber-300" />
          แก้ไขที่นั่ง
        </h2>
        <p className="mt-2 text-xs text-slate-500">
          ลากเลือกเป็นกลุ่ม หรือ Shift + คลิก
        </p>
      </div>
      <div className="space-y-5 p-4">
        <div className="rounded-xl border border-slate-700/60 bg-slate-800/40 p-3">
          <div className="text-2xl font-semibold text-amber-200">
            {selected.length.toLocaleString()}{" "}
            <span className="text-xs font-normal text-slate-500">ที่นั่งที่เลือก</span>
          </div>
          <p className="mt-1 text-[10px] text-slate-500">
            {selection
              ? `แถว ${selection.r1 + 1}–${selection.r2 + 1} · คอลัมน์ ${selection.c1 + 1}–${selection.c2 + 1}`
              : "ยังไม่ได้เลือกที่นั่ง"}
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              variant="ghost"
              className="!p-1 !text-[10px]"
              onClick={() =>
                onSelect({
                  r1: 0,
                  r2: zone.zone_data.row - 1,
                  c1: 0,
                  c2: zone.zone_data.column - 1,
                })
              }
            >
              เลือกทั้งโซน
            </Button>
            <Button
              variant="ghost"
              className="!p-1 !text-[10px]"
              onClick={() => onSelect(null)}
            >
              ล้างการเลือก
            </Button>
          </div>
        </div>
        <details>
          <summary className="cursor-pointer text-xs text-slate-400">
            เลือกด้วยแถว / คอลัมน์
          </summary>
          <form
            className="mt-3 grid grid-cols-2 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const data = Object.fromEntries(
                new FormData(event.currentTarget),
              );
              const r1 = Math.min(Number(data.r1), Number(data.r2)) - 1,
                r2 = Math.max(Number(data.r1), Number(data.r2)) - 1,
                c1 = Math.min(Number(data.c1), Number(data.c2)) - 1,
                c2 = Math.max(Number(data.c1), Number(data.c2)) - 1;
              onSelect({ r1, r2, c1, c2 });
            }}
          >
            {[
              ["r1", "แถวเริ่ม", zone.zone_data.row],
              ["r2", "แถวสิ้นสุด", zone.zone_data.row],
              ["c1", "คอลัมน์เริ่ม", zone.zone_data.column],
              ["c2", "คอลัมน์สิ้นสุด", zone.zone_data.column],
            ].map(([name, title, max]) => (
              <Field key={String(name)} label={String(title)}>
                <input
                  name={String(name)}
                  type="number"
                  min={1}
                  max={Number(max)}
                  defaultValue={1}
                  required
                />
              </Field>
            ))}
            <Button type="submit" className="col-span-2">
              เลือกช่วงนี้
            </Button>
          </form>
        </details>
        <section>
          <h3 className="section-title">สถานะที่นั่ง</h3>
          <div className="flex gap-1">
            {[
              ["free", "ว่าง"],
              ["booked", "จอง"],
              ["removed", "ตัดออก"],
            ].map(([status, label]) => (
              <Button
                key={status}
                disabled={!selected.length || busy}
                className="flex-1 !px-1"
                onClick={() => send(() => ({ status }))}
              >
                {label}
              </Button>
            ))}
          </div>
        </section>
        {selected.length === 1 && (
          <section className="space-y-2">
            <Field label="ชื่อที่นั่ง">
              <input value={label} onChange={(e) => setLabel(e.target.value)} />
            </Field>
            <Button disabled={busy} onClick={() => send(() => ({ label }))}>
              บันทึกชื่อ
            </Button>
            <p className="text-[10px] text-slate-500">
              Channel {selected[0].channel || 0} · Pixel{" "}
              {selected[0].pixelId || 0}
            </p>
          </section>
        )}
        <section className="space-y-2 border-t border-slate-700/40 pt-4">
          <Field label="รูปแบบชื่อที่นั่ง">
            <input
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              className="!text-xs"
            />
          </Field>
          <p className="text-[10px] text-slate-500">
            {"{area} · {row} · {col} · {no}"}
          </p>
          <div className="flex gap-2">
            <Button
              disabled={!selected.length || busy}
              onClick={() =>
                mutate(() =>
                  api("/numbering/labels", {
                    zoneId: zone.id,
                    baseVersion: zone.version,
                    itemKeys: keys,
                    config: { ...zone.zone_data, labelPattern: pattern },
                  }),
                )
              }
            >
              ที่เลือก
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                mutate(() =>
                  api("/numbering/labels", {
                    zoneId: zone.id,
                    baseVersion: zone.version,
                    config: { ...zone.zone_data, labelPattern: pattern },
                  }),
                )
              }
            >
              ทั้งโซน
            </Button>
          </div>
        </section>
        <section className="space-y-2 border-t border-slate-700/40 pt-4">
          <Field label="เริ่มเลขที่นั่งต่อเนื่อง">
            <input
              type="number"
              min={0}
              value={start}
              onChange={(e) => setStart(Number(e.target.value))}
            />
          </Field>
          <Button
            disabled={!selected.length || busy}
            onClick={() => send((_, i) => ({ seatNo: start + i }))}
          >
            <Hash size={12} />
            ใช้กับที่เลือก
          </Button>
          <Button
            disabled={busy}
            className="w-full"
            onClick={() => {
              if (confirm("จัดเลขที่นั่งต่อเนื่องทั้ง Seat?"))
                mutate(() =>
                  api("/numbering/running", {
                    seatId: zone.seat_id,
                    start,
                    scope: "continuous",
                    skipRemoved: true,
                  }),
                );
            }}
          >
            จัดเลขต่อเนื่องทั้ง Seat
          </Button>
        </section>
        <section className="space-y-2 border-t border-slate-700/40 pt-4">
          <h3 className="section-title">Channel / Pixel</h3>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Channel">
              <input
                type="number"
                min={1}
                value={channel}
                onChange={(e) => setChannel(Number(e.target.value))}
              />
            </Field>
            <Field label="Min">
              <input
                type="number"
                min={0}
                value={min}
                onChange={(e) => setMin(Number(e.target.value))}
              />
            </Field>
            <Field label="Max">
              <input
                type="number"
                min={min}
                value={max}
                onChange={(e) => setMax(Number(e.target.value))}
              />
            </Field>
          </div>
          <Button
            disabled={!selected.length || busy}
            onClick={() =>
              mutate(() =>
                api(`/zones/${zone.id}/assign-channels`, {
                  baseVersion: zone.version,
                  itemKeys: keys,
                  channels: [{ name: channel, min, max }],
                  align: zone.zone_data.alignment,
                  ignoreMode: zone.zone_data.ignoreMode,
                }),
              )
            }
          >
            จัดให้ที่เลือก
          </Button>
          <Button
            disabled={busy}
            onClick={() =>
              mutate(() =>
                api(`/zones/${zone.id}/assign-channels`, {
                  baseVersion: zone.version,
                  channels: channelsOf(zone.zone_data),
                  align: zone.zone_data.alignment,
                  ignoreMode: zone.zone_data.ignoreMode,
                }),
              )
            }
          >
            จัดทั้งโซน
          </Button>
        </section>
        <Button className="w-full" onClick={onSettings}>
          <Settings2 size={14} />
          ตั้งค่าโซน / ช่วง Channel
        </Button>
      </div>
    </aside>
  );
}
function ZoneSettings({
  zone,
  onClose,
  mutate,
  busy,
}: {
  zone: Zone;
  onClose: () => void;
  mutate: Mutate;
  busy: boolean;
}) {
  const [data, setData] = useState<ZoneData>(structuredClone(zone.zone_data));
  const [version, setVersion] = useState(zone.version);
  const channels = channelsOf(data);
  const field = (key: string, value: unknown) =>
    setData((old) => ({ ...old, [key]: value }));
  const config = {
    rowFormat: data.rowFormat,
    colFormat: data.colFormat,
    rowStart: data.rowStart,
    colStart: data.colStart,
    rowLetterMode: data.rowLetterMode,
    labelPattern: data.labelPattern,
    alignment: data.alignment,
    assignAlignment: data.alignment,
  };
  const updateChannels = (channels: ReturnType<typeof channelsOf>) =>
    setData((old) => ({
      ...old,
      channels,
      channelsString: JSON.stringify(channels),
      channelCount: channels.length,
    }));
  return (
    <Modal title={`ตั้งค่าโซน ${zone.area}`} onClose={() => !busy && onClose()}>
      <div className="space-y-5">
        {zone.version !== version && (
          <div className="rounded-lg border border-amber-300/30 p-3 text-xs text-amber-200">
            ข้อมูลโซนเปลี่ยนแล้ว{" "}
            <Button
              onClick={() => {
                setData(structuredClone(zone.zone_data));
                setVersion(zone.version);
              }}
            >
              โหลดค่าล่าสุด
            </Button>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {[
            ["row", "จำนวนแถว"],
            ["column", "จำนวนคอลัมน์"],
          ].map(([key, label]) => (
            <Field key={key} label={label}>
              <input
                type="number"
                min={1}
                max={5000}
                value={Number(data[key]) || 1}
                onChange={(e) => field(key, Number(e.target.value))}
              />
            </Field>
          ))}
        </div>
        <Button
          disabled={busy}
          onClick={() => {
            if (
              confirm(
                `สร้างกริดใหม่ ${data.row}×${data.column}? ข้อมูลนอกกริดใหม่จะถูกตัดออก`,
              )
            )
              mutate(async () => {
                await api(`/zones/${zone.id}/regenerate`, {
                  baseVersion: version,
                  row: data.row,
                  column: data.column,
                  config,
                });
                onClose();
              }, "สร้างกริดแล้ว");
          }}
        >
          สร้างกริดใหม่
        </Button>
        <div className="grid grid-cols-2 gap-3">
          {[
            ["rowFormat", "ทิศแถว"],
            ["colFormat", "ทิศคอลัมน์"],
          ].map(([key, title]) => (
            <Field key={key} label={title}>
              <select
                value={String(data[key] || "")}
                onChange={(e) => field(key, e.target.value)}
              >
                {["tb_asc", "tb_desc", "lr_asc", "lr_desc"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </Field>
          ))}
          <Field label="เริ่มแถว">
            <input
              value={data.rowStart || "A"}
              onChange={(e) => field("rowStart", e.target.value)}
            />
          </Field>
          <Field label="เริ่มคอลัมน์">
            <input
              value={data.colStart || "1"}
              onChange={(e) => field("colStart", e.target.value)}
            />
          </Field>
          <Field label="ตัวอักษรแถว">
            <select
              value={data.rowLetterMode || "a"}
              onChange={(e) => field("rowLetterMode", e.target.value)}
            >
              <option value="a">A B C</option>
              <option value="aa">AA AB AC</option>
            </select>
          </Field>
          <Field label="ทิศจัด Channel">
            <select
              value={data.alignment || "ltr"}
              onChange={(e) => field("alignment", e.target.value)}
            >
              {[
                "ltr",
                "rtl",
                "ltr_bt",
                "rtl_bt",
                "ttb",
                "btt",
                "ttb_rl",
                "btt_rl",
              ].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="รูปแบบชื่อที่นั่ง">
          <input
            value={data.labelPattern || "{area},{row},{col}"}
            onChange={(e) => field("labelPattern", e.target.value)}
          />
        </Field>
        <div>
          <h3 className="section-title">ช่วง Channel</h3>
          <div className="mb-2 grid grid-cols-[1fr_1fr_1fr_30px] gap-2 text-[10px] text-slate-500">
            <span>Controller</span>
            <span>Pixel เริ่ม</span>
            <span>Pixel สิ้นสุด</span>
          </div>
          {channels.map((ch, i) => (
            <div
              key={i}
              className="mb-2 grid grid-cols-[1fr_1fr_1fr_30px] gap-2"
            >
              {(["name", "min", "max"] as const).map((key) => (
                <input
                  key={key}
                  type="number"
                  aria-label={`Channel ${i + 1} ${key}`}
                  value={ch[key]}
                  onChange={(e) =>
                    updateChannels(
                      channels.map((v, j) =>
                        j === i ? { ...v, [key]: Number(e.target.value) } : v,
                      ),
                    )
                  }
                />
              ))}
              <Button
                variant="ghost"
                aria-label="ลบช่วง"
                className="!px-1"
                onClick={() =>
                  updateChannels(channels.filter((_, j) => j !== i))
                }
              >
                ×
              </Button>
            </div>
          ))}
          <Button
            onClick={() =>
              updateChannels([
                ...channels,
                { name: (channels.at(-1)?.name || 0) + 1, min: 1, max: 170 },
              ])
            }
          >
            <Plus size={13} />
            เพิ่มช่วง
          </Button>
        </div>
        <div className="flex justify-between border-t border-slate-700/50 pt-4">
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              if (confirm(`ลบโซน ${zone.area}? สามารถ restore จากประวัติได้`))
                mutate(async () => {
                  await api(`/zones/${zone.id}`, {}, "DELETE");
                  onClose();
                }, "ลบโซนแล้ว");
            }}
          >
            ลบโซน
          </Button>
          <Button
            variant="primary"
            busy={busy}
            onClick={() =>
              mutate(async () => {
                await api(
                  `/zones/${zone.id}/meta`,
                  {
                    baseVersion: version,
                    patch: {
                      ...config,
                      channels,
                      channelsString: JSON.stringify(channels),
                      channelCount: channels.length,
                    },
                  },
                  "PUT",
                );
                onClose();
              }, "บันทึกตั้งค่าโซนแล้ว")
            }
          >
            บันทึกตั้งค่า
          </Button>
        </div>
      </div>
    </Modal>
  );
}
