import type { Controller } from "./controller-model";
import type { Zone } from "./types";
import type { WiringDraft } from "./wiring-model";
import { placements } from "./venue-geometry.ts";
import { lineCoordinates, type LineMode } from "./venue-routing.ts";
export const controllerTag = (c: Pick<Controller, "id" | "channel">) =>
  `C${c.id.replace(/^CTRL-/, "").padStart(3, "0")}-CH ${c.channel}`;
export type PrintKind = "overview" | "zones" | "labels" | "h8" | "h8labels" | "cables" | "all";
// shortcut: IP ตามลำดับ H8 ในร่าง (.11, .21, …) ลบ H8 กลางรายการแล้วเลขจะเลื่อน ถ้าต้องคงที่ให้เก็บ IP ใน WiringDraft
export const h8Ip = (hubs: { id: string }[], id: string) =>
  `XXX.XXX.XXX.${(hubs.findIndex((h) => h.id === id) + 1) * 10 + 1}`;
// เลข U อิง IP กล่อง: กล่อง .21 ช่อง 3 = U23
export const h8U = (hubs: { id: string }[], id: string, port: number) =>
  `U${(hubs.findIndex((h) => h.id === id) + 1) * 10 + port}`;
const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function printSelection(
  zones: Zone[],
  controllers: Controller[],
  wiring: WiringDraft,
  scope: string,
) {
  const selected = zones.filter(
    (z) =>
      scope === "all" ||
      scope === z.area ||
      ((scope === "top" || scope === "bottom") &&
        (placements.find((p) => p.area === z.area)?.y ?? 380) < 380 ===
          (scope === "top")),
  );
  const areas = new Set(selected.map((z) => z.area)),
    cs = controllers.filter((c) => c.areas.some((a) => areas.has(a))),
    ids = new Set(cs.map((c) => c.id));
  return {
    zones: selected,
    controllers: cs,
    hubs: wiring.hubs.filter((h) =>
      wiring.routes.some((r) => r.hub === h.id && ids.has(r.controller)),
    ),
  };
}
export function buildPrintDocument({
  zones,
  controllers,
  wiring,
  scope,
  kind,
  lineMode,
}: {
  zones: Zone[];
  controllers: Controller[];
  wiring: WiringDraft;
  scope: string;
  kind: PrintKind;
  lineMode: LineMode;
}) {
  const selection = printSelection(zones, controllers, wiring, scope),
    cs = selection.controllers,
    selectedIds = new Set(cs.map((c) => c.id));
  const pages: string[] = [];
  const page = (title: string, body: string) =>
    pages.push(
      `<section class="page"><header><h1>${esc(title)}</h1><span>PP KRIT BETWEEN MY LIPS · ${esc(scope)} · Local Wiring draft</span></header>${body}<footer>ข้อมูลจากแอป · ผัง/แนวสายเป็นแบบวางแผน ไม่ใช่ระยะสำรวจ · ตรวจ Channel บนอุปกรณ์ก่อนติดป้าย</footer></section>`,
    );
  const table = (head: string[], rows: unknown[][]) =>
    `<table><thead><tr>${head.map((v) => `<th>${esc(v)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  if (kind === "all" || kind === "overview") {
    const shape = placements
      .map(
        (p) =>
          `<g opacity="${selection.zones.some((z) => z.area === p.area) ? 1 : 0.12}"><rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="3" fill="#f1f5f9" stroke="#64748b"/><text x="${p.x + 4}" y="${p.y + 11}" font-size="10">${esc(p.area)}</text></g>`,
      )
      .join("");
    const cables = wiring.routes
      .filter((r) => selectedIds.has(r.controller))
      .map((r) => {
        const h = wiring.hubs.find((h) => h.id === r.hub),
          c = cs.find((c) => c.id === r.controller);
        return h && c
          ? `<polyline points="${lineCoordinates([h.position, ...r.via, c.position], lineMode)}" fill="none" stroke="#b45309" stroke-width="1.4"/>`
          : "";
      })
      .join("");
    const lan = selection.hubs
      .map((h) => {
        const n = wiring.networkHubs?.find((n) => n.id === h.networkHub);
        return n
          ? `<polyline points="${lineCoordinates([h.position, ...(h.lanVia || []), n.position], lineMode)}" fill="none" stroke="#0284c7" stroke-dasharray="5 3" stroke-width="2"/>`
          : "";
      })
      .join("");
    const markers = cs
      .map((c) => {
        const r = wiring.routes.find((r) => r.controller === c.id);
        const u = r ? h8U(wiring.hubs, r.hub, r.port) : "ยังไม่ต่อ";
        return `<g><rect x="${c.position.x - 38}" y="${c.position.y - 10}" width="76" height="20" fill="white" stroke="#155e75"/><text x="${c.position.x}" y="${c.position.y - 2}" text-anchor="middle" font-size="7.5">${esc(controllerTag(c))}</text><text x="${c.position.x}" y="${c.position.y + 7.5}" text-anchor="middle" font-size="9" font-weight="bold" fill="#b45309">${esc(u)}</text></g>`;
      })
      .join("");
    const hubs = [
      ...selection.hubs,
      ...(wiring.networkHubs || []).filter((n) =>
        selection.hubs.some((h) => h.networkHub === n.id),
      ),
    ]
      .map(
        (h) =>
          `<g><rect x="${h.position.x - 25}" y="${h.position.y - 8}" width="50" height="16" fill="#e0f2fe" stroke="#0369a1"/><text x="${h.position.x}" y="${h.position.y + 3}" text-anchor="middle" font-size="8">${esc(h.id)}</text></g>`,
      )
      .join("");
    page(
      "ผังรวม · Controller / H8 / LAN",
      `<svg class="overview" viewBox="0 0 1200 770" xmlns="http://www.w3.org/2000/svg"><rect x="188" y="349" width="824" height="62" fill="#e2e8f0"/><text x="600" y="385" text-anchor="middle" font-size="22">RUNWAY STAGE</text>${shape}${cables}${lan}${markers}${hubs}</svg>`,
    );
  }
  if (kind === "all" || kind === "zones")
    for (const z of selection.zones) {
      const cols = z.zone_data.column,
        rows = z.zone_data.row;
      const chairs = z.zone_data.items
        .filter((i) => !i.ignore && i.status !== "removed")
        .map((i) => {
          const pos = i.pos ?? i.idIndex,
            x = 30 + (pos % cols) * 24,
            y = 16 + Math.floor(pos / cols) * 26;
          return `<g><rect x="${x}" y="${y}" width="22" height="23" rx="2" fill="${i.status === "booked" ? "#fef3c7" : "white"}" stroke="#64748b" stroke-width=".6"/><text x="${x + 11}" y="${y + 9}" text-anchor="middle" font-size="7">${esc(i.seatNo ?? i.name.split(",").at(-1))}</text><text x="${x + 11}" y="${y + 18}" text-anchor="middle" font-size="4.5">CH${esc(i.channel ?? "?")}/P${esc(i.pixelId ?? "?")}</text></g>`;
        })
        .join("");
      const rowLabels = Array.from(
        { length: rows },
        (_, r) =>
          `<text x="25" y="${30 + r * 26}" text-anchor="end" font-size="8">${esc(z.zone_data.rowLabels?.[r] ?? r + 1)}</text>`,
      ).join("");
      page(
        `โซน ${z.area} · ${z.zone_data.items.filter((i) => !i.ignore && i.status !== "removed").length} ที่นั่ง`,
        `<svg class="seats" viewBox="0 0 ${cols * 24 + 40} ${rows * 26 + 24}" xmlns="http://www.w3.org/2000/svg">${rowLabels}${chairs}</svg>` +
          table(
            ["Controller / Channel", "H8 / U", "ดูแลโซน"],
            cs
              .filter((c) => c.areas.includes(z.area))
              .map((c) => {
                const r = wiring.routes.find((r) => r.controller === c.id);
                return [
                  controllerTag(c),
                  r ? `${r.hub} ${h8U(wiring.hubs, r.hub, r.port)}` : "ยังไม่ต่อ",
                  c.areas.join(" / "),
                ];
              }),
          ),
      );
    }
  if (kind === "all" || kind === "labels")
    for (let i = 0; i < cs.length; i += 24)
      page(
        `ป้าย Controller · ${i + 1}–${Math.min(i + 24, cs.length)}`,
        `<div class="labels">${cs
          .slice(i, i + 24)
          .map((c) => {
            const r = wiring.routes.find((r) => r.controller === c.id);
            return `<article class="label"><strong>${esc(controllerTag(c))}</strong><div>${esc(c.areas.join(" / "))}</div><div>${esc(r ? `${r.hub} · ${h8U(wiring.hubs, r.hub, r.port)}` : "ยังไม่ต่อ H8")}</div><small>${esc(c.devices)} devices · ${esc(c.id)}</small></article>`;
          })
          .join("")}</div>`,
      );
  // 12 H8 ต่อแผ่น (4×3) พอดี A4 แนวนอน
  if (kind === "all" || kind === "overview" || kind === "h8")
    for (let i = 0; i < selection.hubs.length; i += 12)
      page(
        "สรุป H8 → Controller",
        `<div class="summary">${selection.hubs
          .slice(i, i + 12)
          .map(
            (h) =>
              `<div><h2>${esc(h.id)}</h2><p>IP ${h8Ip(wiring.hubs, h.id)}</p>${table(
                ["U", "Controller / Channel", "โซน"],
                wiring.routes
                  .filter((r) => r.hub === h.id)
                  .sort((a, b) => a.port - b.port)
                  .map((r) => {
                    const c = controllers.find((c) => c.id === r.controller);
                    return [
                      h8U(wiring.hubs, h.id, r.port),
                      c ? controllerTag(c) : r.controller,
                      c?.areas.join("/"),
                    ];
                  }),
              )}</div>`,
          )
          .join("")}</div>`,
      );
  if (kind === "all" || kind === "h8")
    for (const h of selection.hubs)
      page(
        `${h.id} · ${h.networkHub || "ยังไม่เลือก Hub"}`,
        `<p>IP ${h8Ip(wiring.hubs, h.id)} · X ${h.position.x.toFixed(1)} / Y ${h.position.y.toFixed(1)} · Z ${h.position.z ?? "?"} m · ใช้ ${h8U(wiring.hubs, h.id, 1)}–${h8U(wiring.hubs, h.id, 8)} · 8 ช่อง</p>` +
          table(
            ["U", "Controller / Channel", "โซน"],
            Array.from({ length: 8 }, (_, i) => {
              const r = wiring.routes.find(
                  (r) => r.hub === h.id && r.port === i + 1,
                ),
                c = controllers.find((c) => c.id === r?.controller);
              return [
                h8U(wiring.hubs, h.id, i + 1),
                c ? controllerTag(c) : "ว่าง",
                c?.areas.join(" / ") || "",
              ];
            }),
          ),
      );
  // ป้ายตัดติดกล่อง H8: 4 ป้ายต่อแผ่น
  if (kind === "all" || kind === "h8labels")
    for (let i = 0; i < selection.hubs.length; i += 4)
      page(
        "ป้ายติดกล่อง H8",
        `<div class="boxes">${selection.hubs
          .slice(i, i + 4)
          .map(
            (h) =>
              `<article class="box"><h2>${esc(h.id)}</h2><p class="ip">IP ${h8Ip(wiring.hubs, h.id)}</p>${table(
                ["U", "Controller / Channel", "โซน"],
                Array.from({ length: 8 }, (_, p) => {
                  const r = wiring.routes.find(
                      (r) => r.hub === h.id && r.port === p + 1,
                    ),
                    c = controllers.find((c) => c.id === r?.controller);
                  return [
                    h8U(wiring.hubs, h.id, p + 1),
                    c ? controllerTag(c) : "ว่าง",
                    c?.areas.join(" / "),
                  ];
                }),
              )}</article>`,
          )
          .join("")}</div>`,
      );
  // ป้ายสาย: สายละ 2 ใบเหมือนกัน (ปลาย H8 + ปลาย Controller)
  if (kind === "all" || kind === "cables") {
    const tags = selection.hubs.flatMap((h) =>
      wiring.routes
        .filter((r) => r.hub === h.id && selectedIds.has(r.controller))
        .sort((a, b) => a.port - b.port)
        .flatMap((r) => {
          const c = cs.find((c) => c.id === r.controller)!;
          const [tag] = controllerTag(c).split("-");
          const html = `<article class="wire"><strong>${h8U(wiring.hubs, h.id, r.port)} → ${esc(tag)}</strong><div>${esc(h.id.replace(/^H8-/, ""))} · CH ${esc(c.channel)} · ${esc(c.areas.join("/"))} · IP .${h8Ip(wiring.hubs, h.id).split(".").at(-1)}</div></article>`;
          return [html, html];
        }),
    );
    for (let i = 0; i < tags.length; i += 24)
      page(
        "ป้ายสาย H8 → Controller",
        `<div class="wires">${tags.slice(i, i + 24).join("")}</div>`,
      );
  }
  if (!pages.length)
    page("ไม่มีข้อมูลตามขอบเขตที่เลือก", "<p>เลือกฝั่งหรือโซนอื่นเพื่อพิมพ์</p>");
  return {
    pages: pages.length,
    controllers: cs.length,
    zones: selection.zones.length,
    hubs: selection.hubs.length,
    html: `<!doctype html><html lang="th"><meta charset="utf-8"><title>Seat Collab Print</title><style>@page{size:A4 landscape;margin:10mm}*{box-sizing:border-box}body{margin:0;background:#e2e8f0;color:#0f172a;font:12px Arial,Tahoma,sans-serif}.page{width:277mm;min-height:190mm;margin:8mm auto;padding:4mm;background:white;break-after:page;page-break-after:always}.page:last-child{break-after:auto}header{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #94a3b8;margin-bottom:4mm}h1{font-size:18px}header span,footer{font-size:9px;color:#475569}footer{margin-top:4mm}.overview{width:100%;height:155mm}.seats{display:block;width:100%;max-height:125mm}table{width:100%;border-collapse:collapse;font-size:11px}td,th{border:1px solid #94a3b8;padding:2mm;text-align:left}th{background:#f1f5f9}.summary{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;align-items:start}.summary h2{font-size:12px;margin:0 0 1mm}.summary table{font-size:9px}.summary td,.summary th{padding:.8mm}.boxes{display:grid;grid-template-columns:repeat(2,1fr);gap:4mm}.box{border:1px dashed #64748b;padding:3mm;break-inside:avoid}.box h2{font-size:24px;margin:0 0 2mm}.box .ip{font-size:18px;font-weight:bold;margin:0 0 2mm}.summary p{margin:0 0 1mm;font-size:10px}.box table{font-size:12px}.box td,.box th{padding:.8mm 2mm}.wires{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm}.wire{height:23mm;border:1px dashed #64748b;padding:3mm;text-align:center;break-inside:avoid}.wire strong{display:block;font-size:19px;margin-bottom:1.5mm}.wire div{font-size:11px}.labels{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm}.label{height:25mm;border:1px dashed #64748b;padding:3mm;break-inside:avoid}.label strong{display:block;font-size:21px;margin-bottom:2mm}.label div{font-size:11px}.label small{font-size:9px}@media screen{.page{width:min(277mm,calc(100% - 16px));margin:8px auto}}@media print{body{background:white}.page{margin:0;padding:0;min-height:0}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style><body>${pages.join("")}</body></html>`,
  };
}
