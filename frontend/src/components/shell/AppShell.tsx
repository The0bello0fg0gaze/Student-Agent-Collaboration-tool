import type { ReactNode } from "react";
import {
  Activity,
  Compass,
  KanbanSquare,
  KeyRound,
  LayoutGrid,
  LogOut,
  Pause,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Terminal,
} from "lucide-react";
import { NavLink } from "react-router-dom";
import type { RoomDataController } from "../../hooks/useRoomData";
import { useAuth } from "../../store/auth";
import { usePreferences } from "../../store/preferences";
import { cn, initials } from "../../utils/format";

interface AppShellProps {
  title: string;
  subtitle?: string;
  roomData: RoomDataController;
  onOpenCustomize: () => void;
  onOpenPalette: () => void;
  children: ReactNode;
}

const NAV_ITEMS = [
  { to: "/", label: "Radial Atlas", icon: Compass, badge: "MAIN" },
  { to: "/overview", label: "Bento Overview", icon: LayoutGrid },
  { to: "/tasks", label: "Tasks & Leases", icon: KanbanSquare },
  { to: "/audit", label: "Audit Log", icon: Activity },
  { to: "/admin", label: "Tokens & Room", icon: KeyRound },
  { to: "/cli", label: "CLI Setup", icon: Terminal },
];

export function AppShell({
  title,
  subtitle,
  roomData,
  onOpenCustomize,
  onOpenPalette,
  children,
}: AppShellProps) {
  const { session, logout } = useAuth();
  const { prefs, setDensity } = usePreferences();

  const room = roomData.data?.status.room;

  return (
    <div className="flex h-screen overflow-hidden" style={{ backgroundColor: "var(--bg)", color: "var(--text)" }}>
      {/* Slim Left Sidebar (240px per Stitch DESIGN.md) */}
      <aside
        className="hidden w-[240px] shrink-0 flex-col border-r md:flex"
        style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
      >
        <div className="flex h-14 items-center gap-2.5 border-b px-4" style={{ borderColor: "var(--border)" }}>
          <div
            className="flex h-7 w-7 items-center justify-center rounded-lg font-mono-code text-xs font-bold"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
          >
            AW
          </div>
          <div className="min-w-0">
            <div className="truncate font-display text-sm tracking-wide">Agentic Board</div>
            <div className="truncate font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
              {room?.name ?? "connecting…"}
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                className={({ isActive }) =>
                  cn(
                    "flex items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition",
                    !isActive && "hover:opacity-90",
                  )
                }
                style={({ isActive }) => ({
                  backgroundColor: isActive ? "var(--accent-soft)" : "transparent",
                  color: isActive ? "var(--accent)" : "var(--text-muted)",
                })}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.badge && (
                  <span
                    className="rounded px-1.5 py-0.5 font-mono-code text-[9px]"
                    style={{ backgroundColor: "var(--surface)", color: "var(--text-muted)" }}
                  >
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Bottom Room / Member Card */}
        <div className="border-t p-3" style={{ borderColor: "var(--border)" }}>
          <div
            className="rounded-lg border p-2.5"
            style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}
          >
            <div className="flex items-center gap-2.5">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono-code text-[11px] font-semibold"
                style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
              >
                {initials(session?.me.member_name ?? "?")}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold">{session?.me.member_name}</div>
                <div className="truncate font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
                  {session?.me.role} · {session?.me.plan_tier}
                  {session?.isDemo ? " · demo" : ""}
                </div>
              </div>
            </div>
            <button
              onClick={logout}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-md border py-1.5 text-[11px] font-medium transition hover:opacity-80"
              style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
            >
              <LogOut className="h-3 w-3" /> Disconnect
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Command Bar (56px) */}
        <header
          className="flex h-14 shrink-0 items-center justify-between gap-3 border-b px-5"
          style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
        >
          <div className="min-w-0">
            <h1 className="truncate font-display text-lg leading-tight">{title}</h1>
            {subtitle && (
              <p className="truncate font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
                {subtitle}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Live Sync Indicator */}
            <div
              className="hidden items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono-code text-[11px] lg:flex"
              style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}
            >
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor: roomData.error
                    ? "var(--conflict)"
                    : roomData.paused
                      ? "var(--warning)"
                      : "var(--success)",
                }}
              />
              <span style={{ color: "var(--text-muted)" }}>
                {session?.isDemo
                  ? "Sandbox"
                  : roomData.paused
                    ? "Paused"
                    : prefs.pollInterval === 0
                      ? "Manual"
                      : `${prefs.pollInterval / 1000}s`}
              </span>
              <button
                onClick={() => roomData.setPaused(!roomData.paused)}
                className="ml-0.5 rounded p-0.5 hover:opacity-80"
                title={roomData.paused ? "Resume auto-sync" : "Pause auto-sync"}
              >
                {roomData.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              </button>
              <button
                onClick={() => void roomData.refresh()}
                className="rounded p-0.5 hover:opacity-80"
                title="Refresh now"
              >
                <RefreshCw className={cn("h-3 w-3", roomData.refreshing && "animate-spin")} />
              </button>
            </div>

            {/* Density Quick Toggle */}
            <button
              onClick={() => setDensity(prefs.density === "comfortable" ? "compact" : "comfortable")}
              className="hidden rounded-lg border px-2.5 py-1.5 font-mono-code text-[11px] transition hover:opacity-85 sm:block"
              style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}
            >
              {prefs.density === "comfortable" ? "Comfortable" : "Compact"}
            </button>

            {/* Command Palette */}
            <button
              onClick={onOpenPalette}
              className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition hover:opacity-85"
              style={{
                backgroundColor: "var(--surface-low)",
                borderColor: "var(--border)",
                color: "var(--text-muted)",
              }}
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="rounded border px-1 font-mono-code text-[10px]" style={{ borderColor: "var(--border)" }}>
                ⌘K
              </kbd>
            </button>

            {/* Customize */}
            <button
              onClick={onOpenCustomize}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition hover:opacity-90"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Customize</span>
            </button>
          </div>
        </header>

        {/* Optional Error Banner */}
        {roomData.error && (
          <div
            className="border-b px-5 py-2 font-mono-code text-xs"
            style={{ backgroundColor: "var(--conflict-soft)", borderColor: "var(--conflict)", color: "var(--conflict)" }}
          >
            Sync warning: {roomData.error}
          </div>
        )}

        {/* Scrollable Workspace Body */}
        <main
          className="flex-1 overflow-y-auto"
          style={{ padding: "var(--pad-page)" }}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
