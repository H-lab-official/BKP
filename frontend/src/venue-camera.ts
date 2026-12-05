export interface VenueCamera {
  zoom: number;
  x: number;
  y: number;
}

export const defaultVenueCamera: VenueCamera = { zoom: 1, x: 0, y: 0 };

export function zoomVenueCamera(
  camera: VenueCamera,
  factor: number,
  point = { x: 0, y: 0 },
  maxZoom = 5,
): VenueCamera {
  const zoom = Math.max(0.5, Math.min(maxZoom, camera.zoom * factor));
  const ratio = zoom / camera.zoom;
  return {
    zoom,
    x: point.x - (point.x - camera.x) * ratio,
    y: point.y - (point.y - camera.y) * ratio,
  };
}
