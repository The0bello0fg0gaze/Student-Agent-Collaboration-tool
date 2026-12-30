import { useState } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Download, Eye, EyeOff, GripVertical, RotateCcw, Trash2, Upload, X } from "lucide-react";
import {
  usePreferences,
  type AccentColor,
  type AtlasLayers,
  type PollInterval,
  type VisualPreset,
  type WidgetConfig,
} from "../../store/preferences";

const PRESETS: Array<{ id: VisualPreset; name: string; swatch: string; desc: string }> = [
  { id: "obsidian", name: "Obsidian Atlas", swatch: "#141210", desc: "Warm HexBrain-style" },
  { id: "cobalt", name: "Cobalt Console", swatch: "#11131B", desc: "Stitch DESIGN.md" },
  { id: "daylight", name: "Daylight", swatch: "#FAF8FF", desc: "Crisp light mode" },
];

const ACCENTS: Array<{ id: AccentColor; hex: string }> = [
  { id: "cobalt", hex: "#3B82F6" },
  { id: "emerald", hex: "#10B981" },
  { id: "cyan", hex: "#06B6D4" },
  { id: "violet", hex: "#8B5CF6" },
  { id: "amber", hex: "#F59E0B" },
  { id: "rose", hex: "#F43F5E" },
];

const ATLAS_TOGGLES: Array<{ key: keyof AtlasLayers; label: string }> = [
  { key: "avatars", label: "Agent Avatars & TTL Arcs" },
  { key: "moduleBars", label: "Task & Event Strips" },
  { key: "contractRing", label: "Curved Contract Ring" },
  { key: "conflictThreads", label: "Conflict Overlap Chords" },
  { key: "contractThreads", label: "Shared Contract Chords" },
  { key: "activityLines", label: "Agent Lineage Lines" },
  { key: "digestOverlay", label: "Bottom-Left Digest Overlay" },
  { key: "pulseAnimation", label: "Pulse Conflict Halos" },
];

