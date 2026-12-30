import { AlertTriangle, LogOut, RefreshCw } from "lucide-react";
import type { ApiError } from "../../api/client";

interface SeatLimitBannerProps {
  error: ApiError;
  onRetry: () => void;
  onSignOut: () => void;
}

export function SeatLimitBanner({ error, onRetry, onSignOut }: SeatLimitBannerProps) {
  return (
    <div
      className="flex min-h-screen items-center justify-center p-6"
      style={{ backgroundColor: "var(--bg)", color: "var(--text)" }}
    >
      <div
        className="w-full max-w-lg rounded-2xl border p-6"
        style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--conflict)" }}
      >
        <div className="flex items-center gap-3">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-xl"
            style={{ backgroundColor: "var(--conflict-soft)", color: "var(--conflict)" }}
          >
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-xl">Room Seat Limit Reached</h1>
            <p className="font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
              HTTP 429 · SEAT_LIMIT_REACHED · max {error.maxSeats ?? "?"} seats
            </p>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
          All concurrent Redis seat slots for this room are currently occupied. Wait for an idle
          seat TTL to expire, or ask the room owner to revoke an unused token.
        </p>

        {(error.activeSeats?.length ?? 0) > 0 && (
          <div className="mt-4 space-y-1.5">
            {error.activeSeats!.map((s) => (
              <div
                key={s.token_id}
                className="flex items-center justify-between rounded-lg border px-3 py-2 font-mono-code text-xs"
                style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
              >
                <span>
                  {s.member_name}{" "}
                  <span style={{ color: "var(--text-muted)" }}>({s.role})</span>
                </span>
                <span style={{ color: "var(--warning)" }}>{s.ttl_seconds}s left</span>
              </div>
            ))}
          </div>
        )}

        <div className="mt-6 flex items-center gap-2.5">
          <button
            onClick={onRetry}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition hover:opacity-90"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry Seat Check
          </button>
          <button
            onClick={onSignOut}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-medium"
            style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
