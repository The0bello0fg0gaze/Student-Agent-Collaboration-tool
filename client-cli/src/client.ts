import { DEFAULT_TIMEOUT_MS, normalizeServerUrl } from "./config.js";

export interface ActiveSeatInfo {
  token_id: string;
  member_name: string;
  role: string;
  ttl_seconds: number;
}

export class ClientHttpError extends Error {
  status: number;
  code?: string;
  activeSeats?: ActiveSeatInfo[];
  maxSeats?: number;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; activeSeats?: ActiveSeatInfo[]; maxSeats?: number },
  ) {
    super(message);
    this.name = "ClientHttpError";
    this.status = status;
    this.code = options?.code;
    this.activeSeats = options?.activeSeats;
    this.maxSeats = options?.maxSeats;
  }
}

export function formatSeatLimitMessage(err: ClientHttpError): string {
  const max = err.maxSeats ? ` (${err.maxSeats} max)` : "";
  const seats = err.activeSeats ?? [];
  if (seats.length === 0) {
    return `Seat limit reached${max}. Wait for an idle slot to expire or ask the room owner to revoke a token.`;
  }
  const occupants = seats
    .map((s) => `${s.member_name} (${s.ttl_seconds}s left)`)
    .join(", ");
  return `Seat limit reached${max}. Active seats held by: ${occupants}. Wait for a slot to expire or ask the owner to revoke an idle token.`;
}

function parseErrorBody(status: number, text: string): ClientHttpError {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const errObj =
      (parsed.error as Record<string, unknown> | undefined) ??
      ((parsed.detail as Record<string, unknown> | undefined)?.error as
        | Record<string, unknown>
        | undefined);
    if (errObj && errObj.code === "SEAT_LIMIT_REACHED") {
      const err = new ClientHttpError("SEAT_LIMIT_REACHED", status, {
        code: "SEAT_LIMIT_REACHED",
        maxSeats: Number(errObj.max_seats ?? 0) || undefined,
        activeSeats: Array.isArray(errObj.active_seats)
          ? (errObj.active_seats as ActiveSeatInfo[])
          : [],
      });
      err.message = formatSeatLimitMessage(err);
      return err;
    }
    const detail = parsed.detail ?? parsed.message ?? errObj?.message ?? text;
    return new ClientHttpError(
      typeof detail === "string" ? detail : JSON.stringify(detail),
      status,
      { code: typeof errObj?.code === "string" ? errObj.code : undefined },
    );
  } catch {
    return new ClientHttpError(text || `HTTP ${status}`, status);
  }
}

export interface BoardClientOptions {
  serverUrl: string;
  token: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class BoardClient {
  readonly baseUrl: string;
  readonly token: string;
  readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: BoardClientOptions) {
    this.baseUrl = normalizeServerUrl(options.serverUrl);
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private async request(
    urlPath: string,
    init: RequestInit,
    timeoutMs?: number,
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs ?? this.timeoutMs);
    try {
      const resp = await this.fetchImpl(`${this.baseUrl}${urlPath}`, {
        ...init,
        signal: controller.signal,
      });
      return resp;
    } finally {
      clearTimeout(timer);
    }
  }

  async health(timeoutMs?: number): Promise<{ status: string; postgres?: boolean; redis?: boolean }> {
    const resp = await this.request("/health", { method: "GET" }, timeoutMs);
    const text = await resp.text();
    if (!resp.ok) {
      throw parseErrorBody(resp.status, text);
    }
    return JSON.parse(text) as { status: string; postgres?: boolean; redis?: boolean };
  }

