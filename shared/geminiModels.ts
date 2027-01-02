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
];

const ACTIVE_GEMINI_MODEL_IDS = new Set<string>(GEMINI_MODELS.map((m) => m.value));

const DEPRECATED_MODEL_ALIASES: Record<string, string> = {
  'gemini-4-argon': 'gemini-4-hydrogen',
  'gemini-4-carbon': 'gemini-4-hydrogen',
  'gemini-4-neon': 'gemini-4-hydrogen',
  'gemini-helium': 'gemini-4-helium',
  'gemini-hydrogen': 'gemini-4-hydrogen',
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
 * Models such as `gemini-3.8-flash` and `gemini-4-hydrogen` require `'low'` minimum
 * and error if sent `'minimal'`.
 */
export function supportsMinimalThinking(model: string): boolean {
  const normalized = (model ?? '').trim().toLowerCase();
  return MINIMAL_THINKING_MODELS.has(normalized);
}

export type ResolvedThinkingTier = 'minimal' | 'low' | 'medium' | 'high';

export interface AutoThinkingInput {
  prompt?: string;
  agentMode?: string;
  taskIntent?: string;
  hasDiagnostics?: boolean;
  hasDocuments?: boolean;
  hasImages?: boolean;
  codeLength?: number;
  turnCount?: number;
}

const HIGH_COMPLEXITY_RE =
  /\b(prove|proof|derive|architecture|refactor|optimi[sz]e|time\s+complexity|space\s+complexity|big[\s-]?o|memory\s+leak|undefined\s+behavior|race\s+condition|deadlock|segfault|segmentation\s+fault|valgrind|sanitizer|dynamic\s+programming|dp\b|graph|dijkstra|shortest\s+path|backtrack|thread|mutex|concurrency|design\s+pattern|compare\s+and\s+contrast|deep\s+dive|step[\s-]+by[\s-]+step|analy[sz]e\s+thoroughly|multi[\s-]?file|rewrite\s+entire)\b/i;

const MEDIUM_COMPLEXITY_RE =
  /\b(explain|fix|debug|why|how\s+does|convert|pseudocode|trace|summari[sz]e|implement|create|write\s+a|function|class|struct|pointer|reference|recursion|recursive|template|vector|map|sort|search|algorithm|bug|error|warning|compile|test\s+case|review|improve|check)\b/i;

/**
 * Automatically selects an appropriate Gemini thinking tier based on the user's
 * prompt complexity, active mode, diagnostics, and attached context, while respecting
 * per-model minimum thinking constraints.
 */
export function resolveAutoThinkingTier(
  model: string,
  input: AutoThinkingInput = {}
): ResolvedThinkingTier {
  const prompt = (input.prompt ?? '').trim();
  const promptLen = prompt.length;

  let tier: ResolvedThinkingTier;

  if (
    input.agentMode === 'agent_repair' ||
    input.taskIntent === 'code_vs_doc' ||
    HIGH_COMPLEXITY_RE.test(prompt) ||
    promptLen >= 450 ||
    (input.hasDiagnostics && (promptLen >= 180 || (input.codeLength ?? 0) >= 3500)) ||
    (input.hasDocuments && promptLen >= 220)
  ) {
    tier = 'high';
  } else if (
    input.hasDiagnostics ||
    input.hasDocuments ||
    input.hasImages ||
    input.agentMode === 'socratic_tutor' ||
    MEDIUM_COMPLEXITY_RE.test(prompt) ||
    promptLen >= 120 ||
    (input.codeLength ?? 0) >= 1500
  ) {
    tier = 'medium';
  } else if (promptLen >= 45 || (input.turnCount ?? 0) >= 4) {
    tier = 'low';
  } else {
    tier = 'minimal';
  }

  if (tier === 'minimal' && !supportsMinimalThinking(model)) {
    return 'low';
  }
  return tier;
}

/**
 * Normalizes deprecated/aliased or unsupported Gemini model identifiers to one of
 * the 4 active Gemini models. Falls back to `DEFAULT_GEMINI_CHAT_MODEL` when blank or unknown.
 */
export function normalizeGeminiModel(model?: string | null): string {
  const trimmed = (model ?? '').trim();
  if (!trimmed) {
    return DEFAULT_GEMINI_CHAT_MODEL;
  }
  const lower = trimmed.toLowerCase();
  const mapped = DEPRECATED_MODEL_ALIASES[lower] ?? lower;
  return ACTIVE_GEMINI_MODEL_IDS.has(mapped) ? mapped : DEFAULT_GEMINI_CHAT_MODEL;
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
    'gemini-4-hydrogen',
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
