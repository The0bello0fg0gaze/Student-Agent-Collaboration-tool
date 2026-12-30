import { useState, type ReactNode } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cpu,
  GripVertical,
  Maximize2,
  Minimize2,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import type { RoomDataController } from "../hooks/useRoomData";
import { useAuth } from "../store/auth";
import { usePreferences, type WidgetConfig } from "../store/preferences";
import { cn, hasRedactionMarker, minutesRemaining, relativeTime, tierThreshold } from "../utils/format";

function SortableWidget({
  config,
  onToggleCollapse,
  onToggleSpan,
  children,
}: {
  config: WidgetConfig;
  onToggleCollapse: () => void;
  onToggleSpan: () => void;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: config.id,
  });

  return (
    <section
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        backgroundColor: "var(--surface-low)",
        borderColor: isDragging ? "var(--accent)" : "var(--border)",
        zIndex: isDragging ? 20 : 1,
      }}
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border",
        config.span === 2 ? "lg:col-span-2" : "lg:col-span-1",
      )}
    >
      <div
        className="flex items-center justify-between border-b px-4 py-2.5"
        style={{ borderColor: "var(--border)" }}
      >
        <div className="flex items-center gap-2">
          <button
            {...attributes}
            {...listeners}
            className="cursor-grab touch-none opacity-55 transition hover:opacity-100"
            style={{ color: "var(--text-muted)" }}
            aria-label={`Reorder ${config.title}`}
          >
            <GripVertical className="h-4 w-4" />
          </button>
          <h2 className="font-display text-sm tracking-wide">{config.title}</h2>
        </div>
        <div className="flex items-center gap-1" style={{ color: "var(--text-muted)" }}>
          <button
            onClick={onToggleSpan}
            className="rounded p-1 hover:bg-[var(--surface)]"
            title={config.span === 2 ? "Half width" : "Full width"}
          >
            {config.span === 2 ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={onToggleCollapse}
            className="rounded p-1 hover:bg-[var(--surface)]"
            title={config.collapsed ? "Expand" : "Collapse"}
          >
            {config.collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {!config.collapsed && <div style={{ padding: "var(--pad-card)" }}>{children}</div>}
    </section>
  );
}

