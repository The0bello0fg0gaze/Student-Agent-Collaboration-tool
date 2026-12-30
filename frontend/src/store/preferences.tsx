import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type VisualPreset = "obsidian" | "cobalt" | "daylight";
export type AccentColor = "cobalt" | "emerald" | "cyan" | "violet" | "amber" | "rose";
export type LayoutDensity = "comfortable" | "compact";
export type AtlasMode = "modules" | "agents" | "contracts";
export type PollInterval = 5000 | 10000 | 30000 | 0;

export type WidgetId =
  | "digest"
  | "leases"
  | "blockers"
  | "seats"
  | "compression"
  | "activity"
  | "conflicts";

export interface WidgetConfig {
  id: WidgetId;
  title: string;
  visible: boolean;
  collapsed: boolean;
  span: 1 | 2;
}

export interface AtlasLayers {
  avatars: boolean;
  moduleBars: boolean;
  contractRing: boolean;
  conflictThreads: boolean;
  contractThreads: boolean;
  activityLines: boolean;
  digestOverlay: boolean;
  pulseAnimation: boolean;
  curvature: number; // 0.15 .. 0.95
  labelScale: number; // 0.85 .. 1.25
}

export interface SavedFilterView {
  id: string;
  name: string;
  repo: string | null;
  assignee: string | null;
  status: string | null;
  atlasMode: AtlasMode;
}

export interface PreferencesState {
  preset: VisualPreset;
  accent: AccentColor;
  density: LayoutDensity;
  pollInterval: PollInterval;
  atlasMode: AtlasMode;
  atlasLayers: AtlasLayers;
  widgets: WidgetConfig[];
  savedViews: SavedFilterView[];
  activeViewId: string;
}

export const DEFAULT_WIDGETS: WidgetConfig[] = [
  { id: "digest", title: "AI Room Digest", visible: true, collapsed: false, span: 2 },
  { id: "leases", title: "Active File & Contract Leases", visible: true, collapsed: false, span: 1 },
  { id: "blockers", title: "Open Blockers", visible: true, collapsed: false, span: 1 },
  { id: "seats", title: "Active Seats (Redis TTL)", visible: true, collapsed: false, span: 1 },
  { id: "compression", title: "Compression Pipeline", visible: true, collapsed: false, span: 1 },
  { id: "conflicts", title: "Conflict Radar", visible: true, collapsed: false, span: 1 },
  { id: "activity", title: "Recent Live Activity", visible: true, collapsed: false, span: 1 },
];

export const DEFAULT_SAVED_VIEWS: SavedFilterView[] = [
  { id: "default", name: "Default", repo: null, assignee: null, status: null, atlasMode: "modules" },
  { id: "blockers", name: "Focus: Blockers", repo: null, assignee: null, status: "blocked", atlasMode: "contracts" },
  { id: "api-repo", name: "Repo: app/api", repo: "app/api", assignee: null, status: null, atlasMode: "modules" },
  { id: "agents-view", name: "Agents Radar", repo: null, assignee: null, status: null, atlasMode: "agents" },
];

export const DEFAULT_PREFERENCES: PreferencesState = {
  preset: "obsidian",
  accent: "cobalt",
  density: "comfortable",
  pollInterval: 10000,
  atlasMode: "modules",
  atlasLayers: {
    avatars: true,
    moduleBars: true,
    contractRing: true,
    conflictThreads: true,
    contractThreads: true,
    activityLines: true,
    digestOverlay: true,
    pulseAnimation: true,
    curvature: 0.65,
    labelScale: 1,
  },
  widgets: DEFAULT_WIDGETS,
  savedViews: DEFAULT_SAVED_VIEWS,
  activeViewId: "default",
};

const STORAGE_KEY = "awb_preferences_v1";

function loadPreferences(): PreferencesState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<PreferencesState>;
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      atlasLayers: { ...DEFAULT_PREFERENCES.atlasLayers, ...(parsed.atlasLayers ?? {}) },
      widgets: Array.isArray(parsed.widgets) && parsed.widgets.length > 0 ? parsed.widgets : DEFAULT_WIDGETS,
      savedViews:
        Array.isArray(parsed.savedViews) && parsed.savedViews.length > 0
          ? parsed.savedViews
          : DEFAULT_SAVED_VIEWS,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

