import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Search, ShieldCheck } from "lucide-react";
import type { RoomDataController } from "../hooks/useRoomData";
import { hasRedactionMarker, relativeTime } from "../utils/format";

const EVENT_TYPES = ["all", "claim", "activity", "blocker", "handoff", "release"] as const;

export function AuditPage({ roomData }: { roomData: RoomDataController }) {
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [compressedFilter, setCompressedFilter] = useState<"all" | "live" | "compressed">("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (roomData.data?.events.items ?? []).filter((ev) => {
      if (typeFilter !== "all" && ev.event_type !== typeFilter) return false;
      if (compressedFilter === "live" && ev.compressed) return false;
      if (compressedFilter === "compressed" && !ev.compressed) return false;
      if (q) {
        const hay = `${ev.actor} ${ev.event_type} ${JSON.stringify(ev.payload)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [roomData.data, query, typeFilter, compressedFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2" style={{ color: "var(--text-muted)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search actor, type, file, or payload…"
            className="w-full rounded-lg border py-2 pr-3 pl-9 text-xs outline-none"
            style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {EVENT_TYPES.map((t) => (
            <button
              key={t}
              onClick={() => setTypeFilter(t)}
              className="rounded-md border px-2.5 py-1 font-mono-code text-[11px] capitalize"
              style={{
                borderColor: typeFilter === t ? "var(--accent)" : "var(--border)",
                backgroundColor: typeFilter === t ? "var(--accent-soft)" : "var(--surface-low)",
              }}
            >
              {t}
            </button>
          ))}
          <select
            value={compressedFilter}
            onChange={(e) => setCompressedFilter(e.target.value as "all" | "live" | "compressed")}
            className="rounded-md border px-2 py-1 font-mono-code text-[11px] outline-none"
            style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}
          >
            <option value="all">All states</option>
            <option value="live">Uncompressed</option>
            <option value="compressed">Compressed</option>
          </select>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border" style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}>
        {items.length === 0 ? (
          <div className="py-12 text-center font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
            No matching audit events.
          </div>
        ) : (
          items.map((ev) => {
            const expanded = expandedId === ev.id;
            const redacted = hasRedactionMarker(ev.payload);
            return (
              <div key={ev.id} className="border-b last:border-b-0" style={{ borderColor: "var(--border)" }}>
                <button
                  onClick={() => setExpandedId(expanded ? null : ev.id)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-xs transition hover:bg-[var(--surface)]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                    <span
                      className="rounded px-2 py-0.5 font-mono-code text-[10px] uppercase"
                      style={{
                        backgroundColor: ev.event_type === "blocker" ? "var(--conflict-soft)" : "var(--accent-soft)",
                        color: ev.event_type === "blocker" ? "var(--conflict)" : "var(--accent)",
                      }}
                    >
                      {ev.event_type}
                    </span>
                    <span className="font-semibold">{ev.actor}</span>
                    {redacted && (
                      <span
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono-code text-[10px]"
                        style={{ backgroundColor: "var(--success-soft)", color: "var(--success)" }}
                      >
                        <ShieldCheck className="h-3 w-3" /> Redacted
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-3 font-mono-code text-[10px]">
                    <span style={{ color: ev.compressed ? "var(--text-subtle)" : "var(--warning)" }}>
                      {ev.compressed ? "compressed" : "pending"}
                    </span>
                    <span style={{ color: "var(--text-muted)" }}>{relativeTime(ev.created_at)}</span>
                  </div>
                </button>
                {expanded && (
                  <div className="px-4 pb-3">
                    <pre
                      className="overflow-x-auto rounded-lg border p-3 font-mono-code text-[11px]"
                      style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
                    >
                      {JSON.stringify(ev.payload, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
