import type {
  CompressRoomResponse,
  CreateRoomResponse,
  CreateTokenResponse,
  EventListResponse,
  HealthResponse,
  LeaseConflictEdge,
  MeResponse,
  PlanTier,
  RevokeTokenResponse,
  RoomStatusResponse,
  TaskOut,
  TaskStatus,
  TokenListItem,
  TokenRole,
} from "../types/api";

export interface SeatOccupant {
  token_id: string;
  member_name: string;
  role: string;
  ttl_seconds: number;
  last_seen_at?: string | null;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfterSeconds?: number;
  maxSeats?: number;
  activeSeats?: SeatOccupant[];

  constructor(
    message: string,
    status: number,
    options?: {
      code?: string;
      retryAfterSeconds?: number;
      maxSeats?: number;
      activeSeats?: SeatOccupant[];
    },
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = options?.code;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.maxSeats = options?.maxSeats;
    this.activeSeats = options?.activeSeats;
  }
}

export function normalizeBaseUrl(raw?: string): string {
  const cleaned = (raw ?? "").trim().replace(/\/+$/, "");
  if (!cleaned) return "";
  return cleaned.replace(/\/mcp$/i, "");
}

async function parseApiError(resp: Response): Promise<ApiError> {
  const raw = await resp.text();
  const retryHeader = Number(resp.headers.get("Retry-After") ?? "0") || undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const detail = parsed.detail;
    const errObj =
      (parsed.error as Record<string, unknown> | undefined) ??
      ((detail as Record<string, unknown> | undefined)?.error as
        | Record<string, unknown>
        | undefined);

    if (errObj?.code === "SEAT_LIMIT_REACHED") {
      return new ApiError(
        String(errObj.message ?? "Active seat limit reached"),
        resp.status,
        {
          code: "SEAT_LIMIT_REACHED",
          maxSeats: Number(errObj.max_seats ?? 0) || undefined,
          activeSeats: Array.isArray(errObj.active_seats)
            ? (errObj.active_seats as SeatOccupant[])
            : [],
        },
      );
    }

    if (errObj?.code === "RATE_LIMITED") {
      return new ApiError(
        String(errObj.message ?? "Rate limited"),
        resp.status,
        {
          code: "RATE_LIMITED",
          retryAfterSeconds: Number(errObj.retry_after_seconds ?? retryHeader ?? 60),
        },
      );
    }

    const msg =
      typeof detail === "string"
        ? detail
        : typeof errObj?.message === "string"
          ? errObj.message
          : raw || `HTTP ${resp.status}`;
    return new ApiError(msg, resp.status, {
      code: typeof errObj?.code === "string" ? errObj.code : undefined,
      retryAfterSeconds: retryHeader,
    });
  } catch {
    return new ApiError(raw || `HTTP ${resp.status}`, resp.status, {
      retryAfterSeconds: retryHeader,
    });
  }
}

export class WorkBoardApi {
  readonly baseUrl: string;
  readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.token = token;
  }

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (this.token) {
      headers.set("Authorization", `Bearer ${this.token}`);
    }
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const resp = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });
    if (!resp.ok) {
      throw await parseApiError(resp);
    }
    if (resp.status === 204) {
      return undefined as T;
    }
    return (await resp.json()) as T;
  }

  static async health(baseUrl = ""): Promise<HealthResponse> {
    const url = `${normalizeBaseUrl(baseUrl)}/health`;
    const resp = await fetch(url);
    const data = (await resp.json()) as HealthResponse;
    return data;
  }

  static async createRoom(
    baseUrl: string,
    payload: { name: string; plan_tier: PlanTier; owner_name: string },
    adminKey?: string,
  ): Promise<CreateRoomResponse> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (adminKey?.trim()) {
      headers["X-Admin-Key"] = adminKey.trim();
    }
    const resp = await fetch(`${normalizeBaseUrl(baseUrl)}/api/v1/rooms`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      throw await parseApiError(resp);
    }
    return (await resp.json()) as CreateRoomResponse;
  }

  getMe(): Promise<MeResponse> {
    return this.req<MeResponse>("/api/v1/me");
  }

  getRoomStatus(roomId: string): Promise<RoomStatusResponse> {
    return this.req<RoomStatusResponse>(`/api/v1/rooms/${roomId}/status`);
  }

  listTasks(
    roomId: string,
    params?: { status?: string; repo?: string; assignee?: string },
  ): Promise<TaskOut[]> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.repo) qs.set("repo", params.repo);
    if (params?.assignee) qs.set("assignee", params.assignee);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.req<TaskOut[]>(`/api/v1/rooms/${roomId}/tasks${suffix}`);
  }

  createTask(
    roomId: string,
    payload: {
      title: string;
      status?: TaskStatus;
      repo?: string | null;
      branch?: string | null;
      assignee?: string | null;
      contracts?: string[];
      summary?: string;
    },
  ): Promise<TaskOut> {
    return this.req<TaskOut>(`/api/v1/rooms/${roomId}/tasks`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  updateTask(
    roomId: string,
    taskId: string,
    payload: Partial<{
      title: string;
      status: TaskStatus;
      repo: string | null;
      branch: string | null;
      assignee: string | null;
      contracts: string[];
      summary: string;
    }>,
  ): Promise<TaskOut> {
    return this.req<TaskOut>(`/api/v1/rooms/${roomId}/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  }

  deleteTask(roomId: string, taskId: string): Promise<void> {
    return this.req<void>(`/api/v1/rooms/${roomId}/tasks/${taskId}`, {
      method: "DELETE",
    });
  }

  listTokens(roomId: string): Promise<TokenListItem[]> {
    return this.req<TokenListItem[]>(`/api/v1/rooms/${roomId}/tokens`);
  }

  mintToken(
    roomId: string,
    payload: { member_name: string; role: TokenRole },
  ): Promise<CreateTokenResponse> {
    return this.req<CreateTokenResponse>(`/api/v1/rooms/${roomId}/tokens`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  revokeToken(roomId: string, tokenId: string): Promise<RevokeTokenResponse> {
    return this.req<RevokeTokenResponse>(`/api/v1/rooms/${roomId}/tokens/${tokenId}`, {
      method: "DELETE",
    });
  }

  listEvents(
    roomId: string,
    params?: {
      event_type?: string;
      compressed?: boolean;
      task_id?: string;
      q?: string;
      limit?: number;
      offset?: number;
    },
  ): Promise<EventListResponse> {
    const qs = new URLSearchParams();
    if (params?.event_type) qs.set("event_type", params.event_type);
    if (params?.compressed !== undefined) qs.set("compressed", String(params.compressed));
    if (params?.task_id) qs.set("task_id", params.task_id);
    if (params?.q) qs.set("q", params.q);
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.offset) qs.set("offset", String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.req<EventListResponse>(`/api/v1/rooms/${roomId}/events${suffix}`);
  }

  getConflicts(roomId: string): Promise<LeaseConflictEdge[]> {
    return this.req<LeaseConflictEdge[]>(`/api/v1/rooms/${roomId}/conflicts`);
  }

  triggerCompress(roomId: string): Promise<CompressRoomResponse> {
    return this.req<CompressRoomResponse>(`/api/v1/rooms/${roomId}/compress`, {
      method: "POST",
    });
  }
}
