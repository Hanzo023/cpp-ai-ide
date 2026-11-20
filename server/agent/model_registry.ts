import { LLMProvider } from '../../src/types';

export interface ModelMetadata {
  id: string;
  name: string;
  badge: string;
  speed: 'ultra-fast' | 'fast' | 'standard';
  description: string;
  isDefault?: boolean;
  requiresPaidTier?: boolean;
}

export const ACTIVE_MODEL_REGISTRY: Record<LLMProvider, ModelMetadata[]> = {
  gemini: [
    {
      id: 'gemini-3.8-flash',
      name: 'Gemini 3.8 Flash',
      badge: '🚀 Flagship Workhorse',
      speed: 'fast',
      description: 'Balanced frontier intelligence with adaptive thinking for general Q&A, research, and coding.',
      isDefault: true,
      requiresPaidTier: false,
    },
    {
      id: 'gemini-3.5-flash-lite',
      name: 'Gemini 3.5 Flash-Lite',
      badge: '⚡ Ultra-Fast (~300ms) • Free & Paid',
      speed: 'ultra-fast',
      description: 'Sub-second latency (~300ms) with high throughput. Perfect for real-time live code inspection & instant chat.',
      requiresPaidTier: false,
    },
    {
      id: 'gemini-3.6-flash',
      name: 'Gemini 3.6 Flash',
      badge: '🛡️ Stable Production',
      speed: 'fast',
      description: 'High-stability production model with robust deterministic tool execution.',
      requiresPaidTier: false,
    },
    {
      id: 'gemini-4-argon',
      name: 'Gemini 4 Argon',
      badge: '🧠 Frontier Reasoning (Paid Tier)',
      speed: 'standard',
      description: 'Flagship deep reasoning model. Requires paid billing enabled on Google Cloud / AI Studio.',
      requiresPaidTier: true,
    },
  ],
  anthropic: [
    {
      id: 'claude-haiku-5-5',
      name: 'Claude Haiku 5.5',
      badge: '⚡ Ultra-Fast (~250ms)',
      speed: 'ultra-fast',
      description: 'Latest 2026/2027 ultra-low latency code generation and snappy responses.',
      isDefault: true,
    },
    {
      id: 'claude-sonnet-5-5',
      name: 'Claude Sonnet 5.5',
      badge: '🚀 Frontier Coding Flagship',
      speed: 'fast',
      description: 'Top-tier code architecture, introspective refactoring, and deep debugging.',
    },
    {
      id: 'claude-sonnet-4-6',
      name: 'Claude Sonnet 4.6',
      badge: '🛡️ Stable Production',
      speed: 'fast',
      description: 'High-stability pinned snapshot generation.',
    },
    {
      id: 'claude-opus-5-5',
      name: 'Claude Opus 5.5',
      badge: '🧠 Deep System Architecture',
      speed: 'standard',
      description: 'Complex multi-step engineering and difficult algorithm design.',
    },
  ],
  openai: [
    {
      id: 'gpt-4o-mini',
      name: 'GPT-4o Mini',
      badge: '⚡ Ultra-Fast (~300ms)',
      speed: 'ultra-fast',
      description: 'Rapid inference and high concurrency for code diagnostics.',
      isDefault: true,
    },
    {
      id: 'o3-mini',
      name: 'OpenAI o3-mini',
      badge: '🧠 High-Speed STEM Reasoning',
      speed: 'fast',
      description: 'Specialized reasoning model for C++ algorithms, competitive programming, and math.',
    },
    {
      id: 'gpt-4o',
      name: 'GPT-4o',
      badge: '🚀 Frontier Multimodal Flagship',
      speed: 'fast',
      description: 'Advanced multimodal reasoning and full-spectrum coding.',
    },
    {
      id: 'o1',
      name: 'OpenAI o1',
      badge: '🧠 Deep Chain-of-Thought',
      speed: 'standard',
      description: 'Full-horizon complex reasoning and advanced debugging.',
    },
  ],
  ollama: [
    {
      id: 'qwen2.5-coder:7b',
      name: 'Qwen 2.5 Coder 7B',
      badge: '💻 #1 Open C++ Specialist',
      speed: 'fast',
      description: 'Top open-source model specialized in C++20, STL, templates, and memory safety.',
      isDefault: true,
    },
    {
      id: 'qwen2.5-coder:14b',
      name: 'Qwen 2.5 Coder 14B',
      badge: '🚀 High-Capacity C++ Refactorer',
      speed: 'fast',
      description: 'High-parameter model for multi-file C++ codebases and architectural refactoring.',
    },
    {
      id: 'deepseek-r1:7b',
      name: 'DeepSeek R1 7B',
      badge: '🧠 Local Reasoning & Concurrency',
      speed: 'standard',
      description: 'Open reasoning model for tricky pointer traps, data races, and algorithmic puzzles.',
    },
    {
      id: 'deepseek-r1:14b',
      name: 'DeepSeek R1 14B',
      badge: '🧠 Deep Local Reasoning',
      speed: 'standard',
      description: 'Advanced local chain-of-thought analysis for complex systems.',
    },
  ],
};

