export interface GeminiModelOption {
  value: string;
  label: string;
  tier: 'stable-fast' | 'stable-balanced' | 'latest' | 'frontier';
}

export const DEFAULT_GEMINI_CHAT_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_FAST_MODEL = 'gemini-3.5-flash-lite';

export const GEMINI_MODELS: GeminiModelOption[] = [
  {
    value: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite (Fastest · Default)',
    tier: 'stable-fast',
  },
  {
    value: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash (Balanced)',
    tier: 'stable-balanced',
  },
  {
    value: 'gemini-4-helium',
    label: 'Gemini 4 Helium',
    tier: 'latest',
  },
  {
    value: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    tier: 'latest',
  },
  {
    value: 'gemini-4-neon',
    label: 'Gemini 4 Neon (Pay-As-You-Go)',
    tier: 'frontier',
  },
  {
    value: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon (Pay-As-You-Go)',
    tier: 'frontier',
  },
];

const DEPRECATED_MODEL_ALIASES: Record<string, string> = {
  'gemini-4-argon': 'gemini-4-carbon',
  'gemini-helium': 'gemini-4-helium',
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-3.8-flash',
  'gemini-3.7-flash': 'gemini-3.8-flash',
  'gemini-3.5-flash': 'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash-lite': 'gemini-3.5-flash-lite',
};

const MINIMAL_THINKING_MODELS = new Set<string>([
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-helium',
  'gemini-helium',
]);

/**
 * Returns `true` when the Gemini model supports `thinkingLevel: 'minimal'` (`MINIMAL`).
 * Models such as `gemini-3.8-flash`, `gemini-4-hydrogen`, `gemini-4-neon`, and `gemini-4-carbon`
 * require `'low'` minimum and error if sent `'minimal'`.
 */
export function supportsMinimalThinking(model: string): boolean {
  const normalized = (model ?? '').trim().toLowerCase();
  return MINIMAL_THINKING_MODELS.has(normalized);
}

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
 * followed by the fastest and balanced active tiers.
 */
export function getGeminiFallbackChain(requestedModel?: string | null): string[] {
  const primary = normalizeGeminiModel(requestedModel);
  const candidates = [
    primary,
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-4-helium',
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
