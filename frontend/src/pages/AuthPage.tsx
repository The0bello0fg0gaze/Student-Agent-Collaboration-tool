import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Compass, Eye, EyeOff, KeyRound, Plus, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { ApiError, WorkBoardApi } from "../api/client";
import { useAuth } from "../store/auth";
import type { HealthResponse, PlanTier } from "../types/api";

const TIERS: Array<{ id: PlanTier; title: string; seats: number; threshold: number; cadence: string }> = [
  { id: "starter", title: "Starter", seats: 4, threshold: 25, cadence: "45m" },
  { id: "pro", title: "Pro", seats: 6, threshold: 15, cadence: "15m" },
  { id: "team", title: "Team", seats: 12, threshold: 10, cadence: "5m" },
];

export function AuthPage() {
  const navigate = useNavigate();
  const { loginWithToken, createAndLoginRoom, enterDemoMode } = useAuth();

  const [tab, setTab] = useState<"token" | "create">("token");
  const [serverUrl, setServerUrl] = useState("http://localhost:8000");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [remember, setRemember] = useState(false);

  const [roomName, setRoomName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [planTier, setPlanTier] = useState<PlanTier>("team");
  const [adminKey, setAdminKey] = useState("");

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setCheckingHealth(true);
    // In dev mode, empty URL uses Vite proxy /health -> localhost:8000
    const checkUrl = serverUrl.trim() === "http://localhost:8000" ? "" : serverUrl;
    WorkBoardApi.health(checkUrl)
      .then((h) => {
        if (active) setHealth(h);
      })
      .catch(() => {
        if (active) setHealth(null);
      })
      .finally(() => {
        if (active) setCheckingHealth(false);
      });
    return () => {
      active = false;
    };
  }, [serverUrl]);

  const effectiveBaseUrl = serverUrl.trim() === "http://localhost:8000" ? "" : serverUrl.trim();

  const handleTokenLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token.trim().startsWith("brd_live_")) {
      setError("Token must start with brd_live_");
      return;
    }
    setSubmitting(true);
    try {
      await loginWithToken(effectiveBaseUrl, token.trim(), remember);
      navigate("/");
    } catch (err) {
      if (err instanceof ApiError && err.code === "SEAT_LIMIT_REACHED") {
        setError(`Seat limit reached (${err.maxSeats ?? "?"} max). Ask owner to release a seat.`);
      } else {
        setError(err instanceof Error ? err.message : "Authentication failed");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateRoom = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!roomName.trim() || !ownerName.trim()) {
      setError("Room name and owner name are required.");
      return;
    }
    setSubmitting(true);
    try {
      const created = await createAndLoginRoom(
        effectiveBaseUrl,
        { name: roomName.trim(), plan_tier: planTier, owner_name: ownerName.trim() },
        adminKey,
        remember,
      );
      setCreatedToken(created.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create room");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="relative flex min-h-screen items-center justify-center overflow-hidden p-6"
      style={{ backgroundColor: "var(--bg)", color: "var(--text)" }}
    >
      {/* Subtle radial motif echoing the HexBrain-style Command Atlas */}
      <svg
        viewBox="0 0 800 800"
        className="pointer-events-none absolute top-1/2 left-1/2 h-[920px] w-[920px] -translate-x-1/2 -translate-y-1/2 opacity-20"
        aria-hidden="true"
      >
        <circle cx="400" cy="400" r="180" fill="none" stroke="var(--hairline)" strokeWidth="1" />
        <circle cx="400" cy="400" r="270" fill="none" stroke="var(--hairline)" strokeDasharray="3 6" strokeWidth="1" />
        <circle cx="400" cy="400" r="350" fill="none" stroke="var(--hairline)" strokeWidth="0.7" />
      </svg>

      <div className="relative z-10 w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="inline-flex items-center gap-2">
            <Compass className="h-5 w-5" style={{ color: "var(--accent)" }} />
            <span className="font-display text-xl tracking-[0.18em] uppercase">
              Agentic Work Board
            </span>
          </div>
          <p className="mt-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
            Token-gated multi-agent coordination. No accounts, no billing.
          </p>
        </div>

        <div
          className="rounded-2xl border p-6 backdrop-blur-xl"
          style={{
            backgroundColor: "color-mix(in srgb, var(--surface-low) 92%, transparent)",
            borderColor: "var(--border-strong)",
            boxShadow: "var(--shadow-drawer)",
          }}
        >
          {/* Tabs */}
          <div
            className="mb-5 flex rounded-lg border p-1"
            style={{ backgroundColor: "var(--surface)", borderColor: "var(--border)" }}
          >
            <button
              type="button"
              onClick={() => {
                setTab("token");
                setError(null);
              }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition"
              style={{
                backgroundColor: tab === "token" ? "var(--text)" : "transparent",
                color: tab === "token" ? "var(--bg)" : "var(--text-muted)",
              }}
            >
              <KeyRound className="h-3.5 w-3.5" /> Connect with Token
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("create");
                setError(null);
              }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition"
              style={{
                backgroundColor: tab === "create" ? "var(--text)" : "transparent",
                color: tab === "create" ? "var(--bg)" : "var(--text-muted)",
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Create Room
            </button>
          </div>

          {createdToken ? (
            <div className="space-y-4">
              <div
                className="flex items-start gap-2 rounded-lg border p-3 text-xs"
                style={{ borderColor: "var(--success)", backgroundColor: "var(--success-soft)" }}
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--success)" }} />
                <div>
                  <div className="font-semibold">Room created! Save your owner token now.</div>
                  <div className="mt-0.5" style={{ color: "var(--text-muted)" }}>
                    It is shown only once and hashed with HMAC-SHA256 on the server.
                  </div>
                </div>
              </div>
              <div
                className="break-all rounded-lg border p-3 font-mono-code text-xs"
                style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
              >
                {createdToken}
              </div>
              <button
                onClick={() => navigate("/")}
                className="flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold"
                style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
              >
                Launch Radial Command Atlas <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <>
              {/* Shared Server URL & Live Health Indicator */}
              <div className="mb-4">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label className="font-medium" style={{ color: "var(--text-muted)" }}>
                    Backend Server URL
                  </label>
                  <span className="inline-flex items-center gap-1.5 font-mono-code text-[10px]">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{
                        backgroundColor: checkingHealth
                          ? "var(--warning)"
                          : health?.status === "ok"
                            ? "var(--success)"
                            : "var(--text-subtle)",
                      }}
                    />
                    {checkingHealth
                      ? "checking…"
                      : health?.status === "ok"
                        ? "PG OK · Redis OK"
                        : "offline (try Demo below)"}
                  </span>
                </div>
                <input
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 font-mono-code text-xs outline-none focus:border-[var(--accent)]"
                  style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
                  placeholder="http://localhost:8000"
                />
              </div>

              {tab === "token" ? (
                <form onSubmit={(e) => void handleTokenLogin(e)} className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                      Bearer Token
                    </label>
                    <div className="relative">
                      <input
                        type={showToken ? "text" : "password"}
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        placeholder="brd_live_…"
                        className="w-full rounded-lg border py-2 pr-10 pl-3 font-mono-code text-xs outline-none focus:border-[var(--accent)]"
                        style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowToken((s) => !s)}
                        className="absolute top-1/2 right-2.5 -translate-y-1/2"
                        style={{ color: "var(--text-muted)" }}
                        aria-label={showToken ? "Hide token" : "Show token"}
                      >
                        {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    Remember token on this device (localStorage)
                  </label>

                  {error && (
                    <div
                      className="rounded-lg border px-3 py-2 text-xs"
                      style={{ borderColor: "var(--conflict)", backgroundColor: "var(--conflict-soft)", color: "var(--conflict)" }}
                    >
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
                  >
                    {submitting ? "Verifying via /api/v1/me…" : "Connect & Open Atlas"}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </form>
              ) : (
                <form onSubmit={(e) => void handleCreateRoom(e)} className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                        Room Name
                      </label>
                      <input
                        value={roomName}
                        onChange={(e) => setRoomName(e.target.value)}
                        placeholder="acme-team"
                        className="w-full rounded-lg border px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                        style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                        Owner Name
                      </label>
                      <input
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        placeholder="alice"
                        className="w-full rounded-lg border px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                        style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                      Room Tier (Seat & Compression Limits)
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {TIERS.map((t) => {
                        const active = planTier === t.id;
                        return (
                          <button
                            type="button"
                            key={t.id}
                            onClick={() => setPlanTier(t.id)}
                            className="rounded-lg border p-2 text-left transition"
                            style={{
                              borderColor: active ? "var(--accent)" : "var(--border)",
                              backgroundColor: active ? "var(--accent-soft)" : "var(--surface)",
                            }}
                          >
                            <div className="text-xs font-semibold">{t.title}</div>
                            <div className="mt-0.5 font-mono-code text-[10px]" style={{ color: "var(--text-muted)" }}>
                              {t.seats} seats · {t.threshold} ev · {t.cadence}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                      X-Admin-Key <span style={{ color: "var(--text-subtle)" }}>(optional)</span>
                    </label>
                    <input
                      type="password"
                      value={adminKey}
                      onChange={(e) => setAdminKey(e.target.value)}
                      placeholder="Leave empty for open local dev"
                      className="w-full rounded-lg border px-3 py-2 font-mono-code text-xs outline-none focus:border-[var(--accent)]"
                      style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
                    />
                  </div>

                  {error && (
                    <div
                      className="rounded-lg border px-3 py-2 text-xs"
                      style={{ borderColor: "var(--conflict)", backgroundColor: "var(--conflict-soft)", color: "var(--conflict)" }}
                    >
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
                    style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
                  >
                    {submitting ? "Creating Room…" : "Create Room & Mint Owner Token"}
                  </button>
                </form>
              )}

              {/* Divider + Interactive Demo Sandbox CTA */}
              <div className="mt-5 border-t pt-4" style={{ borderColor: "var(--border)" }}>
                <button
                  type="button"
                  onClick={() => {
                    enterDemoMode();
                    navigate("/");
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border py-2 text-xs font-medium transition hover:bg-[var(--surface)]"
                  style={{ borderColor: "var(--border-strong)", color: "var(--text)" }}
                >
                  <Sparkles className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
                  Explore Interactive Demo Room
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
