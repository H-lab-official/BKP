import { Minus, Plus } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { time } from "./api";
import { registrationPlanTag } from "./registration-map-model";
import { Button } from "./ui";
import {
  defaultVenueCamera,
  zoomVenueCamera,
  type VenueCamera,
} from "./venue-camera";

const maxZoom = 8;
const zoomStep = 1.25;

function readSavedView(key: string): VenueCamera {
  try {
    const saved = JSON.parse(
      localStorage.getItem(key) ?? "null",
    ) as Partial<VenueCamera> | null;
    if (
      saved &&
      typeof saved.zoom === "number" &&
      saved.zoom >= 0.5 &&
      saved.zoom <= maxZoom &&
      typeof saved.x === "number" &&
      Number.isFinite(saved.x) &&
      typeof saved.y === "number" &&
      Number.isFinite(saved.y)
    ) {
      return { zoom: saved.zoom, x: saved.x, y: saved.y };
    }
  } catch {
    // A saved view is optional when storage is unavailable or malformed.
  }
  return defaultVenueCamera;
}

function limitView(
  camera: VenueCamera,
  width: number,
  height: number,
): VenueCamera {
  const limitX = (width * camera.zoom) / 2;
  const limitY = (height * camera.zoom) / 2;
  return {
    zoom: camera.zoom,
    x: Math.max(-limitX, Math.min(limitX, camera.x)),
    y: Math.max(-limitY, Math.min(limitY, camera.y)),
  };
}

function mapPoint(svg: SVGSVGElement, x: number, y: number) {
  const matrix = svg.getScreenCTM();
  return matrix && new DOMPoint(x, y).matrixTransform(matrix.inverse());
}