  async getRoomStatus(roomId: string, timeoutMs?: number): Promise<Record<string, unknown>> {
    const resp = await this.request(
      `/api/v1/rooms/${encodeURIComponent(roomId)}/status`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${this.token}` },
      },
      timeoutMs,
    );
    const text = await resp.text();
    if (!resp.ok) {
      throw parseErrorBody(resp.status, text);
    }
    return JSON.parse(text) as Record<string, unknown>;
  }

  async callTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T> {
    const resp = await this.request(
      "/mcp",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      },
      timeoutMs,
    );
    const text = await resp.text();
    if (!resp.ok) {
      throw parseErrorBody(resp.status, text);
    }

    const body = JSON.parse(text) as {
      result?: {
        isError?: boolean;
        structuredContent?: T;
        content?: Array<{ type: string; text?: string }>;
      };
      error?: { message?: string; code?: number };
    };
    if (body.error) {
      throw new ClientHttpError(body.error.message ?? "MCP RPC error", 500);
    }
    const result = body.result;
    if (!result) {
      throw new ClientHttpError("Malformed MCP response: missing result", 502);
    }
    if (result.isError) {
      const msg = result.content?.[0]?.text ?? `MCP tool ${name} failed`;
      throw new ClientHttpError(msg, 400);
    }
    if (result.structuredContent !== undefined) {
      return result.structuredContent;
    }
    const firstText = result.content?.[0]?.text;
    if (firstText) {
      try {
        return JSON.parse(firstText) as T;
      } catch {
        return firstText as unknown as T;
      }
    }
    return {} as T;
  }

  async boardSnapshot(
    options?: { repo?: string; includeRawEvents?: boolean },
    timeoutMs?: number,
  ): Promise<BoardSnapshot> {
    return this.callTool<BoardSnapshot>(
      "board_snapshot",
      {
        ...(options?.repo ? { repo: options.repo } : {}),
        include_raw_events: options?.includeRawEvents ?? false,
      },
      timeoutMs,
    );
  }

  async recordActivity(
    params: { taskId: string; filesTouched: string[]; note: string; wipRef?: string },
    timeoutMs?: number,
  ): Promise<Record<string, unknown>> {
    return this.callTool(
      "record_activity",
      {
        task_id: params.taskId,
        files_touched: params.filesTouched,
        note: params.note,
        ...(params.wipRef ? { wip_ref: params.wipRef } : {}),
      },
      timeoutMs,
    );
  }

  async heartbeat(leaseId: string, ttlMinutes = 20, timeoutMs?: number): Promise<Record<string, unknown>> {
    return this.callTool("heartbeat", { lease_id: leaseId, ttl_minutes: ttlMinutes }, timeoutMs);
  }

  async handoffAndRelease(
    params: {
      leaseId: string;
      status: string;
      summary: string;
      untested?: string;
      nextStep?: string;
    },
    timeoutMs?: number,
  ): Promise<Record<string, unknown>> {
    return this.callTool(
      "handoff_and_release",
      {
        lease_id: params.leaseId,
        status: params.status,
        summary: params.summary,
        untested: params.untested ?? "",
        next_step: params.nextStep ?? "",
      },
      timeoutMs,
    );
  }

  async listTools(timeoutMs?: number): Promise<string[]> {
    const resp = await this.request(
      "/mcp",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
      },
      timeoutMs,
    );
    const text = await resp.text();
    if (!resp.ok) {
      throw parseErrorBody(resp.status, text);
    }
    const body = JSON.parse(text) as { result?: { tools?: Array<{ name: string }> } };
    return (body.result?.tools ?? []).map((t) => t.name);
  }
}

export interface BoardSnapshot {
  repo_filter?: string | null;
  latest_digest?: {
    id: string;
    content: string;
    token_estimate: number;
    updated_at: string;
  } | null;
  active_leases: Array<{
    id: string;
    task_id: string;
    owner: string;
    paths: string[];
    contracts?: string[];
    mode?: string;
    expires_at: string;
    last_heartbeat?: string;
  }>;
  open_blockers: Array<{
    task_id: string;
    title: string;
    repo?: string | null;
    assignee?: string | null;
    updated_at: string;
    latest_blocker?: {
      event_id?: string;
      actor?: string;
      payload?: Record<string, unknown>;
    } | null;
  }>;
  recent_activity: Array<{
    event_id: string;
    task_id?: string | null;
    actor: string;
    event_type: string;
    summary?: string;
    created_at: string;
  }>;
}
