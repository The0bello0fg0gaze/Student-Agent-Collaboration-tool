import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { CustomizeDrawer } from "./components/customize/CustomizeDrawer";
import { AppShell } from "./components/shell/AppShell";
import { CommandPalette } from "./components/shell/CommandPalette";
import { SeatLimitBanner } from "./components/shell/SeatLimitBanner";
import { useRoomData } from "./hooks/useRoomData";
import { AdminPage } from "./pages/AdminPage";
import { AtlasPage } from "./pages/AtlasPage";
import { AuditPage } from "./pages/AuditPage";
import { AuthPage } from "./pages/AuthPage";
import { CliSetupPage } from "./pages/CliSetupPage";
import { OverviewPage } from "./pages/OverviewPage";
import { TasksPage } from "./pages/TasksPage";
import { AuthProvider, useAuth } from "./store/auth";
import { PreferencesProvider } from "./store/preferences";

function Workspace() {
  const { session, seatLimitError, logout } = useAuth();
  const roomData = useRoomData();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (!typing && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!session) {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  if (seatLimitError) {
    return (
      <SeatLimitBanner
        error={seatLimitError}
        onRetry={() => void roomData.refresh()}
        onSignOut={logout}
      />
    );
  }

  return (
    <>
      <Routes>
        <Route
          path="/"
          element={
            <AtlasPage
              roomData={roomData}
              onOpenCustomize={() => setCustomizeOpen(true)}
              onOpenPalette={() => setPaletteOpen(true)}
              highlightedNodeId={highlightedNodeId}
            />
          }
        />
        <Route
          path="/overview"
          element={
            <AppShell
              title="Bento Overview"
              subtitle="Drag handles to reorder · Customize for themes, density & views"
              roomData={roomData}
              onOpenCustomize={() => setCustomizeOpen(true)}
              onOpenPalette={() => setPaletteOpen(true)}
            >
              <OverviewPage roomData={roomData} />
            </AppShell>
          }
        />
        <Route
          path="/tasks"
          element={
            <AppShell
              title="Tasks & Leases"
              subtitle="Kanban / Table workspace with live Conflict Radar"
              roomData={roomData}
              onOpenCustomize={() => setCustomizeOpen(true)}
              onOpenPalette={() => setPaletteOpen(true)}
            >
              <TasksPage roomData={roomData} />
            </AppShell>
          }
        />
        <Route
          path="/audit"
          element={
            <AppShell
              title="Events Audit Log"
              subtitle="Searchable, secret-redacted multi-agent event timeline"
              roomData={roomData}
              onOpenCustomize={() => setCustomizeOpen(true)}
              onOpenPalette={() => setPaletteOpen(true)}
            >
              <AuditPage roomData={roomData} />
            </AppShell>
          }
        />
        <Route
          path="/admin"
          element={
            <AppShell
              title="Tokens & Room Admin"
              subtitle="Mint one-time brd_live_* tokens and release Redis seats"
              roomData={roomData}
              onOpenCustomize={() => setCustomizeOpen(true)}
              onOpenPalette={() => setPaletteOpen(true)}
            >
              <AdminPage roomData={roomData} />
            </AppShell>
          }
        />
        <Route
          path="/cli"
          element={
            <AppShell
              title="Antigravity CLI Setup"
              subtitle="Connect your local hooks.json & MCP client in 4 commands"
              roomData={roomData}
              onOpenCustomize={() => setCustomizeOpen(true)}
              onOpenPalette={() => setPaletteOpen(true)}
            >
              <CliSetupPage />
            </AppShell>
          }
        />
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      <CustomizeDrawer open={customizeOpen} onClose={() => setCustomizeOpen(false)} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        roomData={roomData}
        onOpenCustomize={() => setCustomizeOpen(true)}
        onHighlightAtlasNode={(id) => setHighlightedNodeId(id)}
      />
    </>
  );
}

export default function App() {
  return (
    <PreferencesProvider>
      <AuthProvider>
        <BrowserRouter>
          <Workspace />
        </BrowserRouter>
      </AuthProvider>
    </PreferencesProvider>
  );
}
