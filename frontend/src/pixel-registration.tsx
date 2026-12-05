import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import madrixLayout from "./data/madrix-registration-layout.json";
import { PixelRegistrationMap } from "./pixel-registration-map";
import {
  parseRegistrationTag,
  registrationCSV,
  registrationSnapshot,
  registrationStatusLabels as statusLabels,
  registrationURL,
} from "./pixel-registration-model";
import {
  registrationMapData,
  registrationPlanTag,
  type RegistrationMapSeat,
  type RegistrationRow,
} from "./registration-map-model";
import { Brand, Button, Field } from "./ui";

const pageSize = 50;
const refreshSeconds = 30;
const selectionKey = `seatcollab.pixel-registration-selection.v1:${registrationPlanTag}`;

type RegistrationSelection = {
  area: string;
  seat: Pick<RegistrationMapSeat, "row" | "number"> | null;
};

const overviewSelection: RegistrationSelection = { area: "", seat: null };

function readSelection(tag: string): RegistrationSelection {
  if (tag.toUpperCase() !== registrationPlanTag) return overviewSelection;
  try {
    const stored = JSON.parse(
      localStorage.getItem(selectionKey) ?? "null",
    ) as Partial<RegistrationSelection> | null;
    if (
      typeof stored?.area !== "string" ||
      !Object.hasOwn(madrixLayout.zones, stored.area)
    ) {
      return overviewSelection;
    }
    const seats =
      madrixLayout.zones[stored.area as keyof typeof madrixLayout.zones];
    const seat = stored.seat;
    const validSeat =
      typeof seat?.row === "string" &&
      typeof seat.number === "string" &&
      seats.some(
        ([row, number]) => row === seat.row && String(number) === seat.number,
      );
    return {
      area: stored.area,
      seat: validSeat ? { row: seat.row, number: seat.number } : null,
    };
  } catch {
    return overviewSelection;
  }
}

