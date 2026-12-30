import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { ApiError, WorkBoardApi, normalizeBaseUrl } from "../api/client";
import { DEMO_ME } from "../api/demoData";
import type { CreateRoomResponse, MeResponse, PlanTier } from "../types/api";

const AUTH_SESSION_KEY = "awb_auth_v1";

export interface AuthSession {
  serverUrl: string;
  token: string;
  me: MeResponse;
  isDemo: boolean;
  remember: boolean;
}

function loadSavedAuth(): AuthSession | null {
  try {
    const rawSession = sessionStorage.getItem(AUTH_SESSION_KEY);
    if (rawSession) return JSON.parse(rawSession) as AuthSession;
    const rawLocal = localStorage.getItem(AUTH_SESSION_KEY);
    if (rawLocal) return JSON.parse(rawLocal) as AuthSession;
  } catch {
    // Ignore storage errors.
  }
  return null;
}

function persistAuth(session: AuthSession | null): void {
  try {
    sessionStorage.removeItem(AUTH_SESSION_KEY);
    localStorage.removeItem(AUTH_SESSION_KEY);
    if (!session) return;
    const serialized = JSON.stringify(session);
    if (session.remember) {
      localStorage.setItem(AUTH_SESSION_KEY, serialized);
    } else {
      sessionStorage.setItem(AUTH_SESSION_KEY, serialized);
    }
  } catch {
    // Ignore storage errors.
  }
}

interface AuthContextValue {
  session: AuthSession | null;
  api: WorkBoardApi | null;
  loginWithToken: (serverUrl: string, token: string, remember: boolean) => Promise<MeResponse>;
  createAndLoginRoom: (
    serverUrl: string,
    payload: { name: string; plan_tier: PlanTier; owner_name: string },
    adminKey: string,
    remember: boolean,
  ) => Promise<CreateRoomResponse>;
  enterDemoMode: () => void;
  logout: () => void;
  seatLimitError: ApiError | null;
  setSeatLimitError: (err: ApiError | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => loadSavedAuth());
  const [seatLimitError, setSeatLimitError] = useState<ApiError | null>(null);

  const api = useMemo(() => {
    if (!session || session.isDemo) return null;
    return new WorkBoardApi(session.serverUrl, session.token);
  }, [session]);

  const loginWithToken = useCallback(
    async (serverUrl: string, token: string, remember: boolean): Promise<MeResponse> => {
      const cleanUrl = normalizeBaseUrl(serverUrl);
      const client = new WorkBoardApi(cleanUrl, token.trim());
      const me = await client.getMe();
      const next: AuthSession = {
        serverUrl: cleanUrl,
        token: token.trim(),
        me,
        isDemo: false,
        remember,
      };
      setSeatLimitError(null);
      setSession(next);
      persistAuth(next);
      return me;
    },
    [],
  );

  const createAndLoginRoom = useCallback(
    async (
      serverUrl: string,
      payload: { name: string; plan_tier: PlanTier; owner_name: string },
      adminKey: string,
      remember: boolean,
    ): Promise<CreateRoomResponse> => {
      const cleanUrl = normalizeBaseUrl(serverUrl);
      const created = await WorkBoardApi.createRoom(cleanUrl, payload, adminKey);
      const next: AuthSession = {
        serverUrl: cleanUrl,
        token: created.token,
        me: {
          room_id: created.room.id,
          token_id: created.token_id,
          member_name: created.member_name,
          role: created.role,
          plan_tier: created.room.plan_tier,
          max_seats: created.room.max_seats,
        },
        isDemo: false,
        remember,
      };
      setSeatLimitError(null);
      setSession(next);
      persistAuth(next);
      return created;
    },
    [],
  );

  const enterDemoMode = useCallback(() => {
    const next: AuthSession = {
      serverUrl: "demo://local-sandbox",
      token: "brd_live_demo_sandbox_readonly",
      me: DEMO_ME,
      isDemo: true,
      remember: false,
    };
    setSeatLimitError(null);
    setSession(next);
    persistAuth(next);
  }, []);

  const logout = useCallback(() => {
    setSeatLimitError(null);
    setSession(null);
    persistAuth(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      api,
      loginWithToken,
      createAndLoginRoom,
      enterDemoMode,
      logout,
      seatLimitError,
      setSeatLimitError,
    }),
    [session, api, loginWithToken, createAndLoginRoom, enterDemoMode, logout, seatLimitError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
