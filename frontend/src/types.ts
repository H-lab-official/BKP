export interface User {
  id: number;
  username: string;
  display_name: string;
  role: "admin" | "editor";
  active: boolean;
}
export interface SeatItem {
  idIndex: number;
  name: string;
  seatNo?: number | null;
  status?: "free" | "booked" | "removed";
  channel?: number;
  pixelId?: number;
  ignore?: boolean;
  pos?: number;
  model?: Record<string, unknown>;
  zoningId?: number;
}
export interface Channel {
  name: number;
  min: number;
  max: number;
}
export interface ZoneData {
  project?: {
    id: string;
    name: string;
    dates: string[];
    venue: string;
    localOnly: boolean;
    channelAssignment?: string;
    upstreamTargetSeatId?: string;
  };
  rowLabels?: string[];
  row: number;
  column: number;
  items: SeatItem[];
  area?: string;
  tabOrder?: number;
  channels?: Channel[];
  channelsString?: string;
  channelCount?: number;
  alignment?: string;
  assignAlignment?: string;
  rowFormat?: string;
  colFormat?: string;
  rowStart?: string;
  colStart?: string;
  rowLetterMode?: string;
  labelPattern?: string;
  ignoreMode?: string;
  nameIgnoreMode?: string;
  model?: Record<string, unknown> | null;
  seatId?: number;
  isHorizontal?: boolean;
  seatCount?: number;
  [key: string]: unknown;
}
export interface Zone {
  id: number;
  seat_id: string;
  area: string;
  zone_data: ZoneData;
  status: "draft" | "ready" | "posted";
  version: number;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
}
export interface Lock {
  seat_id: string;
  area: string;
  item_key: string;
  user_name: string;
  client_id: string;
  expires_at: string;
}
export interface Presence {
  clientId: string;
  user: string;
  seatId: string;
  zone: string;
}
export interface Plan {
  zones: Zone[];
  locks: Lock[];
}
export interface Selection {
  r1: number;
  r2: number;
  c1: number;
  c2: number;
}
export interface AuditLog {
  id: string;
  created_at: string;
  username: string;
  action: string;
  details: Record<string, unknown>;
  zone_id: number | null;
  seat_id: string | null;
  area: string | null;
  has_before?: boolean;
  has_after?: boolean;
  before_data?: Zone | null;
  after_data?: Zone | null;
}
export interface BackupInfo {
  id: string;
  created_at: string;
  label: string;
  created_by: string;
  zone_count: number;
  controller_plan_count: number;
  controller_revision_count: number;
  format_version: number;
}
export interface BackupFile {
  format: string;
  version: number;
  zones: Zone[];
  createdAt: string;
  checksum: string;
  controllerPlans?: unknown[];
  controllerRevisions?: unknown[];
  controllerTemplate?: unknown;
}
export interface ExternalZone extends Partial<ZoneData> {
  area: string;
  items: SeatItem[];
  row: number;
  column: number;
}
export interface ExternalSeat {
  name?: string;
  model?: Record<string, unknown>;
  maxChannel?: number;
  zoning: ExternalZone[];
  ID?: number;
  id?: number;
}
export interface PublishResult {
  success: boolean;
  dryRun?: boolean;
  apiStatus?: number;
  sentBody: { zoning: unknown[]; seatCount: number; [key: string]: unknown };
  modifiedAreas: string[];
  unchangedAreas: string[];
}