export default function PixelRegistration({
  initialTag,
}: {
  initialTag: string;
}) {
  const [input, setInput] = useState(initialTag);
  const [snapshot, setSnapshot] = useState<ReturnType<
    typeof registrationSnapshot
  > | null>(null);
  const [checkedAt, setCheckedAt] = useState("");
  const lastTag = useRef("");
  const activeTag = useRef("");
  const pendingRequest = useRef<AbortController | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("burned");
  const [{ area, seat: selectedSeat }, setSelection] =
    useState(overviewSelection);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const mapSection = useRef<HTMLDivElement>(null);
  const hasVenue = snapshot?.tag.toUpperCase() === registrationPlanTag;
  const map = useMemo(
    () =>
      hasVenue && snapshot
        ? registrationMapData(madrixLayout, snapshot.rows)
        : null,
    [hasVenue, snapshot],
  );
  const zone = map?.zones.get(area);
  const seatPos =
    zone?.seats.find(
      ({ row, number }) =>
        row === selectedSeat?.row && number === selectedSeat.number,
    )?.pos ?? null;

  function updateSelection(zone: string, seat?: RegistrationMapSeat) {
    const selection: RegistrationSelection = {
      area: zone,
      seat: seat ? { row: seat.row, number: seat.number } : null,
    };
    setSelection(selection);
    if (hasVenue) {
      try {
        localStorage.setItem(selectionKey, JSON.stringify(selection));
      } catch {
        // The current selection still works when browser storage is unavailable.
      }
    }
  }

  function selectArea(zone: string) {
    updateSelection(zone);
    setPage(0);
  }

  function locate(row: RegistrationRow) {
    const seat = map?.seatsByRow.get(row);
    if (!seat) return;
    updateSelection(row.area.trim().toUpperCase(), seat);
    setPage(0);
    mapSection.current?.scrollIntoView({ block: "start" });
  }
  const filtered = useMemo(() => {
    const pixelPair = search.trim().match(/^(\d+)\s*\/\s*(\d+)$/);
    const terms = search
      .toLowerCase()
      .trim()
      .split(/[\s,/-]+/)
      .filter(Boolean);
    return (snapshot?.rows ?? []).filter((row) => {
      if ((area && row.area !== area) || (status && row.status !== status))
        return false;
      if (pixelPair) {
        return (
          Number(row.channel) === Number(pixelPair[1]) &&
          Number(row.pixel) === Number(pixelPair[2])
        );
      }
      const searchText =
        `${row.area} ${row.row} ${row.column} ${row.channel} ${row.pixel} ${row.area}${row.row}${row.column}`.toLowerCase();
      return terms.every((term) => searchText.includes(term));
    });
  }, [snapshot, area, status, search]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));

  const currentPage = Math.min(page, totalPages - 1);

  const load = useCallback(async (tag: string) => {
    if (!tag || pendingRequest.current) return;
    const request = new AbortController();
    pendingRequest.current = request;
    setBusy(true);
    try {
      const data = await api<unknown>(
        `/proxy/pixel?tag=${encodeURIComponent(tag)}`,
        undefined,
        "GET",
        request.signal,
        "no-store",
      );
      if (request.signal.aborted) return;
      const next = registrationSnapshot(data, tag);
      if (lastTag.current !== tag) {
        setStatus("burned");
        setSelection(readSelection(tag));
        setSearch("");
        setPage(0);
        const url = new URL(location.href);
        url.searchParams.set("tag", tag);
        history.replaceState(history.state, "", url);
      }
      lastTag.current = tag;
      setSnapshot(next);
      setCheckedAt(new Date().toISOString());
      setError("");
    } catch (e) {
      if (!request.signal.aborted) {
        setError(
          `${tag} · ${e instanceof Error ? e.message : "โหลดข้อมูลลงทะเบียนไม่สำเร็จ"}`,
        );
      }
    } finally {
      if (pendingRequest.current === request) {
        pendingRequest.current = null;
        setBusy(false);
      }
    }
  }, []);

  const submitTag = useCallback(
    (value: string) => {
      try {
        activeTag.current = parseRegistrationTag(value);
        void load(activeTag.current);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [load],
  );

  useEffect(() => {
    if (initialTag) submitTag(initialTag);
    return () => {
      pendingRequest.current?.abort();
      pendingRequest.current = null;
    };
  }, [initialTag, submitTag]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(
      () => void load(activeTag.current),
      refreshSeconds * 1000,
    );
    return () => window.clearInterval(timer);
  }, [autoRefresh, load]);

  function download(kind: "zones" | "seats") {
    if (!snapshot) return;
    const rows =
      kind === "zones"
        ? [
            [
              "Tag",
              "ตรวจเมื่อ (ISO UTC)",
              "โซน",
              "ที่นั่งทั้งหมด",
              "ลงทะเบียนแล้ว",
              "ยังไม่ลงทะเบียน",
              "ไม่มีสถานะ",
            ],
            ...snapshot.zones.map(([zone, count]) => [
              snapshot.tag,
              checkedAt,
              zone,
              count.total,
              count.burned,
              count.pending,
              count.unknown,
            ]),
            [
              snapshot.tag,
              checkedAt,
              "รวม",
              snapshot.rows.length,
              snapshot.counts.burned,
              snapshot.counts.pending,
              snapshot.counts.unknown,
            ],
          ]
        : [
            [
              "Tag",
              "ตรวจเมื่อ (ISO UTC)",
              "โซน",
              "แถว",
              "ที่นั่ง",
              "Channel",
              "Pixel",
              "สถานะ",
            ],
            ...filtered.map((row) => [
              snapshot.tag,
              checkedAt,
              row.area,
              row.row,
              row.column,
              row.channel,
              row.pixel,
              statusLabels[row.status],
            ]),
          ];
    const url = URL.createObjectURL(
      new Blob([registrationCSV(rows)], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `pixel-registration-${kind}-${checkedAt.slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="min-h-dvh">
      <header className="flex items-center justify-between gap-3 border-b border-slate-700/50 bg-[#151c29] px-4 py-3">
        <Brand />
        <a href="/" className="btn btn-default">
          พื้นที่จัดที่นั่ง
        </a>
      </header>
      <main className="mx-auto max-w-[96rem] space-y-4 p-3 md:p-6">
        <div>
          <h1 className="text-xl font-semibold">ติดตามการลงทะเบียน Pixel</h1>
          <p className="mt-1 text-sm text-slate-300">
            ยอดอ้างอิงสถานะลงทะเบียนรายที่นั่งของเว็บเดิม
          </p>
        </div>
        <section className="panel space-y-4 max-sm:p-3">
          <form
            className="mb-4 flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!pendingRequest.current) submitTag(input);
            }}
          >
            <div className="min-w-56 flex-1">
              <Field label="Tag งาน หรือลิงก์หน้า Pixel">
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="PP KRIT BETWEEN"
                  required
                />
              </Field>
            </div>
            <Button type="submit" variant="primary" busy={busy}>
              ตรวจ / รีเฟรช
            </Button>
          </form>
          <label className="flex w-fit items-center gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(event) => setAutoRefresh(event.target.checked)}
            />
            รีเฟรชอัตโนมัติทุก {refreshSeconds} วินาที
          </label>
          {error && (
            <p role="alert" className="mb-3 text-sm text-rose-300">
              {error}
              {snapshot && " · กำลังแสดงข้อมูลจากรอบที่ดึงสำเร็จล่าสุด"}
            </p>
          )}
          {snapshot && (
            <div className="space-y-3">
              <div
                className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
                role="status"
              >
                <strong>{snapshot.tag}</strong>
                <span>
                  {snapshot.zones.length.toLocaleString()} โซน ·{" "}
                  {snapshot.rows.length.toLocaleString()} ที่นั่ง
                </span>
                <span className="text-emerald-300">
                  ลงทะเบียนแล้ว {snapshot.counts.burned.toLocaleString()}
                </span>
                <span className="text-slate-300">
                  ยังไม่ลงทะเบียน {snapshot.counts.pending.toLocaleString()}
                </span>
                {!!snapshot.counts.unknown && (
                  <span>
                    ไม่มีสถานะ {snapshot.counts.unknown.toLocaleString()}
                  </span>
                )}
                <span className="text-xs text-slate-400">
                  ตรวจเมื่อ{" "}
                  {new Date(checkedAt).toLocaleString("th-TH", {
                    timeZone: "Asia/Bangkok",
                    dateStyle: "short",
                    timeStyle: "medium",
                  })}
                </span>
                <a
                  href={registrationURL(snapshot.tag)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-sky-200 underline"
                >
                  เปิดหน้า Pixel เว็บเดิม
                </a>
              </div>
              <p className="text-xs text-slate-400">
                ใช้ดูยอดลงทะเบียนตามที่นั่ง การเช็กจำนวนคนผ่านประตูต้องอ้างอิงข้อมูลเช็กอิน
              </p>
              {map && (
                <div
                  ref={mapSection}
                  className="scroll-mt-3 border-t border-slate-700/70 pt-3"
                >
                  <PixelRegistrationMap
                    data={map}
                    area={area}
                    seatPos={seatPos}
                    checkedAt={checkedAt}
                    eventCount={{
                      burned: snapshot.counts.burned,
                      total: snapshot.rows.length,
                    }}
                    zoneCount={
                      snapshot.zones.find(
                        ([name]) => name.trim().toUpperCase() === area,
                      )?.[1]
                    }
                    stale={Boolean(error)}
                    onArea={selectArea}
                    onSeat={(pos) => {
                      const seat = zone?.seats.find((item) => item.pos === pos);
                      if (seat) updateSelection(area, seat);
                    }}
                  />
                </div>
              )}
              {!snapshot.rows.length ? (
                <p className="rounded-lg border border-slate-700 p-4 text-sm">
                  ยังไม่มีข้อมูลที่นั่งสำหรับ Tag นี้
                </p>
              ) : (
                <>
                  {!hasVenue && (
                    <p className="text-xs text-slate-300">
                      Tag นี้ยังไม่ได้ผูกกับผังที่นั่งในแอป
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => download("zones")}>
                      ดาวน์โหลด CSV สรุปรายโซน
                    </Button>
                    <Button
                      disabled={!filtered.length}
                      onClick={() => download("seats")}
                    >
                      ดาวน์โหลด CSV ที่นั่งตามตัวกรอง
                    </Button>
                  </div>
                  <details className="rounded-lg border border-slate-700 p-3">
                    <summary className="cursor-pointer font-medium">
                      สรุปยอดรายโซน · {snapshot.zones.length} โซน
                    </summary>
                    <div className="mt-2 max-h-64 overflow-auto">
                      <table aria-label="สรุปการลงทะเบียนรายโซน">
                        <thead>
                          <tr>
                            <th scope="col">โซน</th>
                            <th scope="col">ทั้งหมด</th>
                            <th scope="col">ลงทะเบียนแล้ว</th>
                            <th scope="col">ยังไม่ลงทะเบียน</th>
                            <th scope="col">ไม่มีสถานะ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {snapshot.zones.map(([zone, count]) => (
                            <tr key={zone}>
                              <td>
                                <button
                                  className="text-sky-200 underline"
                                  onClick={() => selectArea(zone)}
                                >
                                  {zone}
                                </button>
                              </td>
                              <td>{count.total}</td>
                              <td>{count.burned}</td>
                              <td>{count.pending}</td>
                              <td>{count.unknown}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Field label="สถานะ">
                      <select
                        value={status}
                        onChange={(e) => {
                          setStatus(e.target.value);
                          setPage(0);
                        }}
                      >
                        <option value="">ทุกสถานะ</option>
                        {Object.entries(statusLabels).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="โซน">
                      <select
                        value={area}
                        onChange={(e) => selectArea(e.target.value)}
                      >
                        <option value="">ทุกโซน</option>
                        {snapshot.zones.map(([zone, count]) => (
                          <option key={zone} value={zone}>
                            {zone} · {count.burned}/{count.total}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="ค้นหาที่นั่ง / Channel / Pixel">
                      <input
                        value={search}
                        onChange={(e) => {
                          setSearch(e.target.value);
                          setPage(0);
                        }}
                        placeholder="เช่น A1 A 1 หรือ 27/1"
                      />
                    </Field>
                  </div>
                  <div className="max-h-[48dvh] overflow-auto rounded-lg border border-slate-700">
                    <table aria-label="สถานะลงทะเบียนรายที่นั่ง">
                      <thead>
                        <tr>
                          <th scope="col">โซน</th>
                          <th scope="col">แถว</th>
                          <th scope="col">ที่นั่ง</th>
                          <th scope="col">Channel</th>
                          <th scope="col">Pixel</th>
                          <th scope="col">สถานะ</th>
                          {map?.zones.size ? <th scope="col">ตำแหน่ง</th> : null}
                        </tr>
                      </thead>
                      <tbody>
                        {filtered
                          .slice(
                            currentPage * pageSize,
                            (currentPage + 1) * pageSize,
                          )
                          .map((row, i) => (
                            <tr key={currentPage * pageSize + i}>
                              <td>{row.area}</td>
                              <td>{row.row || "—"}</td>
                              <td>{row.column || "—"}</td>
                              <td>{row.channel ?? "—"}</td>
                              <td>{row.pixel ?? "—"}</td>
                              <td
                                className={
                                  row.status === "burned"
                                    ? "text-emerald-300"
                                    : "text-slate-300"
                                }
                              >
                                {statusLabels[row.status]}
                              </td>
                              {map?.zones.size ? (
                                <td>
                                  {map.seatsByRow.has(row) && (
                                    <button
                                      className="whitespace-nowrap text-sky-200 underline underline-offset-2"
                                      aria-label={`ดูบนผัง โซน ${row.area} แถว ${row.row} ที่นั่ง ${row.column}`}
                                      onClick={() => locate(row)}
                                    >
                                      ดูบนผัง
                                    </button>
                                  )}
                                </td>
                              ) : null}
                            </tr>
                          ))}
                        {!filtered.length && (
                          <tr>
                            <td colSpan={map?.zones.size ? 7 : 6}>
                              ไม่พบที่นั่งตามตัวกรอง
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span>
                      {filtered.length.toLocaleString()} ที่นั่ง · หน้า{" "}
                      {currentPage + 1}/{totalPages}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        disabled={!currentPage}
                        onClick={() => setPage(currentPage - 1)}
                      >
                        ก่อนหน้า
                      </Button>
                      <Button
                        disabled={currentPage + 1 >= totalPages}
                        onClick={() => setPage(currentPage + 1)}
                      >
                        ถัดไป
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