function SortableWidgetRow({
  widget,
  onToggle,
}: {
  widget: WidgetConfig;
  onToggle: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id: widget.id });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        backgroundColor: "var(--surface)",
        borderColor: "var(--border)",
      }}
      className="flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs"
    >
      <div className="flex items-center gap-2">
        <button
          {...attributes}
          {...listeners}
          className="cursor-grab touch-none"
          style={{ color: "var(--text-subtle)" }}
          aria-label={`Drag ${widget.title}`}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        <span style={{ color: widget.visible ? "var(--text)" : "var(--text-subtle)" }}>
          {widget.title}
        </span>
      </div>
      <button onClick={onToggle} style={{ color: widget.visible ? "var(--accent)" : "var(--text-subtle)" }}>
        {widget.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

interface CustomizeDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function CustomizeDrawer({ open, onClose }: CustomizeDrawerProps) {
  const {
    prefs,
    setPreset,
    setAccent,
    setDensity,
    setPollInterval,
    updateAtlasLayers,
    setWidgets,
    toggleWidgetVisible,
    saveView,
    selectView,
    deleteView,
    resetAll,
    exportJson,
    importJson,
  } = usePreferences();

  const [newViewName, setNewViewName] = useState("");
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  if (!open) return null;

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = prefs.widgets.findIndex((w) => w.id === active.id);
    const newIndex = prefs.widgets.findIndex((w) => w.id === over.id);
    if (oldIndex !== -1 && newIndex !== -1) {
      setWidgets(arrayMove(prefs.widgets, oldIndex, newIndex));
    }
  };

  const handleExport = () => {
    const blob = new Blob([exportJson()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "workboard-layout.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (file?: File) => {
    if (!file) return;
    const text = await file.text();
    const ok = importJson(text);
    setImportStatus(ok ? "Imported layout preset!" : "Invalid layout JSON.");
    window.setTimeout(() => setImportStatus(null), 2500);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]" onClick={onClose}>
      <aside
        className="flex h-full w-[380px] max-w-[100vw] flex-col border-l"
        style={{
          backgroundColor: "var(--surface-low)",
          borderColor: "var(--border-strong)",
          boxShadow: "var(--shadow-drawer)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: "var(--border)" }}
        >
          <div>
            <h2 className="font-display text-lg">Customize Dashboard</h2>
            <p className="font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
              Saved locally per developer
            </p>
          </div>
          <button onClick={onClose} style={{ color: "var(--text-muted)" }} aria-label="Close customize drawer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5 text-xs">
          {/* 1. Visual Preset */}
          <section>
            <div className="mb-2 font-mono-code text-[10px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
              Visual Preset
            </div>
            <div className="grid grid-cols-3 gap-2">
              {PRESETS.map((p) => {
                const active = prefs.preset === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => setPreset(p.id)}
                    className="rounded-lg border p-2 text-left transition"
                    style={{
                      borderColor: active ? "var(--accent)" : "var(--border)",
                      backgroundColor: active ? "var(--accent-soft)" : "var(--surface)",
                    }}
                  >
                    <div
                      className="mb-1.5 h-5 w-full rounded border"
                      style={{ backgroundColor: p.swatch, borderColor: "var(--border-strong)" }}
                    />
                    <div className="font-semibold leading-tight">{p.name}</div>
                    <div className="mt-0.5 text-[10px]" style={{ color: "var(--text-muted)" }}>
                      {p.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. Accent Color */}
          <section>
            <div className="mb-2 font-mono-code text-[10px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
              Accent Swatch
            </div>
            <div className="flex items-center gap-2.5">
              {ACCENTS.map((a) => {
                const active = prefs.accent === a.id;
                return (
                  <button
                    key={a.id}
                    onClick={() => setAccent(a.id)}
                    title={a.id}
                    className="h-7 w-7 rounded-full border-2 transition"
                    style={{
                      backgroundColor: a.hex,
                      borderColor: active ? "var(--text)" : "transparent",
                      transform: active ? "scale(1.12)" : "scale(1)",
                    }}
                  />
                );
              })}
            </div>
          </section>

          {/* 3. Layout Density & Polling */}
          <section className="grid grid-cols-2 gap-3">
            <div>
              <div className="mb-2 font-mono-code text-[10px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
                Density
              </div>
              <div className="flex rounded-lg border p-0.5" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface)" }}>
                {(["comfortable", "compact"] as const).map((d) => (
                  <button
                    key={d}
                    onClick={() => setDensity(d)}
                    className="flex-1 rounded-md py-1.5 text-[11px] font-medium capitalize"
                    style={{
                      backgroundColor: prefs.density === d ? "var(--accent)" : "transparent",
                      color: prefs.density === d ? "var(--accent-contrast)" : "var(--text-muted)",
                    }}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-2 font-mono-code text-[10px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
                Data Refresh
              </div>
              <select
                value={prefs.pollInterval}
                onChange={(e) => setPollInterval(Number(e.target.value) as PollInterval)}
                className="w-full rounded-lg border px-2.5 py-1.5 font-mono-code text-[11px] outline-none"
                style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
              >
                <option value={5000}>Every 5s</option>
                <option value={10000}>Every 10s</option>
                <option value={30000}>Every 30s</option>
                <option value={0}>Manual only</option>
              </select>
            </div>
          </section>

          {/* 4. Radial Atlas Layer Controls */}
          <section>
            <div className="mb-2 font-mono-code text-[10px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
              Radial Atlas Layers
            </div>
            <div className="space-y-1.5 rounded-xl border p-3" style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}>
              {ATLAS_TOGGLES.map((t) => (
                <label key={t.key} className="flex cursor-pointer items-center justify-between py-0.5">
                  <span>{t.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.atlasLayers[t.key])}
                    onChange={(e) => updateAtlasLayers({ [t.key]: e.target.checked })}
                    className="accent-[var(--accent)]"
                  />
                </label>
              ))}
              <div className="pt-2">
                <div className="mb-1 flex justify-between font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
                  <span>Chord Curvature</span>
                  <span>{Math.round(prefs.atlasLayers.curvature * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.15}
                  max={0.95}
                  step={0.05}
                  value={prefs.atlasLayers.curvature}
                  onChange={(e) => updateAtlasLayers({ curvature: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </div>
              <div className="pt-1">
                <div className="mb-1 flex justify-between font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
                  <span>Label Scale</span>
                  <span>{Math.round(prefs.atlasLayers.labelScale * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.85}
                  max={1.25}
                  step={0.05}
                  value={prefs.atlasLayers.labelScale}
                  onChange={(e) => updateAtlasLayers({ labelScale: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </div>
            </div>
          </section>

          {/* 5. Bento Widgets Drag Order & Visibility */}
          <section>
            <div className="mb-2 font-mono-code text-[10px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
              Bento Widgets Order & Visibility
            </div>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={prefs.widgets.map((w) => w.id)} strategy={verticalListSortingStrategy}>
                <div className="space-y-1.5">
                  {prefs.widgets.map((w) => (
                    <SortableWidgetRow
                      key={w.id}
                      widget={w}
                      onToggle={() => toggleWidgetVisible(w.id)}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          </section>

          {/* 6. Saved Views */}
          <section>
            <div className="mb-2 font-mono-code text-[10px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
              Saved Views
            </div>
            <div className="space-y-1.5">
              {prefs.savedViews.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between rounded-lg border px-2.5 py-1.5"
                  style={{
                    borderColor: prefs.activeViewId === v.id ? "var(--accent)" : "var(--border)",
                    backgroundColor: prefs.activeViewId === v.id ? "var(--accent-soft)" : "var(--surface)",
                  }}
                >
                  <button onClick={() => selectView(v.id)} className="flex-1 text-left font-medium">
                    {v.name}
                  </button>
                  {v.id !== "default" && (
                    <button onClick={() => deleteView(v.id)} style={{ color: "var(--text-subtle)" }}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-1.5">
              <input
                value={newViewName}
                onChange={(e) => setNewViewName(e.target.value)}
                placeholder="New preset name…"
                className="flex-1 rounded-lg border px-2.5 py-1.5 outline-none"
                style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
              />
              <button
                onClick={() => {
                  if (!newViewName.trim()) return;
                  saveView(newViewName, {
                    repo: null,
                    assignee: null,
                    status: null,
                    atlasMode: prefs.atlasMode,
                  });
                  setNewViewName("");
                }}
                className="rounded-lg px-3 py-1.5 font-medium"
                style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
              >
                Save
              </button>
            </div>
          </section>
        </div>

        {/* Footer Actions: Export, Import, Reset */}
        <div
          className="space-y-2 border-t p-4"
          style={{ borderColor: "var(--border)" }}
        >
          {importStatus && (
            <div className="font-mono-code text-[11px]" style={{ color: "var(--success)" }}>
              {importStatus}
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={handleExport}
              className="inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium"
              style={{ borderColor: "var(--border)", color: "var(--text)" }}
            >
              <Download className="h-3 w-3" /> Export
            </button>
            <label
              className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium"
              style={{ borderColor: "var(--border)", color: "var(--text)" }}
            >
              <Upload className="h-3 w-3" /> Import
              <input
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => void handleImport(e.target.files?.[0])}
              />
            </label>
            <button
              onClick={resetAll}
              className="inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium"
              style={{ borderColor: "var(--conflict)", color: "var(--conflict)" }}
            >
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
