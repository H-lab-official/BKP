import { useMemo, useRef, useState } from "react";
import { Modal, Button } from "./ui";
import type { Controller } from "./controller-model";
import type { Zone } from "./types";
import type { WiringDraft } from "./wiring-model";
import type { LineMode } from "./venue-routing";
import { buildPrintDocument, type PrintKind } from "./venue-print-model";
export function VenuePrint({
  zones,
  controllers,
  wiring,
  lineMode,
  onClose,
  onExport,
}: {
  zones: Zone[];
  controllers: Controller[];
  wiring: WiringDraft;
  lineMode: LineMode;
  onClose: () => void;
  onExport: (format: "png" | "pdf") => void;
}) {
  const [kind, setKind] = useState<PrintKind>("overview"),
    [scope, setScope] = useState("all"),
    [ready, setReady] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const doc = useMemo(
    () =>
      buildPrintDocument({ zones, controllers, wiring, lineMode, kind, scope }),
    [zones, controllers, wiring, lineMode, kind, scope],
  );
  function download() {
    const url = URL.createObjectURL(
      new Blob([doc.html], { type: "text/html;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `between-my-lips-print-${kind}-${scope}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  return (
    <Modal title="พิมพ์ / ป้าย Controller / Export" wide onClose={onClose}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select
          aria-label="ประเภทเอกสารพิมพ์"
          className="!w-auto"
          value={kind}
          onChange={(e) => {
            setReady(false);
            setKind(e.target.value as PrintKind);
          }}
        >
          <option value="overview">ผังรวมทุกประเภท</option>
          <option value="zones">ผังที่นั่งแยกรายโซน</option>
          <option value="labels">ป้าย Controller</option>
          <option value="h8">H8 / U</option>
          <option value="h8labels">ป้ายติดกล่อง H8</option>
          <option value="cables">ป้ายสาย H8 → Controller</option>
          <option value="all">รวมเอกสารทั้งหมด</option>
        </select>
        <select
          aria-label="ขอบเขตเอกสารพิมพ์"
          className="!w-auto"
          value={scope}
          onChange={(e) => {
            setReady(false);
            setScope(e.target.value);
          }}
        >
          <option value="all">ทุกโซน / สองฝั่ง</option>
          <option value="top">ฝั่งบน Runway (A4–A6)</option>
          <option value="bottom">ฝั่งล่าง Runway (A1–A3)</option>
          {zones.map((z) => (
            <option key={z.id} value={z.area}>
              {z.area}
            </option>
          ))}
        </select>
        <Button
          variant="primary"
          disabled={!ready}
          onClick={() => {
            frame.current?.contentWindow?.focus();
            frame.current?.contentWindow?.print();
          }}
        >
          พิมพ์ / บันทึกเป็น PDF
        </Button>
        <Button onClick={download}>ดาวน์โหลดเอกสาร HTML</Button>
        <Button onClick={() => onExport("png")}>Export PNG</Button>
        <Button onClick={() => onExport("pdf")}>Export PDF ผัง</Button>
      </div>
      <p role="status" className="mb-2 text-xs text-slate-300">
        Preview {doc.pages} หน้า · {doc.zones} โซน · {doc.controllers} Controller
        · {doc.hubs} H8 · A4 แนวนอน · พิมพ์จากข้อมูลทั้งงานตามขอบเขตที่เลือก; Export
        PNG/PDF ผังใช้ Filter ปัจจุบัน
      </p>
      <iframe
        ref={frame}
        title="Preview เอกสารพิมพ์"
        srcDoc={doc.html}
        onLoad={() => setReady(true)}
        className="h-[55dvh] w-full rounded border border-slate-600 bg-white"
      />
    </Modal>
  );
}
