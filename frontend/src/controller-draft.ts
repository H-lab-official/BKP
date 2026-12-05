import { useEffect, useMemo, useRef, useState } from "react";
import type { ChannelOptimization } from "./controller-optimizer";
import plan from "./data/controller-plan.json";
import { api, ApiError } from "./api";
import type { ControllerDraft } from "./controller-model";
import {
  calculateControllerRisks,
  initialControllerDraft,
  readControllerDraft,
  type Controller,
} from "./controller-model";

const storageKey = `seatcollab.controller-draft:${plan.taskId}:${plan.createdAt}`;
const sharedPath = `/controller-plans/${encodeURIComponent(plan.taskId)}`;
export interface SharedControllerPlan {
  seat_id: string;
  version: number;
  data: ControllerDraft & { templateVersion: string };
  updated_by: string;
  updated_at: string;
}
function signature(draft: ControllerDraft) {
  const r = draft.autoResult;
  return JSON.stringify([
    draft.nearRadius,
    plan.controllers.map((c) => {
      const v = draft.overrides[c.id] || c;
      return [c.id, v.channel, v.position.x, v.position.y];
    }),
    r ? [r.before, r.after, r.radius, r.uniqueChannels, r.optimal] : null,
  ]);
}
function cachedBase(): { version: number; signature: string } {
  try {
    const v = JSON.parse(
      localStorage.getItem(`${storageKey}:shared-base`) || "null",
    );
    if (
      v &&
      Number.isInteger(v.version) &&
      v.version >= 0 &&
      typeof v.signature === "string"
    )
      return v;
  } catch {}
  return { version: 0, signature: "" };
}
const baseline: Controller[] = plan.controllers.map((c) => ({
  ...c,
  zoneLoads: Object.fromEntries(
    Object.entries(c.zoneLoads).map(([area, count]) => [area, Number(count)]),
  ),
}));
export function useControllerDraft() {
  const [draft, setDraft] = useState(() => {
    try {
      return readControllerDraft(
        localStorage.getItem(storageKey),
        new Set(plan.controllers.map((c) => c.id)),
      );
    } catch {
      return initialControllerDraft();
    }
  });
  const [saveError, setSaveError] = useState(false);
  const baseRef = useRef(cachedBase());
  const [shared, setShared] = useState<SharedControllerPlan | null>(null);
  const [baseVersion, setBaseVersion] = useState(baseRef.current.version);
  const [sharedLoaded, setSharedLoaded] = useState(false);
  const loadedRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [sharedError, setSharedError] = useState("");
  const [remoteVersion, setRemoteVersion] = useState<number | null>(null);
  const loadRef = useRef<(force?: boolean) => Promise<void>>(async () => {});
  const requestSeq = useRef(0);
  const [optimizing, setOptimizing] = useState(false);
  const [optimizationError, setOptimizationError] = useState("");
  const [undoChannels, setUndoChannels] = useState<Record<
    string,
    number
  > | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const dirty =
    sharedLoaded &&
    (baseVersion === 0 || signature(draft) !== baseRef.current.signature);
  function acceptShared(value: SharedControllerPlan) {
    const next = readControllerDraft(
      JSON.stringify(value.data),
      new Set(plan.controllers.map((c) => c.id)),
    );
    draftRef.current = next;
    setDraft(next);
    baseRef.current = { version: value.version, signature: signature(next) };
    try {
      localStorage.setItem(
        `${storageKey}:shared-base`,
        JSON.stringify(baseRef.current),
      );
    } catch {}
    setBaseVersion(value.version);
    setShared(value);
    setRemoteVersion(null);
    setSharedError("");
    setUndoChannels(null);
  }
  async function loadShared(force = false) {
    const seq = ++requestSeq.current;
    try {
      const { plan: value } = await api<{ plan: SharedControllerPlan | null }>(
        sharedPath,
      );
      if (seq !== requestSeq.current) return;
      if (value && value.version < baseRef.current.version) return;
      if (value) {
        const localDirty =
          signature(draftRef.current) !== baseRef.current.signature;
        const localExists = Object.keys(draftRef.current.overrides).length > 0;
        if (!force && localDirty && (loadedRef.current || localExists)) {
          setShared(value);
          if (value.version > baseRef.current.version)
            setRemoteVersion(value.version);
        } else acceptShared(value);
      } else {
        baseRef.current = { version: 0, signature: "" };
        setBaseVersion(0);
        setShared(null);
      }
      loadedRef.current = true;
      setSharedLoaded(true);
    } catch (error) {
      setSharedError(
        error instanceof Error ? error.message : "โหลดแผนทีมไม่สำเร็จ",
      );
    }
  }
  loadRef.current = loadShared;
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (active) void loadRef.current();
    };
    refresh();
    window.addEventListener("controller-plan-updated", refresh);
    const timer = setInterval(refresh, 15000);
    return () => {
      active = false;
      requestSeq.current++;
      clearInterval(timer);
      window.removeEventListener("controller-plan-updated", refresh);
    };
  }, []);
  async function saveShared() {
    if (!sharedLoaded || saving || optimizing) return;
    const snapshot = draftRef.current;
    const data = {
      ...snapshot,
      templateVersion: plan.createdAt,
      overrides: Object.fromEntries(
        controllers.map((c) => [
          c.id,
          { position: c.position, channel: c.channel },
        ]),
      ),
    };
    setSaving(true);
    setSharedError("");
    try {
      const { plan: value } = await api<{ plan: SharedControllerPlan }>(
        sharedPath,
        { baseVersion: baseRef.current.version, data },
        "PUT",
      );
      requestSeq.current++;
      acceptShared(value);
    } catch (error) {
      setSharedError(
        error instanceof Error ? error.message : "บันทึกแผนทีมไม่สำเร็จ",
      );
      if (error instanceof ApiError && error.status === 409)
        void loadRef.current();
    } finally {
      setSaving(false);
    }
  }
  async function restoreRevision(id: string) {
    if (dirty || saving || optimizing) {
      setSharedError("บันทึกร่างหรือโหลดแผนทีมล่าสุดก่อนย้อนเวอร์ชัน");
      return false;
    }
    setSaving(true);
    setSharedError("");
    try {
      const { plan: value } = await api<{ plan: SharedControllerPlan }>(
        `${sharedPath}/history/${encodeURIComponent(id)}/restore`,
        { baseVersion: baseRef.current.version, confirm: "RESTORE" },
      );
      requestSeq.current++;
      acceptShared(value);
      return true;
    } catch (error) {
      setSharedError(error instanceof Error ? error.message : "ย้อนแผนไม่สำเร็จ");
      if (error instanceof ApiError && error.status === 409)
        void loadRef.current();
      return false;
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => () => workerRef.current?.terminate(), []);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }, [draft]);
  const controllers: Controller[] = useMemo(
    () => baseline.map((c) => ({ ...c, ...draft.overrides[c.id] })),
    [draft.overrides],
  );
  const risks = useMemo(
    () => calculateControllerRisks(controllers, draft.nearRadius),
    [controllers, draft.nearRadius],
  );
  function updateController(
    id: string,
    patch: { channel?: number; position?: { x: number; y: number } },
  ) {
    if (optimizing || saving) return;
    if (
      patch.channel !== undefined &&
      (!Number.isInteger(patch.channel) ||
        patch.channel < 1 ||
        patch.channel > 72)
    )
      return;
    const base = baseline.find((c) => c.id === id);
    if (!base) return;
    setUndoChannels(null);
    setDraft((old) => ({
      ...old,
      autoResult: undefined,
      overrides: {
        ...old.overrides,
        [id]: {
          ...(old.overrides[id] ?? {
            channel: base.channel,
            position: base.position,
          }),
          ...patch,
        },
      },
    }));
  }
  function autoAssign() {
    if (optimizing || saving || !controllers.length) return;
    const snapshot = draft;
    setOptimizationError("");
    setOptimizing(true);
    let worker: Worker;
    try {
      worker = new Worker(
        new URL("./controller-optimizer.worker.ts", import.meta.url),
        { type: "module" },
      );
    } catch {
      setOptimizing(false);
      setOptimizationError("เริ่มจัด Channel ไม่สำเร็จ กรุณาลองใหม่");
      return;
    }
    workerRef.current = worker;
    const finish = () => {
      worker.terminate();
      workerRef.current = null;
      setOptimizing(false);
    };
    worker.onerror = () => {
      finish();
      setOptimizationError("จัด Channel ไม่สำเร็จ ร่างเดิมยังอยู่");
    };
    worker.onmessage = (
      event: MessageEvent<{ result?: ChannelOptimization; error?: string }>,
    ) => {
      finish();
      const result = event.data.result;
      if (!result) {
        setOptimizationError(event.data.error || "จัด Channel ไม่สำเร็จ");
        return;
      }
      if (draftRef.current !== snapshot) {
        setOptimizationError("แผนเปลี่ยนระหว่างจัด Channel กรุณาลองใหม่");
        return;
      }
      const valid = controllers.every(
        (c) =>
          Number.isInteger(result.channels[c.id]) &&
          result.channels[c.id] >= 1 &&
          result.channels[c.id] <= 72,
      );
      const after = valid
        ? calculateControllerRisks(
            controllers.map((c) => ({ ...c, channel: result.channels[c.id] })),
            snapshot.nearRadius,
          ).length
        : Infinity;
      const legacy = controllers.some((c) => c.channel > 72);
      if (!valid || (!legacy && after > risks.length)) {
        setOptimizationError("ผลไม่ผ่านการตรวจสอบ จึงเก็บร่างเดิมไว้");
        return;
      }
      setUndoChannels(
        Object.fromEntries(controllers.map((c) => [c.id, c.channel])),
      );
      const { channels, ...report } = result;
      setDraft({
        ...snapshot,
        autoResult: {
          ...report,
          before: risks.length,
          after,
          optimal: after === 0,
        },
        overrides: Object.fromEntries(
          controllers.map((c) => [
            c.id,
            { position: c.position, channel: channels[c.id] },
          ]),
        ),
      });
    };
    worker.postMessage({ controllers, radius: snapshot.nearRadius });
  }
  function undoAutoAssign() {
    if (optimizing || saving || !undoChannels) return;
    setDraft((old) => ({
      ...old,
      autoResult: undefined,
      overrides: Object.fromEntries(
        controllers.map((c) => [
          c.id,
          { position: c.position, channel: undoChannels[c.id] },
        ]),
      ),
    }));
    setUndoChannels(null);
  }
  return {
    controllers,
    risks,
    draft,
    saveError,
    updateController,
    optimizing,
    optimizationError,
    autoAssign,
    undoAutoAssign,
    canUndoAuto: !!undoChannels,
    shared,
    sharedLoaded,
    baseVersion,
    saving,
    sharedError,
    remoteVersion,
    dirty,
    saveShared,
    restoreRevision,
    loadLatest: async () => {
      if (saving || optimizing) return;
      if (dirty) {
        if (
          !confirm("โหลดแผนทีมล่าสุดแทนร่างที่ยังไม่ได้บันทึก? ร่างเดิมจะเก็บสำเนาไว้บนเครื่อง")
        )
          return;
        try {
          localStorage.setItem(
            `${storageKey}:before-load`,
            JSON.stringify(draftRef.current),
          );
        } catch {
          setSharedError("เก็บสำเนาร่างไม่ได้ จึงยังไม่โหลดทับ");
          return;
        }
      }
      await loadRef.current(true);
    },
    setNearRadius: (radius: number) => {
      if (optimizing || saving) return;
      if (Number.isFinite(radius) && radius >= 20 && radius <= 600) {
        setUndoChannels(null);
        setDraft((old) => ({
          ...old,
          autoResult: undefined,
          nearRadius: radius,
        }));
      }
    },
    reset: () => {
      if (!optimizing && !saving) {
        setUndoChannels(null);
        setDraft(initialControllerDraft());
      }
    },
  };
}
