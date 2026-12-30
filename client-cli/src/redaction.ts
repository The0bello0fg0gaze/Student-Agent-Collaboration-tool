const SECRET_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  // PEM private key blocks
  {
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED:PRIVATE_KEY]",
  },
  // Connection strings with embedded credentials
  {
    re: /\b((?:postgres(?:ql)?|mysql|redis|rediss|mongodb(?:\+srv)?|amqp):\/\/)([^:\s/@]*):([^\s/@]+)@/gi,
    replacement: "$1$2:[REDACTED:CREDENTIALS]@",
  },
  // Authorization / Bearer tokens
  {
    re: /\b(Bearer)\s+[A-Za-z0-9._\-+/=]{8,}/gi,
    replacement: "$1 [REDACTED:BEARER]",
  },
  // Agentic Work Board tokens
  {
    re: /\bbrd_live_[A-Za-z0-9_-]{12,}/g,
    replacement: "[REDACTED:BOARD_TOKEN]",
  },
  // xAI / Grok API keys
  {
    re: /\bxai-[A-Za-z0-9_-]{20,}/g,
    replacement: "[REDACTED:XAI_KEY]",
  },
  // Google AI Studio / Cloud AQ. authorization keys
  {
    re: /\bAQ\.[A-Za-z0-9._-]{20,}/g,
    replacement: "[REDACTED:GOOGLE_AUTH_KEY]",
  },
  // Google AIza API keys
  {
    re: /\bAIza[0-9A-Za-z_-]{30,}/g,
    replacement: "[REDACTED:GOOGLE_KEY]",
  },
  // JWTs
  {
    re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: "[REDACTED:JWT]",
  },
  // GitHub tokens
  {
    re: /\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b/g,
    replacement: "[REDACTED:GITHUB_TOKEN]",
  },
  // AWS keys
  {
    re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED:AWS_KEY]",
  },
  // Slack tokens
  {
    re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: "[REDACTED:SLACK_TOKEN]",
  },
  // Stripe keys
  {
    re: /\b[sr]k_(?:live|test)_[0-9a-zA-Z]{16,}\b/g,
    replacement: "[REDACTED:STRIPE_KEY]",
  },
  // OpenAI / Anthropic / generic sk- keys
  {
    re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: "[REDACTED:API_KEY]",
  },
  // .env-style secret assignments
  {
    re: /\b((?:[A-Z0-9_]*_)?(?:API_KEY|SECRET_KEY|SECRET|ACCESS_KEY|AUTH_TOKEN|ACCESS_TOKEN|REFRESH_TOKEN|TOKEN_PEPPER|PRIVATE_KEY|CLIENT_SECRET|PASSWORD|PASSWD|DATABASE_URL|REDIS_URL|TOKEN))\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    replacement: "$1$2[REDACTED:ENV_SECRET]",
  },
];

export function redactText(input: string): { text: string; count: number } {
  if (!input) return { text: input, count: 0 };
  let sanitized = input;
  let total = 0;
  for (const { re, replacement } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    const matches = sanitized.match(re);
    if (matches) {
      total += matches.length;
      sanitized = sanitized.replace(re, replacement);
    }
  }
  return { text: sanitized, count: total };
}

export function redactValue<T>(value: T): { value: T; count: number } {
  if (typeof value === "string") {
    const res = redactText(value);
    return { value: res.text as unknown as T, count: res.count };
  }
  if (Array.isArray(value)) {
    let total = 0;
    const out = value.map((item) => {
      const res = redactValue(item);
      total += res.count;
      return res.value;
    });
    return { value: out as unknown as T, count: total };
  }
  if (value && typeof value === "object") {
    let total = 0;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const res = redactValue(v);
      out[k] = res.value;
      total += res.count;
    }
    return { value: out as unknown as T, count: total };
  }
  return { value, count: 0 };
}

export function redactionSelfTest(): boolean {
  const sample = "OPENAI_API_KEY=sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456 Bearer abcdefghijklmno";
  const { text, count } = redactText(sample);
  return (
    count >= 2 &&
    !text.includes("sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456") &&
    !text.includes("abcdefghijklmno")
  );
}
