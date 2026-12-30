import { useEffect, useMemo, useState } from "react";
import { Layers, LayoutGrid, LogOut, Minus, Plus, RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { buildAtlasGraph, type AtlasSelection } from "../atlas/buildAtlasGraph";
import { AtlasInspector } from "../components/atlas/AtlasInspector";
import { RadialAtlas, type CameraState } from "../components/atlas/RadialAtlas";
import type { RoomDataController } from "../hooks/useRoomData";
import { useAuth } from "../store/auth";
import { usePreferences, type AtlasLayers, type AtlasMode } from "../store/preferences";

interface AtlasPageProps {
  roomData: RoomDataController;
  onOpenCustomize: () => void;
  onOpenPalette: () => void;
  highlightedNodeId?: string | null;
}

const MODE_OPTIONS: Array<{ id: AtlasMode; label: string }> = [
  { id: "modules", label: "Tasks & Modules" },
  { id: "agents", label: "Agents" },
  { id: "contracts", label: "Contracts" },
];

const LAYER_TOGGLES: Array<{ key: keyof AtlasLayers; label: string }> = [
  { key: "avatars", label: "Agent Avatars & TTL Rings" },
  { key: "moduleBars", label: "Task & Event Strips" },
  { key: "contractRing", label: "Curved Contract Ring" },
  { key: "conflictThreads", label: "Conflict Overlap Chords" },
  { key: "contractThreads", label: "Shared Contract Chords" },
  { key: "activityLines", label: "Agent Lineage Threads" },
  { key: "pulseAnimation", label: "Live Conflict Pulse" },
];

export function AtlasPage({
  roomData,
  onOpenCustomize,
  onOpenPalette,
  highlightedNodeId,
}: AtlasPageProps) {
  const { session, logout } = useAuth();
  const { prefs, setAtlasMode, updateAtlasLayers } = usePreferences();
  const navigate = useNavigate();

  const [camera, setCamera] = useState<CameraState>({ x: 0, y: 0, zoom: 1 });
  const [selection, setSelection] = useState<AtlasSelection | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);

  const graph = useMemo(() => {
    if (!roomData.data) return null;
    return buildAtlasGraph(roomData.data, prefs.atlasMode);
  }, [roomData.data, prefs.atlasMode]);

  // Press R to reset camera
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "r" || e.key === "R") {
        setCamera({ x: 0, y: 0, zoom: 1 });
      }
      if (e.key === "Escape") {
        setSelection(null);
        setLayersOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!graph || !roomData.data) {
    return (
      <div className="flex h-screen items-center justify-center" style={{ backgroundColor: "var(--bg)" }}>
        <div className="font-mono-code text-xs" style={{ color: "var(--text-muted)" }}>
          Loading Radial Command Atlas…
        </div>
      </div>
    );
  }

  const room = roomData.data.status.room;

  return (
    <div className="relative h-screen w-screen overflow-hidden" style={{ backgroundColor: "var(--bg)" }}>
      {/* Full-Bleed Interactive Radial Atlas */}
      <RadialAtlas
        graph={graph}
        layers={prefs.atlasLayers}
        camera={camera}
        onCameraChange={setCamera}
        onSelect={setSelection}
        highlightedId={highlightedNodeId}
      />

      {/* Top Floating Command Header (HexBrain-inspired symmetry) */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between px-5 py-3.5">
        {/* Left: Mode Switcher */}
        <div
          className="pointer-events-auto flex items-center gap-0.5 rounded-lg border p-1 backdrop-blur-md"
          style={{
            backgroundColor: "color-mix(in srgb, var(--surface-lowest) 78%, transparent)",
            borderColor: "var(--border)",
          }}
        >
          {MODE_OPTIONS.map((m) => {
            const active = prefs.atlasMode === m.id;
            return (
              <button
                key={m.id}
                onClick={() => setAtlasMode(m.id)}
                className="rounded-md px-3 py-1.5 text-xs font-medium transition"
                style={{
                  backgroundColor: active ? "var(--text)" : "transparent",
                  color: active ? "var(--bg)" : "var(--text-muted)",
                }}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        {/* Center: Wordmark + Live Room */}
        <div className="pointer-events-none hidden flex-col items-center md:flex">
          <div className="flex items-center gap-2">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: roomData.error ? "var(--conflict)" : "var(--success)" }}
            />
            <span
              className="font-display text-sm tracking-[0.22em] uppercase"
              style={{ color: "var(--text)" }}
            >
              Agentic Work Board
            </span>
          </div>
          <span className="font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
            {room.name} · {room.plan_tier}
            {session?.isDemo ? " · DEMO" : ""}
          </span>
        </div>

        {/* Right: Quick Controls */}
        <div className="pointer-events-auto flex items-center gap-1.5">
          <button
            onClick={onOpenPalette}
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium backdrop-blur-md transition hover:opacity-90"
            style={{
              backgroundColor: "color-mix(in srgb, var(--surface-lowest) 78%, transparent)",
              borderColor: "var(--border)",
              color: "var(--text)",
            }}
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Find</span>
            <kbd
              className="rounded border px-1 font-mono-code text-[10px]"
              style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
            >
              F
            </kbd>
          </button>

          <button
            onClick={onOpenCustomize}
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium backdrop-blur-md transition hover:opacity-90"
            style={{
              backgroundColor: "color-mix(in srgb, var(--surface-lowest) 78%, transparent)",
              borderColor: "var(--border)",
              color: "var(--text)",
            }}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Customize</span>
          </button>

          <button
            onClick={() => navigate("/overview")}
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium backdrop-blur-md transition hover:opacity-90"
            style={{
              backgroundColor: "var(--surface-low)",
              borderColor: "var(--border-strong)",
              color: "var(--text)",
            }}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Bento</span>
          </button>

          <button
            onClick={logout}
            title="Sign out"
            className="inline-flex items-center rounded-lg border p-1.5 backdrop-blur-md transition hover:opacity-80"
            style={{
              backgroundColor: "color-mix(in srgb, var(--surface-lowest) 78%, transparent)",
              borderColor: "var(--border)",
              color: "var(--text-muted)",
            }}
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Bottom-Left Editorial Summary & Quick Navigation */}
      {prefs.atlasLayers.digestOverlay && (
        <div className="pointer-events-auto fixed bottom-5 left-6 z-20 max-w-sm">
          <h1 className="font-display text-base leading-snug" style={{ color: "var(--text)" }}>
            Every agent lease, conflict, and edit mapped live.
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
            {graph.counts.activeSeats} active seat(s) across {graph.counts.clusters} cluster(s).
            Scroll to zoom, drag to pan, or click any strip, avatar, or conflict chord to inspect.
          </p>
          <nav className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs">
            {[
              { to: "/overview", label: "Overview" },
              { to: "/tasks", label: "Tasks & Leases" },
              { to: "/audit", label: "Audit Log" },
              { to: "/admin", label: "Tokens & Room" },
              { to: "/cli", label: "CLI Setup" },
            ].map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="underline decoration-current/30 underline-offset-4 transition hover:opacity-100"
                style={{ color: "var(--text-muted)" }}
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      )}

      {/* Bottom-Center Floating Camera & Layers Pill */}
      <div className="pointer-events-auto fixed bottom-5 left-1/2 z-30 -translate-x-1/2">
        {layersOpen && (
          <div
            className="mb-2 w-60 rounded-xl border p-3 backdrop-blur-xl"
            style={{
              backgroundColor: "color-mix(in srgb, var(--surface-low) 94%, transparent)",
              borderColor: "var(--border-strong)",
              boxShadow: "var(--shadow-drawer)",
            }}
          >
            <div className="mb-2 font-mono-code text-[10px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
              Atlas Ring Layers
            </div>
            <div className="space-y-1.5">
              {LAYER_TOGGLES.map((t) => (
                <label
                  key={t.key}
                  className="flex cursor-pointer items-center justify-between gap-2 text-xs"
                >
                  <span style={{ color: "var(--text)" }}>{t.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.atlasLayers[t.key])}
                    onChange={(e) => updateAtlasLayers({ [t.key]: e.target.checked })}
                    className="accent-[var(--accent)]"
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        <div
          className="flex items-center gap-1 rounded-full border px-2 py-1 backdrop-blur-md"
          style={{
            backgroundColor: "color-mix(in srgb, var(--surface-lowest) 82%, transparent)",
            borderColor: "var(--border-strong)",
          }}
        >
          <button
            onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.4, c.zoom / 1.2) }))}
            className="rounded-full p-1 transition hover:opacity-80"
            style={{ color: "var(--text-muted)" }}
            aria-label="Zoom out"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="w-11 text-center font-mono-code text-[11px]" style={{ color: "var(--text)" }}>
            {Math.round(camera.zoom * 100)}%
          </span>
          <button
            onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(4.0, c.zoom * 1.2) }))}
            className="rounded-full p-1 transition hover:opacity-80"
            style={{ color: "var(--text-muted)" }}
            aria-label="Zoom in"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <div className="mx-0.5 h-3.5 w-px" style={{ backgroundColor: "var(--border)" }} />
          <button
            onClick={() => setCamera({ x: 0, y: 0, zoom: 1 })}
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 font-mono-code text-[10px] transition hover:opacity-80"
            style={{ color: "var(--text-muted)" }}
            title="Reset view (R)"
          >
            <RotateCcw className="h-3 w-3" /> Fit
          </button>
          <button
            onClick={() => setLayersOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 font-mono-code text-[10px] transition"
            style={{
              backgroundColor: layersOpen ? "var(--accent-soft)" : "transparent",
              color: layersOpen ? "var(--accent)" : "var(--text-muted)",
            }}
          >
            <Layers className="h-3 w-3" /> Layers
          </button>
        </div>
      </div>

      {/* Bottom-Right Clickable Tabular Telemetry Counters */}
      <div className="pointer-events-auto fixed right-6 bottom-5 z-20 hidden text-right lg:block">
        <div className="flex items-end justify-end gap-4">
          {[
            { label: "events", value: String(graph.counts.events), to: "/audit", hot: false },
            {
              label:
                prefs.atlasMode === "agents"
                  ? "agents"
                  : prefs.atlasMode === "contracts"
                    ? "contracts"
                    : "modules",
              value: String(graph.counts.clusters),
              to: "/overview",
              hot: false,
            },
            { label: "tasks", value: String(graph.counts.tasks), to: "/tasks", hot: false },
            { label: "leases", value: String(graph.counts.leases), to: "/tasks", hot: false },
            {
              label: "conflicts",
              value: String(graph.counts.conflicts),
              to: "/tasks",
              hot: graph.counts.conflicts > 0,
            },
            {
              label: "seats",
              value: `${graph.counts.activeSeats}/${graph.counts.maxSeats}`,
              to: "/admin",
              hot: false,
            },
          ].map((stat) => (
            <button
              key={stat.label}
              onClick={() => navigate(stat.to)}
              className="group text-right transition hover:opacity-80"
            >
              <div className="font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
                {stat.label}
              </div>
              <div
                className="font-mono-code text-lg font-medium leading-tight"
                style={{ color: stat.hot ? "var(--conflict)" : "var(--text)" }}
              >
                {stat.value}
              </div>
            </button>
          ))}
        </div>
        <p className="mt-1.5 font-mono-code text-[10px]" style={{ color: "var(--text-subtle)" }}>
          Click any strip or chord to inspect live links.
        </p>
      </div>

      {/* Node / Strip / Conflict Inspector Drawer */}
      <AtlasInspector
        selection={selection}
        roomData={roomData}
        onClose={() => setSelection(null)}
      />
    </div>
  );
}
