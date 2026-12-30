import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { createDemoBundle } from "../api/demoData";
import { useAuth } from "../store/auth";
import { usePreferences } from "../store/preferences";
import type {
  CreateTokenResponse,
  RoomDataBundle,
  TaskOut,
  TaskStatus,
  TokenRole,
} from "../types/api";

export interface RoomDataController {
  data: RoomDataBundle | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  paused: boolean;
  setPaused: (v: boolean) => void;
  cooldownSec: number;
  refresh: () => Promise<void>;
  createTask: (input: {
    title: string;
    status?: TaskStatus;
    repo?: string;
    branch?: string;
    assignee?: string;
    contracts?: string[];
    summary?: string;
  }) => Promise<TaskOut>;
  updateTask: (
    taskId: string,
    patch: Partial<{
      title: string;
      status: TaskStatus;
      repo: string | null;
      branch: string | null;
      assignee: string | null;
      contracts: string[];
      summary: string;
    }>,
  ) => Promise<void>;
  deleteTask: (taskId: string) => Promise<void>;
  mintToken: (input: { member_name: string; role: TokenRole }) => Promise<CreateTokenResponse>;
  revokeToken: (tokenId: string) => Promise<void>;
  triggerCompress: () => Promise<{ message: string; ok: boolean }>;
}

