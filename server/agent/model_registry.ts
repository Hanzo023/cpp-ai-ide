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
      id: 'gemini-3.5-flash-lite',
      name: 'Gemini 3.5 Flash-Lite',
      badge: '⚡ Ultra-Fast / Free & Paid',
      speed: 'ultra-fast',
      description: 'Sub-second latency (~300ms) with high throughput. Perfect for real-time live code inspection & instant chat.',
      isDefault: true,
      requiresPaidTier: false,
    },
    {
      id: 'gemini-3.8-flash',
      name: 'Gemini 3.8 Flash',
      badge: '🚀 Flagship Workhorse',
      speed: 'fast',
      description: 'Balanced frontier intelligence for complex code generation, refactoring, and multi-file debugging.',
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
      id: 'claude-3-5-haiku-latest',
      name: 'Claude 3.5 Haiku',
      badge: '⚡ Ultra-Fast',
      speed: 'ultra-fast',
      description: 'Ultra-low latency code generation and snappy responses.',
      isDefault: true,
    },
    {
      id: 'claude-3-5-sonnet-latest',
      name: 'Claude 3.5 Sonnet',
      badge: '🚀 Frontier Coding',
      speed: 'fast',
      description: 'Top-tier code architecture, introspective refactoring, and deep debugging.',
    },
  ],
  openai: [
    {
      id: 'gpt-4o-mini',
      name: 'GPT-4o Mini',
      badge: '⚡ Ultra-Fast',
      speed: 'ultra-fast',
      description: 'Rapid inference and high concurrency for code diagnostics.',
      isDefault: true,
    },
    {
      id: 'gpt-4o',
      name: 'GPT-4o',
      badge: '🚀 Frontier Multimodal',
      speed: 'fast',
      description: 'Advanced multimodal reasoning and full-spectrum coding.',
    },
  ],
  ollama: [
    {
      id: 'qwen2.5-coder:7b',
      name: 'Qwen 2.5 Coder 7B',
      badge: '💻 Local C++ Specialist',
      speed: 'fast',
      description: 'Highly capable open-source model specialized in C++ development.',
      isDefault: true,
    },
    {
      id: 'deepseek-r1:7b',
      name: 'DeepSeek R1 7B',
      badge: '🧠 Local Reasoning',
      speed: 'standard',
      description: 'Open reasoning model for algorithmic introspection.',
    },
    {
      id: 'codellama:7b',
      name: 'CodeLlama 7B',
      badge: '🛡️ Local Generalist',
      speed: 'standard',
      description: 'Meta foundational coding model.',
    },
  ],
};

// High-demand and rate-limit silent fallback chains
export const SILENT_FALLBACK_CHAINS: Record<string, string> = {
  // Gemini hierarchy
  'gemini-4-argon': 'gemini-3.8-flash',
  'gemini-3.8-flash': 'gemini-3.5-flash-lite',
  'gemini-3.6-flash': 'gemini-3.5-flash-lite',
  // Deprecated aliases fallback to current generation
  'gemini-2.5-pro': 'gemini-3.8-flash',
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.0-flash': 'gemini-3.5-flash-lite',
  'gemini-1.5-pro': 'gemini-3.8-flash',
  'gemini-1.5-flash': 'gemini-3.5-flash-lite',

  // Anthropic hierarchy
  'claude-3-5-sonnet-latest': 'claude-3-5-haiku-latest',
  'claude-3-7-sonnet': 'claude-3-5-haiku-latest',

  // OpenAI hierarchy
  'gpt-4o': 'gpt-4o-mini',
};

export interface ValidateKeyResult {
  valid: boolean;
  provider: LLMProvider;
  tier: 'free' | 'paid' | 'custom' | 'unverified';
  supportedModels: string[];
  disabledModels: { id: string; reason: string }[];
  defaultModel: string;
  error?: string;
}

/**
 * Validates an API key against the provider and returns supported vs disabled models.
 */
export async function validateProviderKey(
  provider: LLMProvider,
  apiKey?: string,
  customEndpoint?: string
): Promise<ValidateKeyResult> {
  const models = ACTIVE_MODEL_REGISTRY[provider] || [];
  const defaultModel = models.find((m) => m.isDefault)?.id || models[0]?.id || 'default';

  if (!apiKey || !apiKey.trim()) {
    return {
      valid: false,
      provider,
      tier: 'unverified',
      supportedModels: [],
      disabledModels: models.map((m) => ({ id: m.id, reason: 'No API key provided' })),
      defaultModel,
      error: 'Please enter an API key.',
    };
  }

  const cleanKey = apiKey.trim();

  // 1. Google Gemini Validation
  if (provider === 'gemini') {
    try {
      const endpoint = customEndpoint
        ? `${customEndpoint.replace(/\/+$/, '')}/v1beta/models?key=${cleanKey}`
        : `https://generativelanguage.googleapis.com/v1beta/models?key=${cleanKey}`;

      const res = await fetch(endpoint, { method: 'GET', signal: AbortSignal.timeout(6000) });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        const errMsg = errorData?.error?.message || `HTTP ${res.status} authentication failure`;
        return {
          valid: false,
          provider: 'gemini',
          tier: 'unverified',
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

      // Check if key has access to paid frontier models like gemini-4-argon
      const hasArgon = remoteModelIds.has('gemini-4-argon');
      const tier: 'free' | 'paid' = hasArgon ? 'paid' : 'free';

      const supportedModels: string[] = [];
      const disabledModels: { id: string; reason: string }[] = [];

      for (const m of models) {
        if (m.requiresPaidTier && tier === 'free') {
          disabledModels.push({
            id: m.id,
            reason: 'Requires paid billing tier on Google Cloud / AI Studio. Unavailable on Free tier.',
          });
        } else {
          supportedModels.push(m.id);
        }
      }

      return {
        valid: true,
        provider: 'gemini',
        tier,
        supportedModels,
        disabledModels,
        defaultModel: 'gemini-3.5-flash-lite',
      };
    } catch (err: any) {
      return {
        valid: false,
        provider: 'gemini',
        tier: 'unverified',
        supportedModels: ['gemini-3.5-flash-lite'],
        disabledModels: [],
        defaultModel: 'gemini-3.5-flash-lite',
        error: `Network check failed: ${err.message || 'Timeout contacting Gemini API'}`,
      };
    }
  }

  // 2. Anthropic Validation
  if (provider === 'anthropic') {
    return {
      valid: cleanKey.startsWith('sk-ant-'),
      provider: 'anthropic',
      tier: 'paid',
      supportedModels: models.map((m) => m.id),
      disabledModels: [],
      defaultModel: 'claude-3-5-haiku-latest',
      error: cleanKey.startsWith('sk-ant-') ? undefined : 'Anthropic keys typically start with sk-ant-',
    };
  }

  // 3. OpenAI Validation
  if (provider === 'openai') {
    return {
      valid: cleanKey.startsWith('sk-'),
      provider: 'openai',
      tier: 'paid',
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
    supportedModels: models.map((m) => m.id),
    disabledModels: [],
    defaultModel: 'qwen2.5-coder:7b',
  };
}