interface PreferencesContextValue {
  prefs: PreferencesState;
  setPreset: (preset: VisualPreset) => void;
  setAccent: (accent: AccentColor) => void;
  setDensity: (density: LayoutDensity) => void;
  setPollInterval: (interval: PollInterval) => void;
  setAtlasMode: (mode: AtlasMode) => void;
  updateAtlasLayers: (patch: Partial<AtlasLayers>) => void;
  setWidgets: (widgets: WidgetConfig[]) => void;
  toggleWidgetVisible: (id: WidgetId) => void;
  toggleWidgetCollapsed: (id: WidgetId) => void;
  toggleWidgetSpan: (id: WidgetId) => void;
  saveView: (name: string, patch: { repo: string | null; assignee: string | null; status: string | null; atlasMode: AtlasMode }) => void;
  selectView: (id: string) => void;
  deleteView: (id: string) => void;
  resetAll: () => void;
  exportJson: () => string;
  importJson: (jsonText: string) => boolean;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<PreferencesState>(() => loadPreferences());

  useEffect(() => {
    const el = document.documentElement;
    el.setAttribute("data-preset", prefs.preset);
    el.setAttribute("data-accent", prefs.accent);
    el.setAttribute("data-density", prefs.density);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota issues.
    }
  }, [prefs]);

  const value = useMemo<PreferencesContextValue>(
    () => ({
      prefs,
      setPreset: (preset) => setPrefs((p) => ({ ...p, preset })),
      setAccent: (accent) => setPrefs((p) => ({ ...p, accent })),
      setDensity: (density) => setPrefs((p) => ({ ...p, density })),
      setPollInterval: (pollInterval) => setPrefs((p) => ({ ...p, pollInterval })),
      setAtlasMode: (atlasMode) => setPrefs((p) => ({ ...p, atlasMode })),
      updateAtlasLayers: (patch) =>
        setPrefs((p) => ({ ...p, atlasLayers: { ...p.atlasLayers, ...patch } })),
      setWidgets: (widgets) => setPrefs((p) => ({ ...p, widgets })),
      toggleWidgetVisible: (id) =>
        setPrefs((p) => ({
          ...p,
          widgets: p.widgets.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w)),
        })),
      toggleWidgetCollapsed: (id) =>
        setPrefs((p) => ({
          ...p,
          widgets: p.widgets.map((w) => (w.id === id ? { ...w, collapsed: !w.collapsed } : w)),
        })),
      toggleWidgetSpan: (id) =>
        setPrefs((p) => ({
          ...p,
          widgets: p.widgets.map((w) => (w.id === id ? { ...w, span: w.span === 1 ? 2 : 1 } : w)),
        })),
      saveView: (name, patch) =>
        setPrefs((p) => {
          const id = `view-${Date.now()}`;
          const next: SavedFilterView = { id, name: name.trim() || "Custom View", ...patch };
          return { ...p, savedViews: [...p.savedViews, next], activeViewId: id };
        }),
      selectView: (id) =>
        setPrefs((p) => {
          const view = p.savedViews.find((v) => v.id === id);
          if (!view) return p;
          return { ...p, activeViewId: id, atlasMode: view.atlasMode };
        }),
      deleteView: (id) =>
        setPrefs((p) => {
          if (id === "default") return p;
          const remaining = p.savedViews.filter((v) => v.id !== id);
          return {
            ...p,
            savedViews: remaining.length > 0 ? remaining : DEFAULT_SAVED_VIEWS,
            activeViewId: p.activeViewId === id ? "default" : p.activeViewId,
          };
        }),
      resetAll: () => setPrefs(DEFAULT_PREFERENCES),
      exportJson: () => JSON.stringify(prefs, null, 2),
      importJson: (jsonText: string) => {
        try {
          const parsed = JSON.parse(jsonText) as Partial<PreferencesState>;
          if (!parsed || typeof parsed !== "object") return false;
          setPrefs({
            ...DEFAULT_PREFERENCES,
            ...parsed,
            atlasLayers: { ...DEFAULT_PREFERENCES.atlasLayers, ...(parsed.atlasLayers ?? {}) },
            widgets:
              Array.isArray(parsed.widgets) && parsed.widgets.length > 0
                ? parsed.widgets
                : DEFAULT_WIDGETS,
            savedViews:
              Array.isArray(parsed.savedViews) && parsed.savedViews.length > 0
                ? parsed.savedViews
                : DEFAULT_SAVED_VIEWS,
          });
          return true;
        } catch {
          return false;
        }
      },
    }),
    [prefs],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error("usePreferences must be used within PreferencesProvider");
  return ctx;
}