// High-demand and rate-limit silent fallback chains + legacy alias auto-routes
export const SILENT_FALLBACK_CHAINS: Record<string, string> = {
  // Gemini hierarchy
  'gemini-4-argon': 'gemini-3.8-flash',
  'gemini-3.8-flash': 'gemini-3.5-flash-lite',
  'gemini-3.6-flash': 'gemini-3.5-flash-lite',
  // Deprecated Gemini aliases fallback to current generation
  'gemini-2.5-pro': 'gemini-3.8-flash',
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash': 'gemini-3.5-flash-lite',
  'gemini-1.5-pro': 'gemini-3.8-flash',
  'gemini-1.5-flash': 'gemini-3.5-flash-lite',

  // Anthropic hierarchy & legacy alias auto-routes
  'claude-opus-5-5': 'claude-sonnet-5-5',
  'claude-sonnet-5-5': 'claude-haiku-5-5',
  'claude-sonnet-4-6': 'claude-haiku-5-5',
  'claude-3-7-sonnet-20250219': 'claude-sonnet-5-5',
  'claude-3-7-sonnet': 'claude-sonnet-5-5',
  'claude-3-5-sonnet-latest': 'claude-sonnet-5-5',
  'claude-3-5-sonnet-20241022': 'claude-sonnet-5-5',
  'claude-3-5-sonnet-20240620': 'claude-sonnet-5-5',
  'claude-3-5-haiku-latest': 'claude-haiku-5-5',
  'claude-3-5-haiku-20241022': 'claude-haiku-5-5',
  'claude-3-haiku-20240307': 'claude-haiku-5-5',
  'claude-3-opus-20240229': 'claude-opus-5-5',

  // OpenAI hierarchy & legacy alias auto-routes
  'o1': 'o3-mini',
  'o3-mini': 'gpt-4o-mini',
  'gpt-4o': 'gpt-4o-mini',
  'gpt-4.5-preview': 'gpt-4o',
  'gpt-4-turbo': 'gpt-4o-mini',
  'gpt-4': 'gpt-4o-mini',
  'gpt-3.5-turbo': 'gpt-4o-mini',
  'o1-mini': 'o3-mini',

  // Ollama deprecated alias auto-routes
  'codellama:7b': 'qwen2.5-coder:7b',
  'codellama:13b': 'qwen2.5-coder:14b',
  'deepseek-coder:6.7b': 'qwen2.5-coder:7b',
};

export type DetectedTier = 'free' | 'ai-pro-trial' | 'paid' | 'custom' | 'unverified';

export interface ValidateKeyResult {
  valid: boolean;
  provider: LLMProvider;
  tier: DetectedTier;
  tierName: string;
  supportedModels: string[];
  disabledModels: { id: string; reason: string }[];
  defaultModel: string;
  rateLimitRpm?: number;
  error?: string;
}

// Redact any sensitive API key patterns from diagnostics, logs, or error responses
export function redactSecrets(text: string): string {
  if (!text || typeof text !== 'string') return text;
  return text
    .replace(/AIza[0-9A-Za-z-_]{20,}/g, 'AIza[REDACTED]')
    .replace(/sk-ant-[0-9a-zA-Z_-]{20,}/g, 'sk-ant-[REDACTED]')
    .replace(/sk-[0-9a-zA-Z_-]{20,}/g, 'sk-[REDACTED]')
    .replace(/Bearer\s+[0-9a-zA-Z._-]+/gi, 'Bearer [REDACTED]');
}

/**
 * Validates an API key against the provider and returns supported vs disabled models.
 */
