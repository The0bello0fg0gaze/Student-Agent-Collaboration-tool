export type PlanTier = "starter" | "pro" | "team";
export type TokenRole = "owner" | "member";
export type TaskStatus = "todo" | "claimed" | "in_review" | "blocked" | "done";
export type LeaseMode = "exclusive_intent" | "shared_read";
export type EventType = "claim" | "activity" | "blocker" | "handoff" | "release";

export interface HealthResponse {
  status: "ok" | "degraded";
  postgres: boolean;
  redis: boolean;
}

export interface RoomOut {
  id: string;
  name: string;
  plan_tier: PlanTier;
  max_seats: number;
  created_at: string;
}

export interface CreateRoomResponse {
  room: RoomOut;
  token_id: string;
  member_name: string;
  role: TokenRole;
  token: string;
  created_at: string;
}

export interface CreateTokenResponse {
  token_id: string;
  room_id: string;
  member_name: string;
  role: TokenRole;
  token: string;
  created_at: string;
}

export interface RevokeTokenResponse {
  token_id: string;
  room_id: string;
  member_name: string;
  revoked_at: string;
  seat_released: boolean;
}

export interface MeResponse {
  room_id: string;
  token_id: string;
  member_name: string;
  role: TokenRole;
  plan_tier: PlanTier;
  max_seats: number;
}

export interface ActiveSeatOut {
  token_id: string;
  member_name: string;
  role: string;
  ttl_seconds: number;
  last_seen_at: string | null;
}

export interface LeaseOut {
  id: string;
  task_id: string;
  owner: string;
  paths: string[];
  contracts: string[];
  mode: LeaseMode;
  expires_at: string;
  last_heartbeat: string;
  override_reason: string | null;
}

export interface BlockerOut {
  task_id: string;
  title: string;
  repo: string | null;
  assignee: string | null;
  updated_at: string;
  latest_blocker: {
    event_id?: string;
    actor?: string;
    payload?: {
      severity?: string;
      symptom?: string;
      needs_from?: string | null;
      [k: string]: unknown;
    };
    created_at?: string;
  } | null;
}

export interface DigestOut {
  id: string;
  content: string;
  token_estimate: number;
  updated_at: string;
}

export interface RoomStatusResponse {
  room: RoomOut;
  active_seats: ActiveSeatOut[];
  active_leases: LeaseOut[];
  open_blockers: BlockerOut[];
  latest_digest: DigestOut | null;
  uncompressed_event_count: number;
  last_compressed_at: string | null;
  compression_queue_tier: string;
}

export interface CompressRoomResponse {
  room_id: string;
  queue: string;
  job_id: string | null;
  enqueued: boolean;
  already_queued: boolean;
  reason: string;
}

export interface TaskOut {
  id: string;
  room_id: string;
  title: string;
  status: TaskStatus;
  assignee: string | null;
  repo: string | null;
  branch: string | null;
  contracts: string[];
  summary: string;
  updated_at: string;
  active_lease: LeaseOut | null;
}

export interface TokenListItem {
  id: string;
  room_id: string;
  member_name: string;
  role: TokenRole;
  revoked_at: string | null;
  last_seen_at: string | null;
  created_at: string;
  seat_active: boolean;
  seat_ttl_seconds: number;
}

export interface EventOut {
  id: string;
  room_id: string;
  task_id: string | null;
  actor: string;
  event_type: EventType | string;
  payload: Record<string, unknown>;
  compressed: boolean;
  created_at: string;
}

export interface EventListResponse {
  items: EventOut[];
  total: number;
  limit: number;
  offset: number;
}

export interface LeaseConflictEdge {
  lease_a_id: string;
  lease_b_id: string;
  task_a_id: string;
  task_b_id: string;
  owner_a: string;
  owner_b: string;
  overlapping_paths: Array<{ requested: string; existing: string }>;
  overlapping_contracts: string[];
}

export interface RoomDataBundle {
  status: RoomStatusResponse;
  tasks: TaskOut[];
  events: EventListResponse;
  conflicts: LeaseConflictEdge[];
  tokens: TokenListItem[];
  fetchedAt: number;
}
