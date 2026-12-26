export interface GeminiModelOption {
  value: string;
  label: string;
  tier: 'stable-fast' | 'stable-balanced' | 'latest' | 'frontier';
}

export const DEFAULT_GEMINI_CHAT_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_FAST_MODEL = 'gemini-3.1-flash-lite';

export const GEMINI_MODELS: GeminiModelOption[] = [
  {
    value: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash-Lite (Fastest · ~1s)',
    tier: 'stable-fast',
  },
  {
    value: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite (Default · Stable)',
    tier: 'stable-fast',
  },
  {
    value: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash (Balanced)',
    tier: 'stable-balanced',
  },
  {
    value: 'gemini-helium',
    label: 'Gemini Helium (Latest)',
    tier: 'latest',
  },
  {
    value: 'gemini-4-neon',
    label: 'Gemini 4 Neon (Paid Tier)',
    tier: 'frontier',
  },
  {
    value: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon (Paid Tier)',
    tier: 'frontier',
  },
];

const DEPRECATED_MODEL_ALIASES: Record<string, string> = {
  'gemini-4-argon': 'gemini-4-carbon',
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-3.8-flash',
  'gemini-3.7-flash': 'gemini-helium',
  'gemini-3.5-flash': 'gemini-helium',
  'gemini-4-hydrogen': 'gemini-helium',
  'gemini-2.0-flash': 'gemini-3.8-flash',
  'gemini-2.0-flash-lite': 'gemini-3.5-flash-lite',
};

/**
 * Normalizes deprecated/aliased Gemini model identifiers to currently active models.
 * Falls back to `DEFAULT_GEMINI_CHAT_MODEL` when blank or unset.
 */
export function normalizeGeminiModel(model?: string | null): string {
  const trimmed = (model ?? '').trim();
  if (!trimmed) {
    return DEFAULT_GEMINI_CHAT_MODEL;
  }
  const alias = DEPRECATED_MODEL_ALIASES[trimmed.toLowerCase()];
  return alias ?? trimmed;
}

/**
 * Returns a deduplicated failover chain starting with the normalized requested model,
 * followed by the stable fast/balanced/latest tiers.
 */
export function getGeminiFallbackChain(requestedModel?: string | null): string[] {
  const primary = normalizeGeminiModel(requestedModel);
  const candidates = [
    primary,
    DEFAULT_GEMINI_FAST_MODEL,
    DEFAULT_GEMINI_CHAT_MODEL,
    'gemini-3.8-flash',
    'gemini-helium',
  ];
  return Array.from(new Set(candidates));
}

export function isOverloadOrQuotaError(err: unknown): boolean {
  if (err && typeof err === 'object') {
    const status = (err as { status?: unknown; statusCode?: unknown }).status ??
      (err as { statusCode?: unknown }).statusCode;
    if (status === 429 || status === 503 || status === 504) {
      return true;
    }
  }
  const message = err instanceof Error ? err.message : String(err ?? '');
  return /\b(429|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|temporarily unavailable/i.test(
    message
  );
}

export function isFirstTokenTimeoutError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'FirstTokenTimeoutError') {
    return true;
  }
  const message = err instanceof Error ? err.message : String(err ?? '');
  return /first[- ]token timeout/i.test(message);
}
