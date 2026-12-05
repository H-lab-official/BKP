import { useState } from "react";
import type { Controller } from "./controller-model";
import type { WiringDraft } from "./wiring-model";
import { connectH8Port } from "./h8-connection-model";
import { controllerTag, h8Ip, h8U } from "./venue-print-model";
export function H8Summary({
  data,
  controllers,
}: {
  data: WiringDraft;
  controllers: Pick<Controller, "id" | "channel" | "areas">[];
}) {
  const byId = new Map(controllers.map((c) => [c.id, c]));
  const connected = new Set(data.routes.map((r) => r.controller));
  const missing = controllers.filter((c) => !connected.has(c.id));
  if (!data.hubs.length) return <p>ยังไม่มี H8 ในร่าง Wiring</p>;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data.hubs.map((h) => {
          const routes = data.routes
            .filter((r) => r.hub === h.id)
            .sort((a, b) => a.port - b.port);
          return (
            <table key={h.id} className="self-start text-left">
              <caption className="text-left font-semibold">
                {h.id} · {routes.length} Controller
                <span className="block font-normal">
                  IP {h8Ip(data.hubs, h.id)}
                </span>
              </caption>
              <tbody>
                {routes.map((r) => {
                  const c = byId.get(r.controller);
                  return (
                    <tr key={r.controller} className="border-t border-slate-700">
                      <th scope="row" className="pr-2 font-normal text-slate-400">
                        {h8U(data.hubs, h.id, r.port)}
                      </th>
                      <td className="pr-2">{c ? controllerTag(c) : r.controller}</td>
                      <td className="text-slate-400">{c?.areas.join("/")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          );
        })}
      </div>
      {missing.length > 0 && (
        <p className="mt-3 text-amber-200">
          ยังไม่ต่อ H8: {missing.map(controllerTag).join(", ")}
        </p>
      )}
    </>
  );
}
export function H8Connections({
  data,
  hubId,
  controllers,
  onChange,
  disabled = false,
  dragEnabled = false,
  hoverPort = null,
}: {
  data: WiringDraft;
  hubId: string;
  controllers: Pick<Controller, "id" | "channel" | "areas">[];
  onChange: (next: WiringDraft) => void;
  disabled?: boolean;
  dragEnabled?: boolean;
  hoverPort?: number | null;
}) {
  const [pending, setPending] = useState<{
    base: WiringDraft;
    port: number;
    controller: string;
  } | null>(null);
  const [message, setMessage] = useState("");
  const routes = data.routes.filter((r) => r.hub === hubId);
  const current = pending?.base === data ? pending : null;
  const old = current ? routes.find((r) => r.port === current.port) : undefined;
  const target = current
    ? data.routes.find((r) => r.controller === current.controller)
    : undefined;
  const connected = new Set(data.routes.map((r) => r.controller));
  const missing = controllers.filter((c) => !connected.has(c.id));
  let next: WiringDraft | null = null,
    error = "";
  if (current)
    try {
      next = connectH8Port(
        data,
        hubId,
        current.port,
        current.controller,
        new Set(controllers.map((c) => c.id)),
      );
    } catch (e) {
      error = (e as Error).message;
    }
  return (
    <section
      className="w-full space-y-2 border-t border-slate-700 pt-3"
      aria-label={`การเชื่อมต่อ ${hubId}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Controller ของ {hubId}</h3>
        <span className="text-slate-300">{routes.length}/8 ช่อง</span>
      </div>
      <p className="text-xs text-slate-300">
        เลือก {h8U(data.hubs, hubId, 1)}–{h8U(data.hubs, hubId, 8)} ·
        ตัวที่ต่อเครื่องอื่นอยู่จะสลับกับตัวเดิมเมื่อยืนยัน
      </p>
      {dragEnabled && (
        <p className="text-xs text-amber-200">
          ลาก Controller บนผังมาทับช่องนี้ หรือตัวเดิมบนผังเพื่อสลับทันที · ไม่ย้ายตำแหน่ง RF
        </p>
      )}
      {Array.from({ length: 8 }, (_, i) => i + 1).map((port) => {
        const connections = routes.filter((r) => r.port === port);
        const r = connections[0];
        return (
          <label
            key={port}
            data-h8-port={port}
            data-h8-id={hubId}
            className={`flex items-center gap-2 rounded p-1 text-xs ${hoverPort === port ? "bg-amber-300/20 outline outline-2 outline-amber-300" : ""}`}
          >
            <span className="w-9 shrink-0">{h8U(data.hubs, hubId, port)}</span>
            <select
              aria-label={`${hubId} ${h8U(data.hubs, hubId, port)}`}
              disabled={disabled || connections.length > 1}
              value={
                current?.port === port
                  ? current.controller
                  : r?.controller || ""
              }
              onChange={(e) => {
                setMessage("");
                setPending({ base: data, port, controller: e.target.value });
              }}
              className="!min-w-0 !py-1.5 !text-xs"
            >
              <option value="">ไม่เชื่อมต่อ</option>
              {controllers.map((c) => {
                const wire = data.routes.find((r) => r.controller === c.id);
                return (
                  <option key={c.id} value={c.id}>
                    {c.id} · CH {c.channel} · {c.areas.join("/")}
                    {wire ? ` · ${wire.hub} ${h8U(data.hubs, wire.hub, wire.port)}` : " · ยังไม่ต่อ"}
                  </option>
                );
              })}
            </select>
            {connections.length > 1 && (
              <span className="text-rose-300">สายซ้ำ</span>
            )}
          </label>
        );
      })}
      {current && (
        <div
          className="space-y-2 rounded border border-amber-500/40 bg-amber-300/5 p-3"
          aria-label="Preview การเชื่อมต่อ H8"
        >
          <p>
            {hubId} {h8U(data.hubs, hubId, current.port)}: {old?.controller || "ว่าง"} →{" "}
            {current.controller || "ไม่เชื่อมต่อ"}
          </p>
          {(target && target.hub !== hubId) ||
          (target && target.port !== current.port) ? (
            <p>
              {target!.hub} {h8U(data.hubs, target!.hub, target!.port)}: {target!.controller} →{" "}
              {old?.controller || "ว่าง"} (
              {old ? "สลับ Controller" : "ย้าย Controller"})
            </p>
          ) : null}
          {old && !target && (
            <p className="text-amber-200">{old.controller} จะยังไม่เชื่อมต่อกับ H8</p>
          )}
          <p className="text-xs text-slate-300">
            แนวสายที่เปลี่ยนจะล้างจุดเลี้ยวเดิมและต้องตรวจทางเดินใหม่
          </p>
          {error && (
            <p role="alert" className="text-rose-300">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              className="btn btn-primary"
              disabled={!next || disabled}
              onClick={() => {
                if (next) {
                  onChange(next);
                  setPending(null);
                  setMessage("ปรับการเชื่อมต่อในร่างแล้ว");
                }
              }}
            >
              ยืนยันการเชื่อมต่อ
            </button>
            <button
              className="btn btn-default"
              onClick={() => setPending(null)}
            >
              ยกเลิกการเชื่อมต่อ
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role="status" className="text-amber-200">
          {message}
        </p>
      )}
      <p className={missing.length ? "text-amber-200" : "text-slate-300"}>
        Controller ที่ยังไม่ต่อ H8: {missing.length}
        {missing.length > 0 && ` · ${missing.map((c) => c.id).join(", ")}`}
      </p>
    </section>
  );
}