export function OverviewPage({ roomData }: { roomData: RoomDataController }) {
  const { session } = useAuth();
  const { prefs, setWidgets, toggleWidgetCollapsed, toggleWidgetSpan } = usePreferences();
  const [compressMsg, setCompressMsg] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const bundle = roomData.data;
  if (!bundle) {
    return (
      <div className="py-12 text-center font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
        Loading room telemetry…
      </div>
    );
  }

  const { status, conflicts, events } = bundle;
  const threshold = tierThreshold(status.room.plan_tier);
  const pctUncompressed = Math.min(100, Math.round((status.uncompressed_event_count / threshold) * 100));
  const seatPct = Math.min(100, Math.round((status.active_seats.length / status.room.max_seats) * 100));
  const isOwner = session?.me.role === "owner";

  const visibleWidgets = prefs.widgets.filter((w) => w.visible);

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIdx = prefs.widgets.findIndex((w) => w.id === active.id);
    const newIdx = prefs.widgets.findIndex((w) => w.id === over.id);
    if (oldIdx !== -1 && newIdx !== -1) {
      setWidgets(arrayMove(prefs.widgets, oldIdx, newIdx));
    }
  };

  const renderBody = (id: WidgetConfig["id"]): ReactNode => {
    switch (id) {
      case "digest":
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 font-mono-code text-[11px]">
                <span
                  className="rounded px-2 py-0.5"
                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
                >
                  {status.compression_queue_tier}
                </span>
                <span style={{ color: "var(--text-muted)" }}>
                  ~{status.latest_digest?.token_estimate ?? 0} tokens
                </span>
                <span style={{ color: "var(--text-subtle)" }}>
                  · updated {relativeTime(status.last_compressed_at)}
                </span>
              </div>
              {isOwner && (
                <button
                  disabled={roomData.cooldownSec > 0}
                  onClick={async () => {
                    const res = await roomData.triggerCompress();
                    setCompressMsg(res.message);
                    window.setTimeout(() => setCompressMsg(null), 4000);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {roomData.cooldownSec > 0 ? `Cooldown ${roomData.cooldownSec}s` : "Compress Now"}
                </button>
              )}
            </div>
            {compressMsg && (
              <div className="font-mono-code text-[11px]" style={{ color: "var(--success)" }}>
                {compressMsg}
              </div>
            )}
            <div
              className="whitespace-pre-line rounded-lg border p-3.5 text-xs leading-relaxed"
              style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
            >
              {status.latest_digest?.content ?? "No digest generated yet. Activity events will trigger compression automatically."}
            </div>
          </div>
        );

      case "leases":
        return (
          <div className="space-y-2.5">
            {status.active_leases.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                No active leases right now.
              </p>
            ) : (
              status.active_leases.map((le) => {
                const isConflict = conflicts.some(
                  (c) => c.lease_a_id === le.id || c.lease_b_id === le.id,
                );
                const mins = minutesRemaining(le.expires_at);
                return (
                  <div
                    key={le.id}
                    className="rounded-lg border p-3"
                    style={{
                      backgroundColor: "var(--surface)",
                      borderColor: isConflict ? "var(--conflict)" : "var(--border)",
                    }}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        {le.owner}{" "}
                        <span className="font-mono-code text-[10px] font-normal" style={{ color: "var(--text-muted)" }}>
                          · {le.mode}
                        </span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        {isConflict && (
                          <span
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono-code text-[10px]"
                            style={{ backgroundColor: "var(--conflict-soft)", color: "var(--conflict)" }}
                          >
                            <AlertTriangle className="h-3 w-3" /> Overlap
                          </span>
                        )}
                        <span className="font-mono-code text-[11px]" style={{ color: "var(--accent)" }}>
                          {mins}m left
                        </span>
                      </div>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {le.paths.map((p) => (
                        <code
                          key={p}
                          className="rounded px-1.5 py-0.5 font-mono-code text-[11px]"
                          style={{ backgroundColor: "var(--surface-lowest)", color: "var(--text-muted)" }}
                        >
                          {p}
                        </code>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        );

      case "blockers":
        return (
          <div className="space-y-2.5">
            {status.open_blockers.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--success)" }}>
                Zero open blockers — clear runway!
              </p>
            ) : (
              status.open_blockers.map((b) => {
                const sev = String(b.latest_blocker?.payload?.severity ?? "medium");
                return (
                  <div
                    key={b.task_id}
                    className="rounded-lg border p-3"
                    style={{ backgroundColor: "var(--surface)", borderColor: "var(--conflict)" }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-semibold">{b.title}</div>
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 font-mono-code text-[10px] uppercase"
                        style={{ backgroundColor: "var(--conflict-soft)", color: "var(--conflict)" }}
                      >
                        {sev}
                      </span>
                    </div>
                    {b.latest_blocker?.payload?.symptom && (
                      <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
                        {String(b.latest_blocker.payload.symptom)}
                      </p>
                    )}
                    <div className="mt-1.5 font-mono-code text-[10px]" style={{ color: "var(--text-subtle)" }}>
                      {b.assignee ?? "unassigned"} · needs: {String(b.latest_blocker?.payload?.needs_from ?? "team")}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        );

      case "seats":
        return (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Users className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
                {status.active_seats.length} / {status.room.max_seats} occupied
              </span>
              <span className="font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
                {seatPct}%
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: "var(--surface)" }}>
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${seatPct}%`, backgroundColor: seatPct > 85 ? "var(--conflict)" : "var(--accent)" }}
              />
            </div>
            <div className="space-y-1.5">
              {status.active_seats.map((s) => (
                <div
                  key={s.token_id}
                  className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                  style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <div>
                    <span className="font-semibold">{s.member_name}</span>
                    <span className="ml-1.5 font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
                      {s.role}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className="font-mono-code text-[11px]"
                      style={{ color: s.ttl_seconds < 90 ? "var(--warning)" : "var(--text-muted)" }}
                    >
                      {s.ttl_seconds}s
                    </span>
                    {isOwner && s.token_id !== session?.me.token_id && (
                      <button
                        onClick={() => void roomData.revokeToken(s.token_id)}
                        className="text-[10px] font-medium underline"
                        style={{ color: "var(--conflict)" }}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        );

      case "compression":
        return (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Cpu className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
                Uncompressed events
              </span>
              <span className="font-mono-code">
                {status.uncompressed_event_count} / {threshold}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full" style={{ backgroundColor: "var(--surface)" }}>
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${pctUncompressed}%`,
                  backgroundColor: pctUncompressed >= 80 ? "var(--warning)" : "var(--accent)",
                }}
              />
            </div>
            <div className="flex justify-between font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
              <span>Queue: {status.compression_queue_tier}</span>
              <span>Last run: {relativeTime(status.last_compressed_at)}</span>
            </div>
          </div>
        );

      case "conflicts":
        return (
          <div className="space-y-2">
            {conflicts.length === 0 ? (
              <p className="text-xs" style={{ color: "var(--success)" }}>
                No overlapping leases or shared contract collisions.
              </p>
            ) : (
              conflicts.map((c, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border p-2.5 text-xs"
                  style={{ backgroundColor: "var(--surface)", borderColor: c.overlapping_paths.length ? "var(--conflict)" : "var(--border)" }}
                >
                  <div className="flex items-center justify-between font-medium">
                    <span>
                      {c.owner_a} ⇄ {c.owner_b}
                    </span>
                    <span className="font-mono-code text-[10px]" style={{ color: c.overlapping_paths.length ? "var(--conflict)" : "var(--accent)" }}>
                      {c.overlapping_paths.length ? "PATH OVERLAP" : "CONTRACT"}
                    </span>
                  </div>
                  <div className="mt-1 font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
                    {c.overlapping_paths.map((p) => `${p.requested} ↔ ${p.existing}`).join(", ") ||
                      c.overlapping_contracts.join(", ")}
                  </div>
                </div>
              ))
            )}
          </div>
        );

      case "activity":
        return (
          <div className="space-y-1.5">
            {events.items.slice(0, 7).map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
              >
                <div className="min-w-0 truncate">
                  <span className="font-mono-code text-[10px] uppercase" style={{ color: ev.event_type === "blocker" ? "var(--conflict)" : "var(--accent)" }}>
                    {ev.event_type}
                  </span>{" "}
                  <span className="font-medium">{ev.actor}</span>
                  {hasRedactionMarker(ev.payload) && (
                    <ShieldCheck className="ml-1.5 inline h-3 w-3" style={{ color: "var(--success)" }} />
                  )}
                </div>
                <span className="shrink-0 font-mono-code text-[10px]" style={{ color: "var(--text-subtle)" }}>
                  {relativeTime(ev.created_at)}
                </span>
              </div>
            ))}
            <Link to="/audit" className="block pt-1 text-right text-[11px] underline" style={{ color: "var(--accent)" }}>
              View full Audit Log →
            </Link>
          </div>
        );
    }
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={visibleWidgets.map((w) => w.id)} strategy={rectSortingStrategy}>
        <div
          className="grid grid-cols-1 items-start lg:grid-cols-2"
          style={{ gap: "var(--gap-grid)" }}
        >
          {visibleWidgets.map((w) => (
            <SortableWidget
              key={w.id}
              config={w}
              onToggleCollapse={() => toggleWidgetCollapsed(w.id)}
              onToggleSpan={() => toggleWidgetSpan(w.id)}
            >
              {renderBody(w.id)}
            </SortableWidget>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}
