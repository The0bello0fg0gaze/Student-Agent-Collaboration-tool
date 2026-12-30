import { useState, type FormEvent } from "react";
import { Check, Copy, KeyRound, Plus, ShieldAlert, X } from "lucide-react";
import type { RoomDataController } from "../hooks/useRoomData";
import { useAuth } from "../store/auth";
import type { CreateTokenResponse, TokenRole } from "../types/api";
import { relativeTime } from "../utils/format";

export function AdminPage({ roomData }: { roomData: RoomDataController }) {
  const { session } = useAuth();
  const isOwner = session?.me.role === "owner";

  const [mintOpen, setMintOpen] = useState(false);
  const [memberName, setMemberName] = useState("");
  const [role, setRole] = useState<TokenRole>("member");
  const [newlyMinted, setNewlyMinted] = useState<CreateTokenResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const bundle = roomData.data;
  if (!bundle) return null;

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(label);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard API may be blocked.
    }
  };

  const handleMint = async (e: FormEvent) => {
    e.preventDefault();
    if (!memberName.trim()) return;
    const res = await roomData.mintToken({ member_name: memberName.trim(), role });
    setNewlyMinted(res);
    setMemberName("");
    setMintOpen(false);
  };

  if (!isOwner) {
    return (
      <div
        className="mx-auto max-w-lg rounded-xl border p-6 text-center"
        style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}
      >
        <ShieldAlert className="mx-auto h-8 w-8" style={{ color: "var(--warning)" }} />
        <h2 className="mt-3 font-display text-lg">Owner Role Required</h2>
        <p className="mt-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
          You are connected as <strong className="font-mono-code">{session?.me.member_name}</strong>{" "}
          (member). Only room owners can list, mint, or revoke bearer tokens.
        </p>
      </div>
    );
  }

  const cliSnippet = newlyMinted
    ? `workboard init --url ${session?.serverUrl || "http://localhost:8000"} --token ${newlyMinted.token} --scope project --room ${newlyMinted.room_id} --member ${newlyMinted.member_name}`
    : "";

  return (
    <div className="space-y-5">
      {/* One-time minted token banner */}
      {newlyMinted && (
        <div
          className="space-y-3 rounded-xl border p-4"
          style={{ borderColor: "var(--success)", backgroundColor: "var(--success-soft)" }}
        >
          <div className="flex items-start justify-between">
            <div>
              <div className="text-xs font-semibold">
                Token minted for <span className="font-mono-code">{newlyMinted.member_name}</span> ({newlyMinted.role})
              </div>
              <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Copy now — raw bearer tokens are never stored and cannot be shown again.
              </p>
            </div>
            <button onClick={() => setNewlyMinted(null)} style={{ color: "var(--text-muted)" }}>
              <X className="h-4 w-4" />
            </button>
          </div>
          <div
            className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 font-mono-code text-xs"
            style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
          >
            <span className="truncate">{newlyMinted.token}</span>
            <button
              onClick={() => void copyText("tok", newlyMinted.token)}
              className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[10px]"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
            >
              {copiedKey === "tok" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copiedKey === "tok" ? "Copied" : "Copy"}
            </button>
          </div>
          <div
            className="flex items-start justify-between gap-2 rounded-lg border px-3 py-2 font-mono-code text-[11px]"
            style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
          >
            <code className="break-all leading-relaxed">{cliSnippet}</code>
            <button
              onClick={() => void copyText("cli", cliSnippet)}
              className="inline-flex shrink-0 items-center gap-1 rounded border px-2 py-1 text-[10px]"
              style={{ borderColor: "var(--border)" }}
            >
              {copiedKey === "cli" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              CLI
            </button>
          </div>
        </div>
      )}

      {/* Header row */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display text-base">API Tokens</h2>
          <p className="font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
            Room {bundle.status.room.name} · {bundle.status.active_seats.length}/{bundle.status.room.max_seats} live seats
          </p>
        </div>
        <button
          onClick={() => setMintOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
          style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
        >
          <Plus className="h-3.5 w-3.5" /> Mint Token
        </button>
      </div>

      {/* Tokens Table */}
      <div className="overflow-x-auto rounded-xl border" style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}>
        <table className="w-full text-left text-xs">
          <thead className="border-b font-mono-code text-[10px] uppercase" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
            <tr>
              <th className="px-4 py-2.5">Member</th>
              <th className="px-4 py-2.5">Role</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Redis Seat TTL</th>
              <th className="px-4 py-2.5">Last Seen</th>
              <th className="px-4 py-2.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {bundle.tokens.map((tok) => {
              const revoked = Boolean(tok.revoked_at);
              const isSelf = tok.id === session?.me.token_id;
              return (
                <tr key={tok.id} className="border-b last:border-b-0" style={{ borderColor: "var(--border)" }}>
                  <td className="px-4 py-2.5 font-medium">
                    <span className="inline-flex items-center gap-2">
                      <KeyRound className="h-3.5 w-3.5" style={{ color: "var(--text-muted)" }} />
                      {tok.member_name}
                      {isSelf && (
                        <span className="rounded px-1.5 py-0.5 font-mono-code text-[9px]" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}>
                          YOU
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono-code text-[11px]">{tok.role}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className="rounded px-2 py-0.5 font-mono-code text-[10px] uppercase"
                      style={{
                        backgroundColor: revoked
                          ? "var(--conflict-soft)"
                          : tok.seat_active
                            ? "var(--success-soft)"
                            : "var(--surface)",
                        color: revoked
                          ? "var(--conflict)"
                          : tok.seat_active
                            ? "var(--success)"
                            : "var(--text-muted)",
                      }}
                    >
                      {revoked ? "Revoked" : tok.seat_active ? "Active" : "Idle"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono-code text-[11px]">
                    {tok.seat_active ? `${tok.seat_ttl_seconds}s` : "—"}
                  </td>
                  <td className="px-4 py-2.5 font-mono-code text-[11px]" style={{ color: "var(--text-muted)" }}>
                    {relativeTime(tok.last_seen_at)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {!revoked && !isSelf ? (
                      <button
                        onClick={() => void roomData.revokeToken(tok.id)}
                        className="rounded border px-2.5 py-1 text-[11px] font-medium transition hover:opacity-85"
                        style={{ borderColor: "var(--conflict)", color: "var(--conflict)" }}
                      >
                        Revoke & Release Seat
                      </button>
                    ) : (
                      <span className="font-mono-code text-[10px]" style={{ color: "var(--text-subtle)" }}>
                        {revoked ? `revoked ${relativeTime(tok.revoked_at)}` : "current session"}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mint Token Modal */}
      {mintOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm" onClick={() => setMintOpen(false)}>
          <form
            onSubmit={(e) => void handleMint(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-4 rounded-2xl border p-5"
            style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border-strong)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg">Mint New Token</h2>
              <button type="button" onClick={() => setMintOpen(false)} style={{ color: "var(--text-muted)" }}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs" style={{ color: "var(--text-muted)" }}>
                Member / Agent Name
              </label>
              <input
                required
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                placeholder="e.g. bob-agent"
                className="w-full rounded-lg border px-3 py-2 text-xs outline-none"
                style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs" style={{ color: "var(--text-muted)" }}>
                Role
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as TokenRole)}
                className="w-full rounded-lg border px-3 py-2 font-mono-code text-xs outline-none"
                style={{ backgroundColor: "var(--surface-lowest)", borderColor: "var(--border)" }}
              >
                <option value="member">member</option>
                <option value="owner">owner</option>
              </select>
            </div>
            <button
              type="submit"
              className="w-full rounded-lg py-2 text-xs font-semibold"
              style={{ backgroundColor: "var(--accent)", color: "var(--accent-contrast)" }}
            >
              Mint brd_live_* Token
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
