import { useMemo, useState, type FormEvent } from "react";
import { AlertTriangle, Columns3, Plus, Table2, Trash2, X } from "lucide-react";
import type { RoomDataController } from "../hooks/useRoomData";
import { useAuth } from "../store/auth";
import type { TaskStatus } from "../types/api";
import { minutesRemaining } from "../utils/format";

const COLUMNS: Array<{ id: TaskStatus; label: string }> = [
  { id: "todo", label: "Todo" },
  { id: "claimed", label: "Claimed" },
  { id: "in_review", label: "In Review" },
  { id: "blocked", label: "Blocked" },
  { id: "done", label: "Done" },
];

export function TasksPage({ roomData }: { roomData: RoomDataController }) {
  const { session } = useAuth();
  const isOwner = session?.me.role === "owner";
  const [viewMode, setViewMode] = useState<"board" | "table">("board");
  const [repoFilter, setRepoFilter] = useState<string>("all");
  const [onlyMine, setOnlyMine] = useState(false);
  const [radarOpen, setRadarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1400 : true,
  );
  const [modalOpen, setModalOpen] = useState(false);

  const [newTitle, setNewTitle] = useState("");
  const [newRepo, setNewRepo] = useState("app/api");
  const [newBranch, setNewBranch] = useState("main");
  const [newContracts, setNewContracts] = useState("");
  const [newSummary, setNewSummary] = useState("");

  const bundle = roomData.data;
  const repos = useMemo(() => {
    const s = new Set<string>();
    for (const t of bundle?.tasks ?? []) if (t.repo) s.add(t.repo);
    return Array.from(s).sort();
  }, [bundle]);

  const filteredTasks = useMemo(() => {
    return (bundle?.tasks ?? []).filter((t) => {
      if (repoFilter !== "all" && t.repo !== repoFilter) return false;
      if (onlyMine && t.assignee !== session?.me.member_name) return false;
      return true;
    });
  }, [bundle, repoFilter, onlyMine, session?.me.member_name]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await roomData.createTask({
      title: newTitle.trim(),
      repo: newRepo.trim() || undefined,
      branch: newBranch.trim() || undefined,
      assignee: session?.me.member_name,
      contracts: newContracts
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean),
      summary: newSummary.trim(),
    });
    setNewTitle("");
    setNewContracts("");
    setNewSummary("");
    setModalOpen(false);
  };

  if (!bundle) return null;

  return (
    <div className="flex h-full flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setRepoFilter("all")}
            className="rounded-lg border px-2.5 py-1 text-xs font-medium"
            style={{
              borderColor: repoFilter === "all" ? "var(--accent)" : "var(--border)",
              backgroundColor: repoFilter === "all" ? "var(--accent-soft)" : "var(--surface-low)",
            }}
          >
            All Repos
          </button>
          {repos.map((r) => (
            <button
              key={r}
              onClick={() => setRepoFilter(r)}
              className="rounded-lg border px-2.5 py-1 font-mono-code text-[11px]"
              style={{
                borderColor: repoFilter === r ? "var(--accent)" : "var(--border)",
                backgroundColor: repoFilter === r ? "var(--accent-soft)" : "var(--surface-low)",
              }}
            >
              {r}
            </button>
          ))}
          <button
            onClick={() => setOnlyMine((v) => !v)}
            className="rounded-lg border px-2.5 py-1 text-xs"
            style={{
              borderColor: onlyMine ? "var(--accent)" : "var(--border)",
              backgroundColor: onlyMine ? "var(--accent-soft)" : "var(--surface-low)",
            }}
          >
            My Tasks
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border p-0.5" style={{ borderColor: "var(--border)", backgroundColor: "var(--surface-low)" }}>
            <button
              onClick={() => setViewMode("board")}
              className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs"
              style={{
                backgroundColor: viewMode === "board" ? "var(--accent)" : "transparent",
                color: viewMode === "board" ? "var(--accent-contrast)" : "var(--text-muted)",
              }}
            >
              <Columns3 className="h-3.5 w-3.5" /> Board
            </button>
            <button
              onClick={() => setViewMode("table")}
              className="inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs"
              style={{
                backgroundColor: viewMode === "table" ? "var(--accent)" : "transparent",
                color: viewMode === "table" ? "var(--accent-contrast)" : "var(--text-muted)",
              }}
            >
              <Table2 className="h-3.5 w-3.5" /> Table
            </button>
          </div>
          <button
            onClick={() => setRadarOpen((o) => !o)}
            className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs"
            style={{
              borderColor: bundle.conflicts.length > 0 ? "var(--conflict)" : "var(--border)",
              color: bundle.conflicts.length > 0 ? "var(--conflict)" : "var(--text-muted)",
            }}
          >
            <AlertTriangle className="h-3.5 w-3.5" /> Radar ({bundle.conflicts.length})
          </button>
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
          >
            <Plus className="h-3.5 w-3.5" /> New Task
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        {/* Main Board or Table */}
        <div className="min-w-0 flex-1 overflow-x-auto">
          {viewMode === "board" ? (
            <div className="grid min-w-[780px] grid-cols-5 gap-2.5">
              {COLUMNS.map((col) => {
                const colTasks = filteredTasks.filter((t) => t.status === col.id);
                return (
                  <div
                    key={col.id}
                    className="flex flex-col rounded-xl border p-2.5"
                    style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}
                  >
                    <div className="mb-2.5 flex items-center justify-between px-1">
                      <span className="font-mono-code text-[11px] font-semibold uppercase" style={{ color: col.id === "blocked" ? "var(--conflict)" : "var(--text-muted)" }}>
                        {col.label}
                      </span>
                      <span className="font-mono-code text-[11px]" style={{ color: "var(--text-subtle)" }}>
                        {colTasks.length}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {colTasks.map((t) => (
                        <div
                          key={t.id}
                          className="rounded-lg border p-2.5 text-xs"
                          style={{
                            backgroundColor: "var(--surface)",
                            borderColor: col.id === "blocked" ? "var(--conflict)" : "var(--border)",
                          }}
                        >
                          <div className="font-medium leading-snug">{t.title}</div>
                          <div className="mt-1.5 flex flex-wrap gap-1 font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
                            <span>{t.repo ?? "general"}</span>
                            {t.assignee && <span>· {t.assignee}</span>}
                          </div>
                          {t.contracts.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {t.contracts.map((c) => (
                                <span
                                  key={c}
                                  className="rounded px-1.5 py-0.5 font-mono-code text-[10px]"
                                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
                                >
                                  {c}
                                </span>
                              ))}
                            </div>
                          )}
                          {t.active_lease && (
                            <div className="mt-2 font-mono-code text-[10px]" style={{ color: "var(--success)" }}>
                              Lease: {t.active_lease.owner} ({minutesRemaining(t.active_lease.expires_at)}m)
                            </div>
                          )}
                          <div className="mt-2 flex items-center justify-between gap-1 border-t pt-1.5" style={{ borderColor: "var(--border)" }}>
                            <select
                              value={t.status}
                              onChange={(e) => void roomData.updateTask(t.id, { status: e.target.value as TaskStatus })}
                              className="bg-transparent font-mono-code text-[10px] outline-none"
                              style={{ color: "var(--text-muted)" }}
                            >
                              {COLUMNS.map((c) => (
                                <option key={c.id} value={c.id} style={{ backgroundColor: "var(--surface-low)", color: "var(--text)" }}>
                                  {c.label}
                                </option>
                              ))}
                            </select>
                            {isOwner && (
                              <button onClick={() => void roomData.deleteTask(t.id)} style={{ color: "var(--text-subtle)" }}>
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border" style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}>
              <table className="w-full text-left text-xs">
                <thead className="border-b font-mono-code text-[10px] uppercase" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
                  <tr>
                    <th className="px-4 py-2.5">Task</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Repo / Branch</th>
                    <th className="px-4 py-2.5">Assignee</th>
                    <th className="px-4 py-2.5">Contracts</th>
                    <th className="px-4 py-2.5">Lease</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTasks.map((t) => (
                    <tr key={t.id} className="border-b last:border-b-0" style={{ borderColor: "var(--border)" }}>
                      <td className="px-4 py-2.5 font-medium">{t.title}</td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <select
                          value={t.status}
                          onChange={(e) => void roomData.updateTask(t.id, { status: e.target.value as TaskStatus })}
                          className="rounded border px-2 py-0.5 font-mono-code text-[11px] outline-none"
                          style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
                        >
                          {COLUMNS.map((c) => (
                            <option key={c.id} value={c.id}>{c.label}</option>
                          ))}
                        </select>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {t.repo ?? "general"} · {t.branch ?? "main"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">{t.assignee ?? "—"}</td>
                      <td className="px-4 py-2.5 font-mono-code text-[10px]">{t.contracts.join(", ") || "—"}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono-code text-[11px]">
                        {t.active_lease ? `${t.active_lease.owner} (${minutesRemaining(t.active_lease.expires_at)}m)` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Collapsible Conflict Radar */}
        {radarOpen && (
          <aside
            className="hidden w-[290px] shrink-0 flex-col rounded-xl border p-3.5 xl:flex"
            style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-sm">Conflict Radar</h2>
              <button onClick={() => setRadarOpen(false)} style={{ color: "var(--text-muted)" }}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-2.5 overflow-y-auto">
              {bundle.conflicts.length === 0 ? (
                <p className="text-xs" style={{ color: "var(--success)" }}>
                  All active leases are clean and non-overlapping.
                </p>
              ) : (
                bundle.conflicts.map((c, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border p-2.5 text-xs"
                    style={{
                      backgroundColor: "var(--surface)",
                      borderColor: c.overlapping_paths.length ? "var(--conflict)" : "var(--border-strong)",
                    }}
                  >
                    <div className="font-semibold">
                      {c.owner_a} ⇄ {c.owner_b}
                    </div>
                    {c.overlapping_paths.map((p, i) => (
                      <div key={i} className="mt-1 font-mono-code text-[10px]" style={{ color: "var(--conflict)" }}>
                        {p.requested} ↔ {p.existing}
                      </div>
                    ))}
                    {c.overlapping_contracts.length > 0 && (
                      <div className="mt-1 font-mono-code text-[10px]" style={{ color: "var(--accent)" }}>
                        Contracts: {c.overlapping_contracts.join(", ")}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </aside>
        )}
      </div>

      {/* New Task Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm" onClick={() => setModalOpen(false)}>
          <form
            onSubmit={(e) => void handleCreate(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3.5 rounded-2xl border p-5"
            style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border-strong)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg">Create Task</h2>
              <button type="button" onClick={() => setModalOpen(false)} style={{ color: "var(--text-muted)" }}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Task title…"
              className="w-full rounded-lg border px-3 py-2 text-xs outline-none"
              style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                value={newRepo}
                onChange={(e) => setNewRepo(e.target.value)}
                placeholder="Repo / module"
                className="rounded-lg border px-3 py-2 font-mono-code text-xs outline-none"
                style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
              />
              <input
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
                placeholder="Branch"
                className="rounded-lg border px-3 py-2 font-mono-code text-xs outline-none"
                style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
              />
            </div>
            <input
              value={newContracts}
              onChange={(e) => setNewContracts(e.target.value)}
              placeholder="Contracts (comma-separated, e.g. AuthAPI:v2)"
              className="w-full rounded-lg border px-3 py-2 font-mono-code text-xs outline-none"
              style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
            />
            <textarea
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
              rows={3}
              placeholder="Short context summary (secrets auto-redacted)…"
              className="w-full rounded-lg border px-3 py-2 text-xs outline-none"
              style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
            />
            <button
              type="submit"
              className="w-full rounded-lg py-2 text-xs font-semibold"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
            >
              Create Task
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