export function PixelRegistrationViewport({
  svg,
  area,
  fullScreen,
  viewport,
  checkedAt,
  children,
}: {
  svg: RefObject<SVGSVGElement | null>;
  area: string;
  fullScreen: boolean;
  viewport: [number, number, number, number];
  checkedAt: string;
  children: ReactNode;
}) {
  const [views, setViews] = useState<Record<string, VenueCamera>>({});
  const latestViews = useRef(views);
  const pendingViews = useRef(new Map<string, VenueCamera>());
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    camera: VenueCamera;
  } | null>(null);
  const suppressClick = useRef(false);
  const [minX, minY, width, height] = viewport;
  const mx = minX + width / 2;
  const my = minY + height / 2;
  const storageKey = `seatcollab.pixel-registration-view.v1:${registrationPlanTag}:${area || "overview"}`;
  const savedView = useMemo(() => readSavedView(storageKey), [storageKey]);
  const camera = limitView(views[area] ?? savedView, width, height);

  const saveViews = useCallback(() => {
    try {
      for (const [key, view] of pendingViews.current) {
        localStorage.setItem(key, JSON.stringify(view));
      }
    } catch {
      // Keep the in-page controls working even when storage is blocked.
    } finally {
      pendingViews.current.clear();
    }
  }, []);

  useEffect(() => {
    window.addEventListener("pagehide", saveViews);
    return () => {
      window.removeEventListener("pagehide", saveViews);
      saveViews();
    };
  }, [saveViews]);

  const updateView = useCallback(
    (update: (previous: VenueCamera) => VenueCamera, dragging = false) => {
      const previous = limitView(
        latestViews.current[area] ?? savedView,
        width,
        height,
      );
      const next = limitView(update(previous), width, height);
      latestViews.current = { ...latestViews.current, [area]: next };
      setViews(latestViews.current);
      pendingViews.current.set(storageKey, next);
      if (!dragging) saveViews();
    },
    [area, width, height, savedView, storageKey, saveViews],
  );

  useEffect(() => {
    const element = svg.current;
    if (!fullScreen || !element) return;
    const wheel = (event: WheelEvent) => {
      // Keep the browser's zoom gesture available.
      if (event.ctrlKey || event.metaKey) return;
      const point = mapPoint(element, event.clientX, event.clientY);
      if (!point) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 16);
      const factor = Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.002);
      updateView((previous) =>
        zoomVenueCamera(
          previous,
          factor,
          { x: point.x - mx, y: point.y - my },
          maxZoom,
        ),
      );
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [fullScreen, mx, my, svg, updateView]);

  function zoomBy(factor: number) {
    updateView((previous) =>
      zoomVenueCamera(previous, factor, undefined, maxZoom),
    );
  }

  function stopDrag(pointerId: number) {
    if (gesture.current?.id !== pointerId) return;
    gesture.current = null;
    setDragging(false);
    saveViews();
  }

  return (
    <>
      {fullScreen && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-y border-slate-700/70 px-3 py-2">
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="ควบคุมมุมมองผัง Pixel"
          >
            <Button
              className="min-h-9 min-w-9 justify-center"
              aria-label="ซูมออกผัง Pixel"
              disabled={camera.zoom <= 0.5}
              onClick={() => zoomBy(1 / zoomStep)}
            >
              <Minus size={15} />
            </Button>
            <output
              aria-label="ระดับซูมผัง Pixel"
              className="min-w-12 text-center text-sm tabular-nums text-slate-200"
            >
              {Math.round(camera.zoom * 100)}%
            </output>
            <Button
              className="min-h-9 min-w-9 justify-center"
              aria-label="ซูมเข้าผัง Pixel"
              disabled={camera.zoom >= maxZoom}
              onClick={() => zoomBy(zoomStep)}
            >
              <Plus size={15} />
            </Button>
            <Button
              className="min-h-9"
              onClick={() => updateView(() => defaultVenueCamera)}
            >
              พอดีหน้าจอ
            </Button>
            <span
              id="pixel-map-controls"
              className="hidden text-xs text-slate-300 md:inline"
            >
              หมุนล้อเพื่อซูม · ลากเพื่อเลื่อนผัง
            </span>
          </div>
          <span className="text-xs tabular-nums text-slate-300">
            ตรวจล่าสุด {time(checkedAt)}
          </span>
        </div>
      )}
      <div
        tabIndex={fullScreen ? undefined : 0}
        aria-label={
          fullScreen ? undefined : area ? `เลื่อนผังที่นั่งโซน ${area}` : "เลื่อนผังรวม"
        }
        className={
          fullScreen
            ? "min-h-0 min-w-0 flex-1 overflow-hidden"
            : `overflow-auto rounded-xl border border-slate-700/80 bg-[#111b29] ${area ? "max-h-[60dvh]" : "mx-auto max-w-[920px]"}`
        }
      >
        <svg
          ref={svg}
          role="group"
          aria-label={
            area
              ? `ตำแหน่งการลงทะเบียนตามผังโซน ${area}`
              : "ผังรวม Runway Stage และตำแหน่งที่ลงทะเบียน"
          }
          aria-describedby={fullScreen ? "pixel-map-controls" : undefined}
          tabIndex={fullScreen ? 0 : undefined}
          viewBox={viewport.join(" ")}
          width={fullScreen || !area ? undefined : width}
          height={fullScreen || !area ? undefined : height}
          className={
            fullScreen
              ? `block h-full w-full touch-none select-none outline-amber-300 focus-visible:-outline-offset-2 ${dragging ? "cursor-grabbing" : "cursor-grab"}`
              : area
                ? "mx-auto block max-w-none"
                : "block w-full min-w-[620px]"
          }
          onPointerDown={(event) => {
            if (!fullScreen || !event.isPrimary || event.button !== 0) return;
            suppressClick.current = false;
            gesture.current = {
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              camera,
            };
          }}
          onPointerMove={(event) => {
            const start = gesture.current;
            if (!fullScreen || !start || event.pointerId !== start.id) return;
            if (!suppressClick.current) {
              if (
                Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5
              )
                return;
              event.currentTarget.setPointerCapture(event.pointerId);
              suppressClick.current = true;
              setDragging(true);
            }
            const matrix = event.currentTarget.getScreenCTM();
            if (!matrix) return;
            const dx = (event.clientX - start.x) / matrix.a;
            const dy = (event.clientY - start.y) / matrix.d;
            updateView(
              () => ({
                ...start.camera,
                x: start.camera.x + dx,
                y: start.camera.y + dy,
              }),
              true,
            );
          }}
          onPointerUp={(event) => stopDrag(event.pointerId)}
          onPointerCancel={(event) => stopDrag(event.pointerId)}
          onLostPointerCapture={(event) => stopDrag(event.pointerId)}
          onClickCapture={(event) => {
            if (!fullScreen || !suppressClick.current || !event.detail) return;
            event.stopPropagation();
            suppressClick.current = false;
          }}
          onKeyDown={(event) => {
            if (!fullScreen || event.ctrlKey || event.metaKey || event.altKey)
              return;
            const step = width / 12;
            const delta = {
              ArrowLeft: [step, 0],
              ArrowRight: [-step, 0],
              ArrowUp: [0, step],
              ArrowDown: [0, -step],
            }[event.key];
            if (delta) {
              updateView((old) => ({
                ...old,
                x: old.x + delta[0],
                y: old.y + delta[1],
              }));
            } else if (event.key === "+" || event.key === "=") zoomBy(zoomStep);
            else if (event.key === "-") zoomBy(1 / zoomStep);
            else if (event.key === "0") updateView(() => defaultVenueCamera);
            else return;
            event.preventDefault();
          }}
        >
          <g
            data-venue-camera
            transform={
              fullScreen
                ? `translate(${mx + camera.x} ${my + camera.y}) scale(${camera.zoom}) translate(${-mx} ${-my})`
                : undefined
            }
          >
            {children}
          </g>
        </svg>
      </div>
    </>
  );
}
