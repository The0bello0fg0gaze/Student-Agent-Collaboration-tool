export function relativeTime(iso?: string | null): string {
  if (!iso) return "never";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec < 0) {
    const abs = Math.abs(diffSec);
    if (abs < 60) return `${abs}s left`;
    if (abs < 3600) return `${Math.round(abs / 60)}m left`;
    return `${Math.round(abs / 3600)}h left`;
  }
  if (diffSec < 45) return `${Math.max(1, diffSec)}s ago`;
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.round(diffSec / 3600)}h ago`;
  return `${Math.round(diffSec / 86400)}d ago`;
}

export function minutesRemaining(iso?: string | null): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.round((ts - Date.now()) / 60_000));
}

export function hasRedactionMarker(obj: unknown): boolean {
  try {
    return JSON.stringify(obj).includes("[REDACTED:");
  } catch {
    return false;
  }
}

export function tierThreshold(tier: string): number {
  if (tier === "team") return 10;
  if (tier === "pro") return 15;
  return 25;
}

export function initials(name: string): string {
  const parts = name.split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}
