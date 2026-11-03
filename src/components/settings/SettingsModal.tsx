import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Key,
  Shield,
  Cpu,
  Eye,
  EyeOff,
  Check,
  Sparkles,
  Globe,
  Info,
  Sliders,
  Bot,
  Terminal,
  Zap,
  Lock,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { AgentSettings, LLMProvider } from '../../types';
import { encryptSecret, decryptSecret } from '../../utils/cryptoVault';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AgentSettings;
  onSaveSettings: (newSettings: AgentSettings) => void;
}

export interface ModelOption {
  id: string;
  name: string;
  badge: string;
  speed: 'ultra-fast' | 'fast' | 'standard';
  description: string;
  requiresPaidTier?: boolean;
}

export const PROVIDER_MODELS: Record<LLMProvider, ModelOption[]> = {
  gemini: [
    {
      id: 'gemini-3.5-flash-lite',
      name: 'Gemini 3.5 Flash-Lite',
      badge: '⚡ Ultra-Fast (~300ms) • Free & Paid',
      speed: 'ultra-fast',
      description: 'Sub-second real-time code watcher & snappy copilot. Recommended default for all users.',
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
      description: 'Rock-solid stable production model with deterministic tool execution.',
      requiresPaidTier: false,
    },
    {
      id: 'gemini-4-argon',
      name: 'Gemini 4 Argon',
      badge: '🧠 Frontier Reasoning (Paid Only)',
      speed: 'standard',
      description: 'Flagship deep reasoning model. Unavailable on Google Free tier; requires paid billing.',
      requiresPaidTier: true,
    },
  ],
  anthropic: [
    {
      id: 'claude-haiku-5-5',
      name: 'Claude Haiku 5.5',
      badge: '⚡ Ultra-Fast (~250ms)',
      speed: 'ultra-fast',
      description: 'Latest 2026/2027 ultra-low latency code generation and snappy conversational responses.',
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

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
}) => {
  const [provider, setProvider] = useState<LLMProvider>(settings.provider || 'gemini');
  const [model, setModel] = useState<string>(settings.model || 'gemini-3.5-flash-lite');
  const [rawKey, setRawKey] = useState<string>('');
  const [customEndpoint, setCustomEndpoint] = useState<string>(settings.customEndpoint || '');
  const [showKey, setShowKey] = useState<boolean>(false);
  const [watchMode, setWatchMode] = useState<boolean>(settings.watchMode ?? true);
  const [remoteControlEnabled, setRemoteControlEnabled] = useState<boolean>(
    settings.remoteControlEnabled ?? false
  );
  const [debounceMs, setDebounceMs] = useState<number>(settings.debounceMs || 600);
  const [isSaved, setIsSaved] = useState<boolean>(false);

  // Validation State
  const [isValidatingKey, setIsValidatingKey] = useState<boolean>(false);
  const [keyValidationStatus, setKeyValidationStatus] = useState<{
    valid?: boolean;
    tier?: 'free' | 'paid' | 'custom' | 'unverified';
    error?: string;
    disabledModelIds: string[];
  }>({ disabledModelIds: [] });

  const validateTimerRef = useRef<any>(null);

  // Load decrypted key and endpoint on open
  useEffect(() => {
    if (isOpen) {
      const activeProv = settings.provider || 'gemini';
      setProvider(activeProv);
      setModel(settings.model || 'gemini-3.5-flash-lite');
      setWatchMode(settings.watchMode ?? true);
      setRemoteControlEnabled(settings.remoteControlEnabled ?? false);
      setDebounceMs(settings.debounceMs || 600);
      setIsSaved(false);

      const savedKeyEnc = localStorage.getItem(`cpp_studio_key_${activeProv}`);
      if (savedKeyEnc) {
        decryptSecret(savedKeyEnc).then((dec) => {
          setRawKey(dec);
          validateKey(activeProv, dec, settings.customEndpoint);
        });
      } else {
        setRawKey(settings.apiKey || '');
        if (settings.apiKey) {
          validateKey(activeProv, settings.apiKey, settings.customEndpoint);
        }
      }

      const savedEndpointEnc = localStorage.getItem(`cpp_studio_endpoint_${activeProv}`);
      if (savedEndpointEnc) {
        decryptSecret(savedEndpointEnc).then((dec) => setCustomEndpoint(dec));
      } else {
        setCustomEndpoint(settings.customEndpoint || '');
      }
    }
  }, [isOpen, settings]);

  const validateKey = async (targetProv: LLMProvider, key: string, endpoint?: string) => {
    if (!key || !key.trim()) {
      setKeyValidationStatus({ tier: 'unverified', disabledModelIds: [] });
      return;
    }

    setIsValidatingKey(true);
    try {
      const res = await fetch('/api/agent/validate-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: targetProv,
          apiKey: key.trim(),
          customEndpoint: endpoint?.trim() || undefined,
        }),
      });

      const data = await res.json();
      const disabledIds = (data.disabledModels || []).map((m: any) => m.id);

      setKeyValidationStatus({
        valid: data.valid,
        tier: data.tier,
        error: data.error,
        disabledModelIds: disabledIds,
      });

      // Auto-switch to fast supported model if currently selected model is disabled for this key
      if (disabledIds.includes(model)) {
        setModel(data.defaultModel || 'gemini-3.5-flash-lite');
      }
    } catch (err: any) {
      setKeyValidationStatus({
        valid: false,
        error: err.message,
        disabledModelIds: [],
      });
    } finally {
      setIsValidatingKey(false);
    }
  };

  const handleKeyChange = (val: string) => {
    setRawKey(val);
    if (validateTimerRef.current) clearTimeout(validateTimerRef.current);
    validateTimerRef.current = setTimeout(() => {
      validateKey(provider, val, customEndpoint);
    }, 600);
  };

  if (!isOpen) return null;

  const handleProviderChange = async (newProv: LLMProvider) => {
    setProvider(newProv);
    const defaultModel = PROVIDER_MODELS[newProv][0]?.id || 'default';
    setModel(defaultModel);

    // Load key for new provider
    const encKey = localStorage.getItem(`cpp_studio_key_${newProv}`);
    if (encKey) {
      const dec = await decryptSecret(encKey);
      setRawKey(dec);
      validateKey(newProv, dec, customEndpoint);
    } else {
      setRawKey('');
      setKeyValidationStatus({ tier: 'unverified', disabledModelIds: [] });
    }

    const encEp = localStorage.getItem(`cpp_studio_endpoint_${newProv}`);
    if (encEp) {
      const dec = await decryptSecret(encEp);
      setCustomEndpoint(dec);
    } else {
      setCustomEndpoint('');
    }
  };

  const handleSave = async () => {
    if (rawKey.trim()) {
      const encryptedKey = await encryptSecret(rawKey.trim());
      localStorage.setItem(`cpp_studio_key_${provider}`, encryptedKey);
    } else {
      localStorage.removeItem(`cpp_studio_key_${provider}`);
    }

    if (customEndpoint.trim()) {
      const encryptedEp = await encryptSecret(customEndpoint.trim());
      localStorage.setItem(`cpp_studio_endpoint_${provider}`, encryptedEp);
    } else {
      localStorage.removeItem(`cpp_studio_endpoint_${provider}`);
    }

    onSaveSettings({
      provider,
      model,
      apiKey: rawKey.trim(),
      customEndpoint: customEndpoint.trim(),
      watchMode,
      debounceMs,
      remoteControlEnabled,
    });

    setIsSaved(true);
    setTimeout(() => {
      onClose();
    }, 350);
  };

  const availableModels = PROVIDER_MODELS[provider] || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200">
      <div className="w-full max-w-xl max-h-[92vh] flex flex-col liquid-glass rounded-3xl border border-white/[0.12] shadow-2xl overflow-hidden font-sans">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] bg-white/[0.02]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-300">
              <Sparkles size={18} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white tracking-tight flex items-center gap-2">
                AI Studio &amp; Multi-Model Engine
                <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                  Sub-Second Speed
                </span>
              </h2>
              <p className="text-[11px] text-[#94a3b8]">
                Real-time active models, key verification &amp; automatic high-demand fallbacks
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white transition"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <div className="p-6 space-y-5 overflow-y-auto custom-scrollbar flex-1">
          {/* Provider Selection */}
          <div>
            <label className="text-xs font-semibold text-white/90 mb-2 flex items-center gap-1.5">
              <Cpu size={14} className="text-cyan-400" />
              <span>AI Provider</span>
            </label>
            <div className="grid grid-cols-4 gap-2">
              {(['gemini', 'anthropic', 'openai', 'ollama'] as LLMProvider[]).map((prov) => {
                const isActive = provider === prov;
                const labels: Record<LLMProvider, string> = {
                  gemini: 'Google Gemini',
                  anthropic: 'Claude',
                  openai: 'OpenAI',
                  ollama: 'Ollama Local',
                };
                return (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => handleProviderChange(prov)}
                    className={`py-2 px-2.5 rounded-xl border text-xs font-semibold transition flex flex-col items-center gap-1 ${
                      isActive
                        ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200 shadow-md shadow-cyan-900/30'
                        : 'bg-white/[0.02] border-white/[0.08] text-[#94a3b8] hover:bg-white/[0.05] hover:text-white'
                    }`}
                  >
                    <span>{labels[prov]}</span>
                    {prov === 'gemini' && (
                      <span className="text-[9px] font-mono text-cyan-400/90 font-normal">Active Models</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Model Name & Presets with Real-Time Capability Badges */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-white/90 flex items-center gap-1.5">
                <Sliders size={14} className="text-purple-400" />
                <span>Active Model Selection</span>
              </label>
              <div className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                <Zap size={12} className="text-amber-400" />
                <span>Silent Fallback Protected</span>
              </div>
            </div>

            {/* Model Card Grid */}
            <div className="space-y-2">
              {availableModels.map((opt) => {
                const isSelected = model === opt.id;
                const isDisabled = keyValidationStatus.disabledModelIds.includes(opt.id);

                return (
                  <div
                    key={opt.id}
                    onClick={() => {
                      if (!isDisabled) setModel(opt.id);
                    }}
                    className={`p-3 rounded-2xl border transition relative ${
                      isDisabled
                        ? 'opacity-40 bg-black/20 border-white/[0.04] cursor-not-allowed'
                        : isSelected
                        ? 'bg-purple-500/15 border-purple-500/50 shadow-sm cursor-pointer'
                        : 'bg-white/[0.02] border-white/[0.08] hover:bg-white/[0.05] cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-3.5 h-3.5 rounded-full flex items-center justify-center border ${
                            isSelected
                              ? 'border-purple-400 bg-purple-500'
                              : 'border-white/30 bg-transparent'
                          }`}
                        >
                          {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </span>
                        <span className="text-xs font-bold text-white flex items-center gap-2">
                          {opt.name}
                          {isDisabled && (
                            <span className="text-[10px] font-mono font-normal text-amber-400 flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/20">
                              <Lock size={10} />
                              Unavailable on Free Key
                            </span>
                          )}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.1] text-cyan-300">
                        {opt.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#94a3b8] mt-1 pl-5.5 leading-snug">
                      {opt.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* API Key with Live Validation Badge */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-white/90 flex items-center gap-1.5">
                <Key size={14} className="text-amber-400" />
                <span>API Key</span>
              </label>

              {/* Validation Status Indicator */}
              <div className="flex items-center gap-1 text-[11px]">
                {isValidatingKey ? (
                  <span className="text-[#94a3b8] flex items-center gap-1 font-mono">
                    <RefreshCw size={11} className="animate-spin text-cyan-400" />
                    Validating key...
                  </span>
                ) : keyValidationStatus.valid ? (
                  <span className="text-emerald-400 flex items-center gap-1 font-mono">
                    <CheckCircle2 size={12} />
                    Verified ({keyValidationStatus.tier === 'paid' ? 'Paid Tier' : 'Free Tier'})
                  </span>
                ) : keyValidationStatus.error ? (
                  <span className="text-rose-400 flex items-center gap-1 font-mono">
                    <AlertTriangle size={12} />
                    {keyValidationStatus.error.slice(0, 28)}
                  </span>
                ) : (
                  <span className="text-[#94a3b8] flex items-center gap-1">
                    <Shield size={12} className="text-emerald-400" />
                    <span>AES-GCM Encrypted</span>
                  </span>
                )}
              </div>
            </div>

            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={rawKey}
                onChange={(e) => handleKeyChange(e.target.value)}
                placeholder={
                  provider === 'gemini'
                    ? 'AIzaSy... (Supports Free or Paid Keys)'
                    : provider === 'anthropic'
                    ? 'sk-ant-api03-...'
                    : provider === 'openai'
                    ? 'sk-...'
                    : 'Leave blank for local offline engine'
                }
                className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white placeholder-[#64748b] focus:outline-none focus:border-cyan-400/60"
              />
              <button
                type="button"
                onClick={() => setShowKey(!showKey)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#94a3b8] hover:text-white transition"
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          {/* High-Demand Auto-Fallback Notice */}
          <div className="p-3 rounded-2xl bg-cyan-950/20 border border-cyan-500/20 flex items-start gap-2.5 text-xs text-[#94a3b8]">
            <Zap size={16} className="text-cyan-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-cyan-200 font-semibold">Zero-Downtime Silent Fallback</div>
              <p className="text-[11px] leading-relaxed">
                If your selected model experiences Google rate limits (HTTP 429), high demand (HTTP 503), or a timeout, the compiler silently cascades to <strong>Gemini 3.5 Flash-Lite</strong> or local heuristic inspection without freezing your editor or displaying error dialogs.
              </p>
            </div>
          </div>

          {/* Custom Endpoint / Base URL (Optional) */}
          <div>
            <label className="text-xs font-semibold text-white/90 mb-1.5 flex items-center gap-1.5">
              <Globe size={14} className="text-blue-400" />
              <span>Custom Endpoint / Base URL (Optional)</span>
            </label>
            <input
              type="text"
              value={customEndpoint}
              onChange={(e) => setCustomEndpoint(e.target.value)}
              placeholder="e.g. https://gateway.ai.cloudflare.com/v1/... (leave blank for official API)"
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white placeholder-[#64748b] focus:outline-none focus:border-cyan-400/60"
            />
            <div className="mt-1.5 p-2.5 rounded-xl bg-white/[0.02] border border-white/[0.06] flex items-start gap-2">
              <Info size={14} className="text-cyan-400 mt-0.5 shrink-0" />
              <p className="text-[11px] text-[#94a3b8] leading-relaxed">
                Leave blank to connect directly to the official Google / Anthropic / OpenAI endpoints.
              </p>
            </div>
          </div>

          {/* Speed & Debounce Settings */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-white/90 flex items-center gap-1.5">
                <Zap size={14} className="text-amber-400" />
                <span>Typing Analysis Debounce (Speed Mode)</span>
              </label>
              <span className="text-xs font-mono text-cyan-300 font-bold">{debounceMs}ms</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { ms: 350, label: '⚡ Turbo (350ms)' },
                { ms: 600, label: '⚖️ Balanced (600ms)' },
                { ms: 1200, label: '🔋 Battery (1.2s)' },
              ].map((preset) => (
                <button
                  key={preset.ms}
                  type="button"
                  onClick={() => setDebounceMs(preset.ms)}
                  className={`py-1.5 px-2 rounded-xl border text-xs font-mono transition ${
                    debounceMs === preset.ms
                      ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                      : 'bg-white/[0.02] border-white/[0.08] text-[#94a3b8] hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Continuous Code Doctor Toggle */}
          <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-300">
                <Terminal size={17} />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">Live Code Doctor Watcher</div>
                <div className="text-[11px] text-[#94a3b8]">
                  Continuous background anomaly detection using 0ms cached memory passes
                </div>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={watchMode}
                onChange={(e) => setWatchMode(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-10 h-5 bg-white/10 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
            </label>
          </div>

          {/* Remote Control Consent Toggle */}
          <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-300">
                <Bot size={17} />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">Agent Remote Control Takeover</div>
                <div className="text-[11px] text-[#94a3b8]">
                  Allow AI Agent to propose and execute editor edits or compiler runs
                </div>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={remoteControlEnabled}
                onChange={(e) => setRemoteControlEnabled(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-10 h-5 bg-white/10 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-purple-600"></div>
            </label>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-white/[0.08] bg-white/[0.02]">
          <div className="text-[11px] text-[#94a3b8] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>Client-side AES-GCM Encrypted</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs text-[#94a3b8] hover:text-white transition"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-purple-600 hover:from-cyan-400 hover:to-purple-500 text-xs font-semibold text-white shadow-lg shadow-purple-900/40 transition active:scale-95"
            >
              {isSaved ? <Check size={14} /> : null}
              <span>{isSaved ? 'Encrypted & Saved!' : 'Save & Encrypt'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