// Comprehensive SSRF Validation: Disallows internal loopback, private networks, cloud metadata, and integer IPs
export function isSafeEndpoint(urlStr: string, allowLoopback: boolean = false): boolean {
  try {
    const parsed = new URL(urlStr);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return false;
    }
    const isCloudProduction = Boolean(process.env.RENDER) && process.env.NODE_ENV === 'production';
    if (isCloudProduction && parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLoopback =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname === '::1' ||
      hostname === '::' ||
      hostname.startsWith('127.');

    // If running in local standalone / development mode (not multi-tenant Render cloud), loopback is safe
    if (isLoopback) {
      if (allowLoopback || !isCloudProduction || process.env.ALLOW_LOCAL_ENDPOINTS === 'true') {
        return true;
      }
      return false;
    }

    if (
      hostname === 'metadata.google.internal' ||
      hostname === 'instance-data' ||
      hostname.startsWith('10.') ||
      hostname.startsWith('192.168.') ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(hostname) ||
      hostname.startsWith('169.254.') ||
      hostname.startsWith('fe80:') ||
      hostname.startsWith('fc00:') ||
      hostname.startsWith('fd00:') ||
      /^\d+$/.test(hostname)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function validateProviderKey(
  provider: LLMProvider,
  apiKey?: string,
  customEndpoint?: string
): Promise<ValidateKeyResult> {
  const models = ACTIVE_MODEL_REGISTRY[provider] || [];
  const defaultModel = models.find((m) => m.isDefault)?.id || models[0]?.id || 'default';

  // Ollama (Local) does not require an API key
  if (provider === 'ollama') {
    const endpoint = customEndpoint?.trim() || 'http://127.0.0.1:11434';
    if (endpoint && !isSafeEndpoint(endpoint, true)) {
      return {
        valid: false,
        provider: 'ollama',
        tier: 'unverified',
        tierName: 'Unverified',
        supportedModels: [],
        disabledModels: models.map((m) => ({ id: m.id, reason: 'Restricted custom endpoint' })),
        defaultModel: 'qwen2.5-coder:7b',
        error: 'Custom endpoint rejected: private/internal addresses are not allowed on cloud.',
      };
    }
    return {
      valid: true,
      provider: 'ollama',
      tier: 'custom',
      tierName: 'Ollama Local (Offline / No Key)',
      rateLimitRpm: 120,
      supportedModels: models.map((m) => m.id),
      disabledModels: [],
      defaultModel: 'qwen2.5-coder:7b',
    };
  }

  if (!apiKey || !apiKey.trim()) {
    return {
      valid: false,
      provider,
      tier: 'unverified',
      tierName: 'Unverified',
      supportedModels: [],
      disabledModels: models.map((m) => ({ id: m.id, reason: 'No API key provided' })),
      defaultModel,
      error: 'Please enter an API key.',
    };
  }

  const cleanKey = apiKey.trim();

  // Validate custom endpoint against SSRF
  if (customEndpoint && customEndpoint.trim()) {
    if (!isSafeEndpoint(customEndpoint.trim())) {
      return {
        valid: false,
        provider,
        tier: 'unverified',
        tierName: 'Unverified',
        supportedModels: [],
        disabledModels: models.map((m) => ({ id: m.id, reason: 'Restricted custom endpoint' })),
        defaultModel,
        error: 'Custom endpoint rejected: private/internal addresses are not allowed.',
      };
    }
  }

  // Fast format validation: Gemini keys are at least 15 chars unless custom proxy is used
  if (provider === 'gemini' && cleanKey.length < 15 && !customEndpoint) {
    return {
      valid: false,
      provider: 'gemini',
      tier: 'unverified',
      tierName: 'Unverified',
      supportedModels: [],
      disabledModels: models.map((m) => ({ id: m.id, reason: 'Invalid Gemini API key format' })),
      defaultModel,
      error: 'Invalid Gemini API key format.',
    };
  }

  // 1. Google Gemini Validation
  if (provider === 'gemini') {
    try {
      const isCustom = Boolean(customEndpoint && customEndpoint.trim());
      const endpoint = isCustom
        ? `${customEndpoint!.trim().replace(/\/+$/, '')}/v1beta/models`
        : `https://generativelanguage.googleapis.com/v1beta/models`;

      // Pass API key via x-goog-api-key header to prevent query parameter URL leakage
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'x-goog-api-key': cleanKey,
        },
        signal: AbortSignal.timeout(6000),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        const rawErrMsg = errorData?.error?.message || `HTTP ${res.status} authentication failure`;
        const errMsg = redactSecrets(rawErrMsg);
        return {
          valid: false,
          provider: 'gemini',
          tier: 'unverified',
          tierName: 'Unverified',
          supportedModels: [],
          disabledModels: models.map((m) => ({ id: m.id, reason: errMsg })),
          defaultModel,
          error: errMsg.includes('API_KEY_INVALID') ? 'Invalid Gemini API Key.' : errMsg,
        };
      }

      const data: any = await res.json();
      const rawModelList: any[] = data.models || [];
      const remoteModelIds = new Set(
        rawModelList.map((m) => (m.name || '').replace(/^models\//, ''))
      );

      // Rate limit headers inspection
      const rateLimitHeader =
        res.headers.get('x-ratelimit-limit-requests') ||
        res.headers.get('x-goog-ratelimit-limit-requests');
      const rateLimitVal = rateLimitHeader ? parseInt(rateLimitHeader, 10) : undefined;

      const hasArgon = remoteModelIds.has('gemini-4-argon');
      const hasPro = Array.from(remoteModelIds).some((m) => m.includes('pro') || m.includes('argon'));

      let tier: DetectedTier = 'free';
      let tierName = 'Free Tier';
      let rateLimitRpm = 15;

      if (isCustom) {
        tier = 'custom';
        tierName = 'Custom Endpoint';
        rateLimitRpm = 60;
      } else if (rateLimitVal !== undefined) {
        if (rateLimitVal > 60) {
          tier = 'paid';
          tierName = 'Paid Tier (Pay-As-You-Go)';
          rateLimitRpm = rateLimitVal;
        } else if (hasPro || hasArgon) {
          // Google AI Pro Trial quota pacing
          tier = 'ai-pro-trial';
          tierName = 'Google AI Pro (Trial / Sub)';
          rateLimitRpm = Math.max(15, Math.min(rateLimitVal, 30));
        } else {
          tier = 'free';
          tierName = 'Free Tier';
          rateLimitRpm = 15;
        }
      } else {
        // Without high-concurrency billing confirmation headers, default keys that have Pro access to Google AI Pro (Trial)
        if (hasPro || hasArgon) {
          tier = 'ai-pro-trial';
          tierName = 'Google AI Pro (Trial / Sub)';
          rateLimitRpm = 30;
        } else {
          tier = 'free';
          tierName = 'Free Tier';
          rateLimitRpm = 15;
        }
      }

      const supportedModels: string[] = [];
      const disabledModels: { id: string; reason: string }[] = [];

      for (const m of models) {
        if (m.requiresPaidTier && tier === 'free') {
          disabledModels.push({
            id: m.id,
            reason: 'Requires Google AI Pro Trial or Paid Billing. Unavailable on Free tier.',
          });
        } else {
          supportedModels.push(m.id);
        }
      }

      return {
        valid: true,
        provider: 'gemini',
        tier,
        tierName,
        rateLimitRpm,
        supportedModels,
        disabledModels,
        defaultModel: 'gemini-3.5-flash-lite',
      };
    } catch (err: any) {
      return {
        valid: false,
        provider: 'gemini',
        tier: 'unverified',
        tierName: 'Unverified',
        supportedModels: ['gemini-3.5-flash-lite'],
        disabledModels: [],
        defaultModel: 'gemini-3.5-flash-lite',
        error: `Network check failed: ${redactSecrets(err.message || 'Timeout contacting Gemini API')}`,
      };
    }
  }

  // 2. Anthropic Validation
  if (provider === 'anthropic') {
    const isCustom = Boolean(customEndpoint && customEndpoint.trim());
    return {
      valid: cleanKey.startsWith('sk-ant-'),
      provider: 'anthropic',
      tier: isCustom ? 'custom' : 'paid',
      tierName: isCustom ? 'Custom Endpoint' : 'Paid Tier (Anthropic)',
      rateLimitRpm: 60,
      supportedModels: models.map((m) => m.id),
      disabledModels: [],
      defaultModel: 'claude-haiku-5-5',
      error: cleanKey.startsWith('sk-ant-') ? undefined : 'Anthropic keys typically start with sk-ant-',
    };
  }

  // 3. OpenAI Validation
  if (provider === 'openai') {
    const isCustom = Boolean(customEndpoint && customEndpoint.trim());
    return {
      valid: cleanKey.startsWith('sk-'),
      provider: 'openai',
      tier: isCustom ? 'custom' : 'paid',
      tierName: isCustom ? 'Custom Endpoint' : 'Paid Tier (OpenAI)',
      rateLimitRpm: 60,
      supportedModels: models.map((m) => m.id),
      disabledModels: [],
      defaultModel: 'gpt-4o-mini',
      error: cleanKey.startsWith('sk-') ? undefined : 'OpenAI keys typically start with sk-',
    };
  }

  // 4. Ollama (Local)
  return {
    valid: true,
    provider: 'ollama',
    tier: 'custom',
    tierName: 'Ollama Local / Custom',
    rateLimitRpm: 120,
    supportedModels: models.map((m) => m.id),
    disabledModels: [],
    defaultModel: 'qwen2.5-coder:7b',
  };
}

export const validateAndDetectTier = validateProviderKey;
