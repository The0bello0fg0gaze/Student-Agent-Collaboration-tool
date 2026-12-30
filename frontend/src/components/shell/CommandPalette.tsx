import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Compass,
  KanbanSquare,
  KeyRound,
  LayoutGrid,
  Palette,
  Search,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import type { RoomDataController } from "../../hooks/useRoomData";
import { usePreferences } from "../../store/preferences";

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  sublabel?: string;
  icon: typeof Compass;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  roomData: RoomDataController;
  onOpenCustomize: () => void;
  onHighlightAtlasNode: (nodeId: string) => void;
}

export function CommandPalette({
  open,
  onClose,
  roomData,
  onOpenCustomize,
  onHighlightAtlasNode,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const { prefs, setPreset, setDensity } = usePreferences();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const nav: PaletteItem[] = [
      { id: "nav-atlas", group: "Navigate", label: "Radial Command Atlas", sublabel: "Main interactive chord map", icon: Compass, run: () => navigate("/") },
      { id: "nav-overview", group: "Navigate", label: "Bento Overview", sublabel: "Customizable widget grid", icon: LayoutGrid, run: () => navigate("/overview") },
      { id: "nav-tasks", group: "Navigate", label: "Tasks & Leases", sublabel: "Kanban, Table & Conflict Radar", icon: KanbanSquare, run: () => navigate("/tasks") },
      { id: "nav-audit", group: "Navigate", label: "Events Audit Log", sublabel: "Search redacted activity", icon: Activity, run: () => navigate("/audit") },
      { id: "nav-admin", group: "Navigate", label: "Tokens & Room Admin", sublabel: "Mint & revoke brd_live_* tokens", icon: KeyRound, run: () => navigate("/admin") },
      { id: "nav-cli", group: "Navigate", label: "CLI Setup", sublabel: "workboard init & hooks.json", icon: Terminal, run: () => navigate("/cli") },
    ];

    const actions: PaletteItem[] = [
      { id: "act-customize", group: "Actions", label: "Open Customize Drawer", sublabel: "Theme, accents, widgets, Atlas layers", icon: SlidersHorizontal, run: () => onOpenCustomize() },
      { id: "act-compress", group: "Actions", label: "Trigger Room Compression", sublabel: "Enqueue AI digest rollup", icon: Sparkles, run: () => void roomData.triggerCompress() },
      { id: "act-obsidian", group: "Theme", label: "Preset: Obsidian Atlas", sublabel: "Warm charcoal & bone hairlines", icon: Palette, run: () => setPreset("obsidian") },
      { id: "act-cobalt", group: "Theme", label: "Preset: Cobalt Console", sublabel: "Stitch DESIGN.md dark navy", icon: Palette, run: () => setPreset("cobalt") },
      { id: "act-daylight", group: "Theme", label: "Preset: Daylight", sublabel: "Crisp light mode", icon: Palette, run: () => setPreset("daylight") },
      { id: "act-density", group: "Theme", label: `Switch density to ${prefs.density === "comfortable" ? "Compact" : "Comfortable"}`, icon: LayoutGrid, run: () => setDensity(prefs.density === "comfortable" ? "compact" : "comfortable") },
    ];

    const taskItems: PaletteItem[] = (roomData.data?.tasks ?? []).map((t) => ({
      id: `task-${t.id}`,
      group: "Tasks",
      label: t.title,
      sublabel: `${t.status} · ${t.repo ?? "general"} · ${t.assignee ?? "unassigned"}`,
      icon: KanbanSquare,
      run: () => {
        onHighlightAtlasNode(`strip:task:${t.repo ?? "general"}:${t.id}`);
        navigate("/");
      },
    }));

    const agentItems: PaletteItem[] = (roomData.data?.status.active_seats ?? []).map((s) => ({
      id: `agent-${s.token_id}`,
      group: "Active Agents",
      label: s.member_name,
      sublabel: `${s.role} · ${s.ttl_seconds}s TTL`,
      icon: Activity,
      run: () => {
        onHighlightAtlasNode(`avatar:${s.member_name}`);
        navigate("/");
      },
    }));

    const all = [...nav, ...actions, ...taskItems, ...agentItems];
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        (i.sublabel ?? "").toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q),
    );
  }, [query, navigate, onOpenCustomize, roomData, setPreset, setDensity, prefs.density, onHighlightAtlasNode]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-4 pt-20 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border shadow-2xl"
        style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border-strong)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-2.5 border-b px-4 py-3"
          style={{ borderColor: "var(--border)" }}
        >
          <Search className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "Enter" && items[0]) {
                items[0].run();
                onClose();
              }
            }}
            placeholder="Jump to page, task, agent, contract, or action…"
            className="flex-1 bg-transparent text-sm outline-none"
            style={{ color: "var(--text)" }}
          />
          <button onClick={onClose} style={{ color: "var(--text-muted)" }}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="py-8 text-center font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
              No matching commands or room items.
            </div>
          ) : (
            items.slice(0, 24).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    item.run();
                    onClose();
                  }}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-[var(--surface)]"
                >
                  <Icon className="h-4 w-4 shrink-0" style={{ color: "var(--text-muted)" }} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium" style={{ color: "var(--text)" }}>
                      {item.label}
                    </div>
                    {item.sublabel && (
                      <div className="truncate font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
                        {item.sublabel}
                      </div>
                    )}
                  </div>
                  <span
                    className="rounded px-1.5 py-0.5 font-mono-code text-[9px] uppercase"
                    style={{ backgroundColor: "var(--surface)", color: "var(--text-subtle)" }}
                  >
                    {item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