export function useRoomData(): RoomDataController {
  const { session, api, logout, setSeatLimitError } = useAuth();
  const { prefs } = usePreferences();

  const [data, setData] = useState<RoomDataBundle | null>(() =>
    session?.isDemo ? createDemoBundle() : null,
  );
  const [loading, setLoading] = useState<boolean>(() => !session?.isDemo);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Countdown timer for manual compression cooldown
  useEffect(() => {
    if (cooldownSec <= 0) return;
    const id = window.setInterval(() => {
      setCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldownSec]);

  const refresh = useCallback(async () => {
    if (!session) return;
    if (session.isDemo) {
      setRefreshing(true);
      setData((prev) => (prev ? { ...prev, fetchedAt: Date.now() } : createDemoBundle()));
      window.setTimeout(() => {
        if (mountedRef.current) setRefreshing(false);
      }, 180);
      return;
    }
    if (!api) return;

    const roomId = session.me.room_id;
    const isOwner = session.me.role === "owner";
    setRefreshing(true);
    try {
      const [status, tasks, events, conflicts, tokens] = await Promise.all([
        api.getRoomStatus(roomId),
        api.listTasks(roomId),
        api.listEvents(roomId, { limit: 100, offset: 0 }),
        api.getConflicts(roomId),
        isOwner ? api.listTokens(roomId) : Promise.resolve([]),
      ]);
      if (!mountedRef.current) return;
      setSeatLimitError(null);
      setError(null);
      setData({
        status,
        tasks,
        events,
        conflicts,
        tokens,
        fetchedAt: Date.now(),
      });
    } catch (err) {
      if (!mountedRef.current) return;
      if (err instanceof ApiError) {
        if (err.status === 401) {
          logout();
          return;
        }
        if (err.code === "SEAT_LIMIT_REACHED") {
          setSeatLimitError(err);
          return;
        }
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Failed to sync room state");
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [session, api, logout, setSeatLimitError]);

  // Initial load on session change
  useEffect(() => {
    if (!session) {
      setData(null);
      setLoading(false);
      return;
    }
    if (session.isDemo) {
      setData(createDemoBundle());
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    void refresh();
  }, [session, refresh]);

  // Configurable polling
  useEffect(() => {
    if (!session || session.isDemo || paused || prefs.pollInterval === 0) return;
    const id = window.setInterval(() => {
      void refresh();
    }, prefs.pollInterval);
    return () => window.clearInterval(id);
  }, [session, paused, prefs.pollInterval, refresh]);

  const createTask = useCallback<RoomDataController["createTask"]>(
    async (input) => {
      if (!session) throw new Error("Not signed in");
      if (session.isDemo) {
        const created: TaskOut = {
          id: `task-${Math.random().toString(36).slice(2, 7)}`,
          room_id: session.me.room_id,
          title: input.title,
          status: input.status ?? "todo",
          assignee: input.assignee || null,
          repo: input.repo || "app/api",
          branch: input.branch || "main",
          contracts: input.contracts ?? [],
          summary: input.summary ?? "",
          updated_at: new Date().toISOString(),
          active_lease: null,
        };
        setData((prev) =>
          prev
            ? {
                ...prev,
                tasks: [created, ...prev.tasks],
                fetchedAt: Date.now(),
              }
            : prev,
        );
        return created;
      }
      if (!api) throw new Error("API unavailable");
      const created = await api.createTask(session.me.room_id, input);
      await refresh();
      return created;
    },
    [session, api, refresh],
  );

  const updateTask = useCallback<RoomDataController["updateTask"]>(
    async (taskId, patch) => {
      if (!session) return;
      if (session.isDemo) {
        setData((prev) => {
          if (!prev) return prev;
          const nextTasks = prev.tasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  ...patch,
                  updated_at: new Date().toISOString(),
                }
              : t,
          );
          const nextBlockers =
            patch.status !== undefined
              ? nextTasks
                  .filter((t) => t.status === "blocked")
                  .map((t) => {
                    const existing = prev.status.open_blockers.find((b) => b.task_id === t.id);
                    return (
                      existing ?? {
                        task_id: t.id,
                        title: t.title,
                        repo: t.repo,
                        assignee: t.assignee,
                        updated_at: t.updated_at,
                        latest_blocker: {
                          actor: session.me.member_name,
                          payload: { severity: "medium", symptom: t.summary || "Marked blocked" },
                        },
                      }
                    );
                  })
              : prev.status.open_blockers;
          return {
            ...prev,
            tasks: nextTasks,
            status: { ...prev.status, open_blockers: nextBlockers },
            fetchedAt: Date.now(),
          };
        });
        return;
      }
      if (!api) return;
      await api.updateTask(session.me.room_id, taskId, patch);
      await refresh();
    },
    [session, api, refresh],
  );

  const deleteTask = useCallback<RoomDataController["deleteTask"]>(
    async (taskId) => {
      if (!session) return;
      if (session.isDemo) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                tasks: prev.tasks.filter((t) => t.id !== taskId),
                status: {
                  ...prev.status,
                  open_blockers: prev.status.open_blockers.filter((b) => b.task_id !== taskId),
                },
              }
            : prev,
        );
        return;
      }
      if (!api) return;
      await api.deleteTask(session.me.room_id, taskId);
      await refresh();
    },
    [session, api, refresh],
  );

  const mintToken = useCallback<RoomDataController["mintToken"]>(
    async (input) => {
      if (!session) throw new Error("Not signed in");
      if (session.isDemo) {
        const fakeId = `tok-${Math.random().toString(36).slice(2, 8)}`;
        const created: CreateTokenResponse = {
          token_id: fakeId,
          room_id: session.me.room_id,
          member_name: input.member_name,
          role: input.role,
          token: `brd_live_demo_${Math.random().toString(36).slice(2, 18)}${Math.random().toString(36).slice(2, 12)}`,
          created_at: new Date().toISOString(),
        };
        setData((prev) =>
          prev
            ? {
                ...prev,
                tokens: [
                  {
                    id: fakeId,
                    room_id: created.room_id,
                    member_name: created.member_name,
                    role: created.role,
                    revoked_at: null,
                    last_seen_at: null,
                    created_at: created.created_at,
                    seat_active: false,
                    seat_ttl_seconds: 0,
                  },
                  ...prev.tokens,
                ],
              }
            : prev,
        );
        return created;
      }
      if (!api) throw new Error("API unavailable");
      const created = await api.mintToken(session.me.room_id, input);
      await refresh();
      return created;
    },
    [session, api, refresh],
  );

  const revokeToken = useCallback<RoomDataController["revokeToken"]>(
    async (tokenId) => {
      if (!session) return;
      if (session.isDemo) {
        setData((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            tokens: prev.tokens.map((t) =>
              t.id === tokenId
                ? { ...t, revoked_at: new Date().toISOString(), seat_active: false, seat_ttl_seconds: 0 }
                : t,
            ),
            status: {
              ...prev.status,
              active_seats: prev.status.active_seats.filter((s) => s.token_id !== tokenId),
            },
          };
        });
        return;
      }
      if (!api) return;
      await api.revokeToken(session.me.room_id, tokenId);
      await refresh();
    },
    [session, api, refresh],
  );

  const triggerCompress = useCallback(async () => {
    if (!session) return { ok: false, message: "Not signed in" };
    if (cooldownSec > 0) {
      return { ok: false, message: `Cooldown active. Retry in ${cooldownSec}s.` };
    }
    if (session.isDemo) {
      setCooldownSec(45);
      setData((prev) =>
        prev
          ? {
              ...prev,
              status: {
                ...prev.status,
                uncompressed_event_count: 0,
                last_compressed_at: new Date().toISOString(),
              },
            }
          : prev,
      );
      return { ok: true, message: "Enqueued onto queue:team (demo compression complete)" };
    }
    if (!api) return { ok: false, message: "API unavailable" };
    try {
      const res = await api.triggerCompress(session.me.room_id);
      setCooldownSec(60);
      await refresh();
      return {
        ok: true,
        message: res.enqueued
          ? `Compression queued on ${res.queue}`
          : `Already queued on ${res.queue}`,
      };
    } catch (err) {
      if (err instanceof ApiError && err.code === "RATE_LIMITED") {
        setCooldownSec(err.retryAfterSeconds ?? 60);
        return { ok: false, message: err.message };
      }
      return { ok: false, message: err instanceof Error ? err.message : "Compression failed" };
    }
  }, [session, api, cooldownSec, refresh]);

  return {
    data,
    loading,
    refreshing,
    error,
    paused,
    setPaused,
    cooldownSec,
    refresh,
    createTask,
    updateTask,
    deleteTask,
    mintToken,
    revokeToken,
    triggerCompress,
  };
}
