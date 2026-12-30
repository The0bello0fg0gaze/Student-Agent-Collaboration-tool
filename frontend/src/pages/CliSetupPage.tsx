import { useState } from "react";
import { Check, Copy, Terminal } from "lucide-react";
import { useAuth } from "../store/auth";

function CodeSnippet({ title, code }: { title: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure.
    }
  };
  return (
    <div className="overflow-hidden rounded-xl border" style={{ backgroundColor: "var(--surface-low)", borderColor: "var(--border)" }}>
      <div className="flex items-center justify-between border-b px-4 py-2.5" style={{ borderColor: "var(--border)" }}>
        <span className="inline-flex items-center gap-2 text-xs font-medium">
          <Terminal className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
          {title}
        </span>
        <button
          onClick={() => void copy()}
          className="inline-flex items-center gap-1 rounded border px-2 py-1 font-mono-code text-[10px]"
          style={{ borderColor: "var(--border)", color: copied ? "var(--success)" : "var(--text-muted)" }}
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre
        className="overflow-x-auto p-4 font-mono-code text-xs leading-relaxed"
        style={{ backgroundColor: "var(--surface-lowest)", color: "var(--text)" }}
      >
        {code}
      </pre>
    </div>
  );
}

export function CliSetupPage() {
  const { session } = useAuth();
  const url = session?.serverUrl && !session.isDemo ? session.serverUrl : "http://localhost:8000";
  const roomId = session?.me.room_id ?? "<room_uuid>";
  const member = session?.me.member_name ?? "alice";

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <CodeSnippet
        title="1. Build & Link the Zero-Dependency Client CLI"
        code={`Set-Location client-cli\nnpm.cmd install\nnpm.cmd run build\nnpm.cmd link`}
      />
      <CodeSnippet
        title="2. Connect Antigravity Hooks to This Room (Project Scope)"
        code={`workboard init --url ${url} --token brd_live_YOUR_TOKEN --scope project --room ${roomId} --member ${member}`}
      />
      <CodeSnippet
        title="3. Verify Reachability, Hooks & Redaction Self-Test"
        code={`workboard doctor --scope project\nworkboard status --scope project`}
      />
      <CodeSnippet
        title="4. Manually Drain Spooled Edit Events"
        code={`workboard flush --scope project --task-id <task_uuid>`}
      />
    </div>
  );
}
