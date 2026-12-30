import { AlertTriangle, ArrowUpRight, Clock, ShieldCheck, Trash2, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { AtlasSelection } from "../../atlas/buildAtlasGraph";
import type { RoomDataController } from "../../hooks/useRoomData";
import { useAuth } from "../../store/auth";
import type { TaskStatus } from "../../types/api";
import { hasRedactionMarker, minutesRemaining, relativeTime } from "../../utils/format";

const STATUSES: TaskStatus[] = ["todo", "claimed", "in_review", "blocked", "done"];

interface AtlasInspectorProps {
  selection: AtlasSelection | null;
  roomData: RoomDataController;
  onClose: () => void;
}

export function AtlasInspector({ selection, roomData, onClose }: AtlasInspectorProps) {
  const navigate = useNavigate();
  const { session } = useAuth();
  const isOwner = session?.me.role === "owner";

  if (!selection) return null;

  return (
    <aside
      className="fixed top-14 right-4 bottom-20 z-40 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border backdrop-blur-xl"
      style={{
        backgroundColor: "color-mix(in srgb, var(--surface-low) 92%, transparent)",
        borderColor: "var(--border-strong)",
        boxShadow: "var(--shadow-drawer)",
      }}
    >
      <div
        className="flex items-center justify-between border-b px-4 py-3"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="font-mono-code text-[11px] font-semibold tracking-wider uppercase" style={{ color: "var(--accent)" }}>
          {selection.kind} Inspector
        </div>
        <button
          onClick={onClose}
          className="rounded-md p-1 transition hover:opacity-80"
          style={{ color: "var(--text-muted)" }}
          aria-label="Close inspector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
        {selection.kind === "task" && (
          <>
            <div>
              <h3 className="font-display text-lg leading-snug">{selection.task.title}</h3>
              <p className="mt-1 font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
                {selection.task.repo ?? "general"} · {selection.task.branch ?? "main"}
              </p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                Task status
              </label>
              <div className="flex flex-wrap gap-1.5">
                {STATUSES.map((st) => {
                  const active = selection.task.status === st;
                  return (
                    <button
                      key={st}
                      onClick={() => void roomData.updateTask(selection.task.id, { status: st })}
                      className="rounded-md border px-2.5 py-1 font-mono-code text-[11px] transition"
                      style={{
                        borderColor: active
                          ? st === "blocked"
                            ? "var(--conflict)"
                            : "var(--accent)"
                          : "var(--border)",
                        backgroundColor: active
                          ? st === "blocked"
                            ? "var(--conflict-soft)"
                            : "var(--accent-soft)"
                          : "var(--surface)",
                        color: active ? "var(--text)" : "var(--text-muted)",
                      }}
                    >
                      {st.replace("_", " ")}
                    </button>
                  );
                })}
              </div>
            </div>

            {selection.task.summary && (
              <div
                className="rounded-lg border p-3 text-xs leading-relaxed"
                style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
              >
                {selection.task.summary}
              </div>
            )}

            {selection.task.contracts.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                  Contracts
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selection.task.contracts.map((c) => (
                    <span
                      key={c}
                      className="rounded border px-2 py-0.5 font-mono-code text-[11px]"
                      style={{ borderColor: "var(--border-strong)", backgroundColor: "var(--accent-soft)" }}
                    >
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {selection.task.active_lease && (
              <div
                className="rounded-lg border p-3"
                style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
              >
                <div className="flex items-center justify-between text-xs font-medium">
                  <span>Active Lease ({selection.task.active_lease.owner})</span>
                  <span className="font-mono-code text-[11px]" style={{ color: "var(--accent)" }}>
                    {minutesRemaining(selection.task.active_lease.expires_at)}m left
                  </span>
                </div>
                <div className="mt-1.5 space-y-1 font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {selection.task.active_lease.paths.map((p) => (
                    <div key={p}>{p}</div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                onClick={() => navigate("/tasks")}
                className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4"
                style={{ color: "var(--accent)" }}
              >
                Open in Tasks Board <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
              {isOwner && (
                <button
                  onClick={async () => {
                    await roomData.deleteTask(selection.task.id);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs transition hover:opacity-80"
                  style={{ color: "var(--conflict)" }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              )}
            </div>
          </>
        )}

        {selection.kind === "conflict" && (
          <>
            <div
              className="flex items-start gap-2.5 rounded-lg border p-3"
              style={{ borderColor: "var(--conflict)", backgroundColor: "var(--conflict-soft)" }}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--conflict)" }} />
              <div>
                <div className="text-xs font-semibold">Advisory Lease Overlap</div>
                <div className="mt-0.5 font-mono-code text-[11px]" style={{ color: "var(--text)" }}>
                  {selection.edge.owner_a} ⇄ {selection.edge.owner_b}
                </div>
              </div>
            </div>

            {selection.edge.overlapping_paths.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                  Overlapping Paths
                </div>
                <div className="space-y-1.5">
                  {selection.edge.overlapping_paths.map((pair, idx) => (
                    <div
                      key={idx}
                      className="rounded border p-2 font-mono-code text-[11px]"
                      style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                    >
                      {pair.requested} <span style={{ color: "var(--conflict)" }}>↔</span> {pair.existing}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selection.edge.overlapping_contracts.length > 0 && (
              <div>
                <div className="mb-1 text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                  Shared Contracts
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selection.edge.overlapping_contracts.map((c) => (
                    <span
                      key={c}
                      className="rounded border px-2 py-0.5 font-mono-code text-[11px]"
                      style={{ borderColor: "var(--conflict)", color: "var(--conflict)" }}
                    >
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              {[selection.taskA, selection.taskB].filter(Boolean).map((t) => (
                <div
                  key={t!.id}
                  className="rounded-lg border p-2.5 text-xs"
                  style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <div className="font-semibold">{t!.title}</div>
                  <div className="mt-0.5 font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
                    {t!.status} · {t!.assignee ?? "unassigned"}
                  </div>
                </div>
              ))}
            </div>

            <button
              onClick={() => navigate("/tasks")}
              className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4"
              style={{ color: "var(--accent)" }}
            >
              Inspect in Conflict Radar <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </>
        )}

        {selection.kind === "lease" && (
          <>
            <div>
              <h3 className="font-display text-lg">{selection.lease.owner}</h3>
              <p className="mt-0.5 font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
                {selection.lease.mode} · {minutesRemaining(selection.lease.expires_at)}m TTL left
              </p>
            </div>
            {selection.conflictCount > 0 && (
              <div
                className="rounded-lg border px-3 py-2 text-xs font-medium"
                style={{ borderColor: "var(--conflict)", backgroundColor: "var(--conflict-soft)", color: "var(--conflict)" }}
              >
                {selection.conflictCount} active overlap warning(s)
              </div>
            )}
            <div>
              <div className="mb-1 text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                Claimed Paths & Globs
              </div>
              <div className="space-y-1 font-mono-code text-xs">
                {selection.lease.paths.map((p) => (
                  <div
                    key={p}
                    className="rounded border px-2.5 py-1.5"
                    style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    {p}
                  </div>
                ))}
              </div>
            </div>
            {selection.lease.override_reason && (
              <div
                className="rounded-lg border p-2.5 text-xs"
                style={{ backgroundColor: "var(--warning-soft)", borderColor: "var(--warning)" }}
              >
                Override note: {selection.lease.override_reason}
              </div>
            )}
          </>
        )}

        {selection.kind === "agent" && (
          <>
            <div>
              <h3 className="font-display text-lg">{selection.name}</h3>
              <p className="mt-0.5 flex items-center gap-1.5 font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
                <Clock className="h-3.5 w-3.5" />
                {selection.seat
                  ? `Active seat (${selection.seat.role}) · ${selection.seat.ttl_seconds}s TTL`
                  : "Offline / seat expired"}
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                { label: "Tasks", value: selection.tasks.length },
                { label: "Leases", value: selection.leases.length },
                { label: "Events", value: selection.events.length },
              ].map((m) => (
                <div
                  key={m.label}
                  className="rounded-lg border p-2"
                  style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <div className="font-mono-code text-lg font-semibold">{m.value}</div>
                  <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                    {m.label}
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-1.5">
              {selection.tasks.slice(0, 6).map((t) => (
                <div
                  key={t.id}
                  className="rounded-lg border p-2.5 text-xs"
                  style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <div className="font-medium">{t.title}</div>
                  <div className="font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
                    {t.status} · {t.repo ?? "general"}
                  </div>
                </div>
              ))}
            </div>
            {isOwner && selection.seat && selection.seat.token_id !== session?.me.token_id && (
              <button
                onClick={async () => {
                  await roomData.revokeToken(selection.seat!.token_id);
                  onClose();
                }}
                className="w-full rounded-lg border py-2 text-xs font-semibold transition hover:opacity-90"
                style={{ borderColor: "var(--conflict)", backgroundColor: "var(--conflict-soft)", color: "var(--conflict)" }}
              >
                Revoke Token & Release Seat
              </button>
            )}
          </>
        )}

        {selection.kind === "event" && (
          <>
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg capitalize">{selection.event.event_type}</h3>
              {hasRedactionMarker(selection.event.payload) && (
                <span
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono-code text-[10px]"
                  style={{ backgroundColor: "var(--success-soft)", color: "var(--success)" }}
                >
                  <ShieldCheck className="h-3 w-3" /> Redacted
                </span>
              )}
            </div>
            <p className="font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
              by {selection.event.actor} · {relativeTime(selection.event.created_at)} ·{" "}
              {selection.event.compressed ? "compressed" : "live"}
            </p>
            <pre
              className="overflow-x-auto rounded-lg border p-3 font-mono-code text-[11px] leading-relaxed"
              style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
            >
              {JSON.stringify(selection.event.payload, null, 2)}
            </pre>
            <button
              onClick={() => navigate("/audit")}
              className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4"
              style={{ color: "var(--accent)" }}
            >
              Open Audit Log <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </>
        )}

        {(selection.kind === "cluster" || selection.kind === "contract") && (
          <>
            <div>
              <h3 className="font-display text-lg">
                {selection.kind === "cluster" ? selection.label : selection.name}
              </h3>
              <p className="mt-0.5 font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
                {selection.kind === "cluster"
                  ? `${selection.taskIds.length} task(s) · ${selection.eventIds.length} event(s)`
                  : `${selection.tasks.length} task(s) · ${selection.leases.length} lease(s)`}
              </p>
            </div>
            <button
              onClick={() => navigate("/tasks")}
              className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4"
              style={{ color: "var(--accent)" }}
            >
              Filter in Tasks Board <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
