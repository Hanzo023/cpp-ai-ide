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
  Layers,
  Volume2,
  Sun,
  Moon,
  Palette,
  FastForward,
  ExternalLink,
  FileCode,
  FolderGit2,
} from 'lucide-react';
import { AgentSettings, LLMProvider, UserAITier } from '../../types';
import {
  saveVaultConfig,
  loadVaultConfig,
  maskApiKey,
  parseApiKeysInput,
  redactSecrets,
  VaultConfig,
} from '../../utils/cryptoVault';
import { getBubbleSoundEnabled, setBubbleSoundEnabled } from '../navbar/LiquidNavbar';
import { getStoredTheme, applyTheme, StudioTheme } from '../../utils/theme';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AgentSettings;
  onSaveSettings: (newSettings: AgentSettings) => void;
  isAdmin?: boolean;
  buildMode?: 'single' | 'multi';
  onToggleBuildMode?: (mode: 'single' | 'multi') => void;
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
      badge: 'Ultra-Fast (~300ms) • Free & Pro Trial',
      speed: 'ultra-fast',
      description: 'Sub-second real-time code watcher & snappy copilot. Recommended default for all users.',
      requiresPaidTier: false,
    },
    {
      id: 'gemini-3.8-flash',
      name: 'Gemini 3.8 Flash',
      badge: 'Flagship Workhorse',
      speed: 'fast',
      description: 'Balanced frontier intelligence for complex code generation, refactoring, and multi-file debugging.',
      requiresPaidTier: false,
    },
    {
      id: 'gemini-3.6-flash',
      name: 'Gemini 3.6 Flash',
      badge: 'Stable Production',
      speed: 'fast',
      description: 'Rock-solid stable production model with deterministic tool execution.',
      requiresPaidTier: false,
    },
    {
      id: 'gemini-4-argon',
      name: 'Gemini 4 Argon',
      badge: 'Frontier Reasoning (Pro / Paid)',
      speed: 'standard',
      description: 'Flagship deep reasoning model. Supported on Google AI Pro Trial & Paid Cloud billing.',
      requiresPaidTier: true,
    },
  ],
  anthropic: [
    {
      id: 'claude-haiku-5-5',
      name: 'Claude Haiku 5.5',
      badge: 'Ultra-Fast (~250ms)',
      speed: 'ultra-fast',
      description: 'Latest 2026/2027 ultra-low latency code generation and snappy conversational responses.',
    },
    {
      id: 'claude-sonnet-5-5',
      name: 'Claude Sonnet 5.5',
      badge: 'Frontier Coding Flagship',
      speed: 'fast',
      description: 'Top-tier code architecture, introspective refactoring, and deep debugging.',
    },
    {
      id: 'claude-sonnet-4-6',
      name: 'Claude Sonnet 4.6',
      badge: 'Stable Production',
      speed: 'fast',
      description: 'High-stability pinned snapshot generation.',
    },
    {
      id: 'claude-opus-5-5',
      name: 'Claude Opus 5.5',
      badge: 'Deep System Architecture',
      speed: 'standard',
      description: 'Complex multi-step engineering and difficult algorithm design.',
    },
  ],
  openai: [
    {
      id: 'gpt-4o-mini',
      name: 'GPT-4o Mini',
      badge: 'Ultra-Fast (~300ms)',
      speed: 'ultra-fast',
      description: 'Rapid inference and high concurrency for code diagnostics.',
    },
    {
      id: 'o3-mini',
      name: 'OpenAI o3-mini',
      badge: 'High-Speed STEM Reasoning',
      speed: 'fast',
      description: 'Specialized reasoning model for C++ algorithms, competitive programming, and math.',
    },
    {
      id: 'gpt-4o',
      name: 'GPT-4o',
      badge: 'Frontier Multimodal Flagship',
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
  isAdmin = false,
  buildMode = 'single',
  onToggleBuildMode,
}) => {
  const [provider, setProvider] = useState<LLMProvider>(settings.provider || 'gemini');
  const [model, setModel] = useState<string>(settings.model || 'gemini-3.5-flash-lite');
  const [rawKeyInput, setRawKeyInput] = useState<string>('');
  const [customEndpoint, setCustomEndpoint] = useState<string>(settings.customEndpoint || '');
  const [selectedTier, setSelectedTier] = useState<UserAITier>(settings.selectedTier || 'auto');
  const [showKey, setShowKey] = useState<boolean>(false);
  const [watchMode, setWatchMode] = useState<boolean>(settings.watchMode ?? true);
  const [remoteControlEnabled, setRemoteControlEnabled] = useState<boolean>(
    settings.remoteControlEnabled ?? false
  );
  const [debounceMs, setDebounceMs] = useState<number>(settings.debounceMs || 600);
  const [bubbleSoundEnabled, setBubbleSoundEnabledState] = useState<boolean>(getBubbleSoundEnabled);
  const [autoSkipIntro, setAutoSkipIntro] = useState<boolean>(() => {
    if (typeof settings.autoSkipIntro === 'boolean') return settings.autoSkipIntro;
    try {
      const minigame = localStorage.getItem('cpp_ide_auto_skip_minigame');
      const intro = localStorage.getItem('cpp_ide_auto_skip_intro');
      if (minigame !== null) {
        try {
          const parsed = JSON.parse(minigame);
          if (typeof parsed === 'boolean') return parsed;
        } catch {
          return minigame === 'true';
        }
      }
      if (intro !== null) {
        try {
          const parsed = JSON.parse(intro);
          if (typeof parsed === 'boolean') return parsed;
        } catch {
          return intro === 'true';
        }
      }
      return true;
    } catch {
      return true;
    }
  });
  const [settingsTab, setSettingsTab] = useState<'general' | 'ai' | 'copilot'>('general');
  const [isSaved, setIsSaved] = useState<boolean>(false);
  const [currentTheme, setCurrentTheme] = useState<StudioTheme>(getStoredTheme);

  const handleThemeChange = (newTheme: StudioTheme) => {
    setCurrentTheme(newTheme);
    applyTheme(newTheme);
  };

  // Validation State
  const [isValidatingKey, setIsValidatingKey] = useState<boolean>(false);
  const [keyValidationStatus, setKeyValidationStatus] = useState<{
    valid?: boolean;
    tier?: 'free' | 'ai-pro-trial' | 'paid' | 'custom' | 'unverified';
    tierName?: string;
    rateLimitRpm?: number;
    error?: string;
    disabledModelIds: string[];
  }>({ disabledModelIds: [] });

  const validateTimerRef = useRef<any>(null);

  // Load decrypted configuration from persistent IndexedDB v2 Vault on open
  useEffect(() => {
    if (isOpen) {
      loadVaultConfig().then((vaultConfig) => {
        const activeProv = (vaultConfig?.provider as LLMProvider) || settings.provider || 'gemini';
        setProvider(activeProv);
        setModel(vaultConfig?.preferredModel || settings.model || 'gemini-3.5-flash-lite');
        setWatchMode(settings.watchMode ?? true);
        setRemoteControlEnabled(settings.remoteControlEnabled ?? false);
        setDebounceMs(settings.debounceMs || 600);
        setSelectedTier(vaultConfig?.selectedTier || settings.selectedTier || 'auto');
        setIsSaved(false);

        const keys = vaultConfig?.apiKeys || (settings.apiKey ? [settings.apiKey] : []);
        const keyString = keys.join('\n');
        setRawKeyInput(keyString);

        const endpoint = vaultConfig?.customEndpoint || settings.customEndpoint || '';
        setCustomEndpoint(endpoint);

        if (keys.length > 0) {
          validateKey(activeProv, keys[0], endpoint);
        } else {
          setKeyValidationStatus({ tier: 'unverified', tierName: 'Unverified', disabledModelIds: [] });
        }
      });
    }
  }, [isOpen, settings]);

  const validateKey = async (targetProv: LLMProvider, key: string, endpoint?: string) => {
    if (!key || !key.trim()) {
      setKeyValidationStatus({ tier: 'unverified', tierName: 'Unverified', disabledModelIds: [] });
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
        tierName: data.tierName || (data.tier === 'ai-pro-trial' ? 'Google AI Pro (Trial)' : data.tier === 'paid' ? 'Paid Tier' : 'Free Tier'),
        rateLimitRpm: data.rateLimitRpm,
        error: data.error ? redactSecrets(data.error) : undefined,
        disabledModelIds: disabledIds,
      });

      // Auto-switch to fast supported model if currently selected model is disabled for this key
      if (disabledIds.includes(model)) {
        setModel(data.defaultModel || 'gemini-3.5-flash-lite');
      }
    } catch (err: any) {
      setKeyValidationStatus({
        valid: false,
        tier: 'unverified',
        tierName: 'Unverified',
        error: redactSecrets(err.message),
        disabledModelIds: [],
      });
    } finally {
      setIsValidatingKey(false);
    }
  };

  const handleKeyChange = (val: string) => {
    setRawKeyInput(val);
    const parsedKeys = parseApiKeysInput(val);
    const primaryKey = parsedKeys[0] || '';

    if (validateTimerRef.current) clearTimeout(validateTimerRef.current);
    validateTimerRef.current = setTimeout(() => {
      validateKey(provider, primaryKey, customEndpoint);
    }, 600);
  };

  if (!isOpen) return null;

  const handleProviderChange = async (newProv: LLMProvider) => {
    setProvider(newProv);
    const defaultModel = PROVIDER_MODELS[newProv][0]?.id || 'default';
    setModel(defaultModel);

    const vault = await loadVaultConfig();
    if (vault && vault.provider === newProv && vault.apiKeys.length > 0) {
      setRawKeyInput(vault.apiKeys.join('\n'));
      validateKey(newProv, vault.apiKeys[0], vault.customEndpoint);
    } else {
      setRawKeyInput('');
      setKeyValidationStatus({ tier: 'unverified', tierName: 'Unverified', disabledModelIds: [] });
    }
  };

  const handleSave = async () => {
    const parsedKeys = parseApiKeysInput(rawKeyInput);

    const vaultConfig: VaultConfig = {
      apiKeys: parsedKeys,
      customEndpoint: customEndpoint.trim(),
      selectedTier,
      preferredModel: model,
      provider,
    };

    // Encrypt into Non-Extractable Web Crypto IndexedDB vault
    await saveVaultConfig(vaultConfig);

    // Save bubble sound effect preference
    setBubbleSoundEnabled(bubbleSoundEnabled);

    try {
      localStorage.setItem('cpp_ide_auto_skip_minigame', JSON.stringify(autoSkipIntro));
      localStorage.setItem('cpp_ide_auto_skip_intro', JSON.stringify(autoSkipIntro));
      if (autoSkipIntro) {
        window.dispatchEvent(
          new CustomEvent('cpp_ide_auto_skip_minigame_changed', { detail: true })
        );
        window.dispatchEvent(
          new CustomEvent('cpp_ide_auto_skip_intro_changed', { detail: true })
        );
      }
    } catch {}

    onSaveSettings({
      provider,
      model,
      apiKey: parsedKeys[0] || '',
      apiKeys: parsedKeys,
      customEndpoint: customEndpoint.trim(),
      selectedTier,
      watchMode,
      debounceMs,
      remoteControlEnabled: isAdmin ? remoteControlEnabled : false,
      autoSkipIntro,
    });

    setIsSaved(true);
    setTimeout(() => {
      onClose();
    }, 350);
  };

  const availableModels = PROVIDER_MODELS[provider] || [];
  const parsedKeyList = parseApiKeysInput(rawKeyInput);
  const hasSavedKeys = parsedKeyList.length > 0;

  // Masked display representation when not revealing raw key
  const maskedDisplay = hasSavedKeys
    ? parsedKeyList.length === 1
      ? maskApiKey(parsedKeyList[0])
      : `${parsedKeyList.length} rotating keys: ${maskApiKey(parsedKeyList[0])} (+${parsedKeyList.length - 1} more)`
    : '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 dark:bg-black/75 backdrop-blur-md animate-in fade-in duration-200">
      <div className="w-full max-w-xl max-h-[92vh] flex flex-col liquid-glass rounded-3xl border border-ide-border shadow-2xl overflow-hidden font-sans">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-ide-border bg-ide-header/60 min-w-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
              <Sparkles size={16} />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-bold text-ide-text tracking-tight flex items-center gap-1.5 flex-wrap">
                <span>Hardware Vault &amp; Engine</span>
                <span className="text-[9px] uppercase font-mono px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-600 dark:text-cyan-300 border border-cyan-500/30">
                  AES-256
                </span>
              </h2>
              <p className="text-[10px] sm:text-[11px] text-ide-muted truncate">
                Web Crypto vault with rotating key manager
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-ide-hover text-ide-muted hover:text-ide-text transition shrink-0 ml-2"
          >
            <X size={18} />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 sm:gap-1.5 px-3 sm:px-6 py-2 border-b border-ide-border bg-ide-header/40 shrink-0 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setSettingsTab('general')}
            className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
              settingsTab === 'general'
                ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 shadow-sm'
                : 'text-ide-muted hover:text-ide-text hover:bg-ide-hover'
            }`}
          >
            <FastForward size={14} />
            <span className="hidden sm:inline">General &amp; Startup</span>
            <span className="sm:hidden">General</span>
          </button>
          <button
            type="button"
            onClick={() => setSettingsTab('ai')}
            className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
              settingsTab === 'ai'
                ? 'bg-purple-500/15 text-purple-400 border border-purple-500/30 shadow-sm'
                : 'text-ide-muted hover:text-ide-text hover:bg-ide-hover'
            }`}
          >
            <Key size={14} />
            <span className="hidden sm:inline">AI Provider &amp; Keys</span>
            <span className="sm:hidden">AI Keys</span>
          </button>
          <button
            type="button"
            onClick={() => setSettingsTab('copilot')}
            className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
              settingsTab === 'copilot'
                ? 'bg-indigo-500/15 text-indigo-400 border border-indigo-500/30 shadow-sm'
                : 'text-ide-muted hover:text-ide-text hover:bg-ide-hover'
            }`}
          >
            <Bot size={14} />
            <span className="hidden sm:inline">Copilot &amp; Automation</span>
            <span className="sm:hidden">Copilot</span>
          </button>
        </div>

        {/* Scrollable Form Body */}
        <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 overflow-y-auto custom-scrollbar flex-1">
          {settingsTab === 'general' && (
            <div className="space-y-4 animate-in fade-in duration-150">
              {/* Auto-Skip Intro & Mini-Game Toggle */}
              <div className="p-4 rounded-2xl bg-ide-surface/50 border border-ide-border flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
                    <FastForward size={18} />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-ide-text flex items-center gap-2">
                      Auto-Skip Tunnel Mini-Game
                      <span className="text-[10px] font-mono px-2 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30">
                        Skip Scroll Game
                      </span>
                    </div>
                    <div className="text-[11px] text-ide-muted mt-0.5">
                      Bypass the 3D scroll mini-game and jump directly into the workspace after preflight diagnostics checks complete
                    </div>
                  </div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0 ml-4">
                  <input
                    type="checkbox"
                    checked={autoSkipIntro}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setAutoSkipIntro(checked);
                      try {
                        localStorage.setItem('cpp_ide_auto_skip_minigame', JSON.stringify(checked));
                        localStorage.setItem('cpp_ide_auto_skip_intro', JSON.stringify(checked));
                        if (checked) {
                          window.dispatchEvent(
                            new CustomEvent('cpp_ide_auto_skip_minigame_changed', { detail: true })
                          );
                          window.dispatchEvent(
                            new CustomEvent('cpp_ide_auto_skip_intro_changed', { detail: true })
                          );
                        }
                      } catch {}
                    }}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-ide-border peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-purple-600"></div>
                </label>
              </div>

              {/* Appearance: Dark / Light Mode Selector */}
              <div className="p-4 rounded-2xl bg-ide-surface/50 border border-ide-border flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-500 dark:text-amber-300 shrink-0">
                    <Palette size={18} />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-ide-text">Appearance &amp; Theme</div>
                    <div className="text-[11px] text-ide-muted mt-0.5">
                      Toggle between Obsidian Dark Mode and Daylight Light Mode
                    </div>
                  </div>
                </div>
                <div className="flex items-center p-0.5 rounded-xl bg-ide-header border border-ide-border text-xs shrink-0">
                  <button
                    type="button"
                    onClick={() => handleThemeChange('dark')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition font-medium cursor-pointer ${
                      currentTheme === 'dark'
                        ? 'bg-purple-600/30 text-purple-200 border border-purple-400/40 shadow-sm'
                        : 'text-ide-muted hover:text-ide-text'
                    }`}
                  >
                    <Moon size={13} className="text-purple-400" />
                    <span>Dark</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleThemeChange('light')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition font-medium cursor-pointer ${
                      currentTheme === 'light'
                        ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-400/40 shadow-sm'
                        : 'text-ide-muted hover:text-ide-text'
                    }`}
                  >
                    <Sun size={13} className="text-amber-500" />
                    <span>Light</span>
                  </button>
                </div>
              </div>

              {/* Liquid Glass Bubble Sound Effect Toggle */}
              <div className="p-4 rounded-2xl bg-ide-surface/50 border border-ide-border flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-500/30 flex items-center justify-center text-cyan-500 dark:text-cyan-300 shrink-0">
                    <Volume2 size={18} />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-ide-text">Liquid Glass Bubble SFX</div>
                    <div className="text-[11px] text-ide-muted mt-0.5">
                      Synthesize real-time aquatic audio &quot;plip&quot; bubbles on tab &amp; panel switches
                    </div>
                  </div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0 ml-4">
                  <input
                    type="checkbox"
                    checked={bubbleSoundEnabled}
                    onChange={(e) => {
                      setBubbleSoundEnabledState(e.target.checked);
                      setBubbleSoundEnabled(e.target.checked);
                    }}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-ide-border peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-cyan-500"></div>
                </label>
              </div>

              {/* C++ Compilation Scope: Single File vs Multi-File */}
              <div className="p-4 rounded-2xl bg-ide-surface/50 border border-ide-border space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-cyan-500/20 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
                    <FileCode size={18} />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-ide-text flex items-center gap-2">
                      C++ Build &amp; Compilation Scope
                      <span className="text-[10px] font-mono px-2 py-0.2 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                        g++ / VM
                      </span>
                    </div>
                    <div className="text-[11px] text-ide-muted mt-0.5">
                      Choose whether clicking Run compiles only the active tab or links all workspace source files
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onToggleBuildMode?.('single')}
                    className={`p-3 rounded-xl border text-left transition flex flex-col justify-between ${
                      (buildMode || 'single') === 'single'
                        ? 'bg-cyan-500/10 border-cyan-500/40 text-white shadow-xs'
                        : 'bg-white/[0.02] border-ide-border text-ide-muted hover:text-ide-text hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-bold text-cyan-400 flex items-center gap-1.5">
                        <FileCode size={14} />
                        Single File (Active Tab)
                      </span>
                      <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                        Default
                      </span>
                    </div>
                    <p className="text-[10px] text-ide-muted leading-relaxed">
                      Compiles only the file currently open. Prevents <code>multiple definition of &apos;main&apos;</code> collisions when working on separate exercises (1.cpp, 2.cpp, 6.cpp).
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleBuildMode?.('multi')}
                    className={`p-3 rounded-xl border text-left transition flex flex-col justify-between ${
                      buildMode === 'multi'
                        ? 'bg-purple-500/10 border-purple-500/40 text-white shadow-xs'
                        : 'bg-white/[0.02] border-ide-border text-ide-muted hover:text-ide-text hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-bold text-purple-400 flex items-center gap-1.5">
                        <FolderGit2 size={14} />
                        Multi-File Project
                      </span>
                    </div>
                    <p className="text-[10px] text-ide-muted leading-relaxed">
                      Compiles and links all <code>.cpp</code> files in the workspace into a single unified binary. Best for projects with shared header and implementation files.
                    </p>
                  </button>
                </div>
              </div>
            </div>
          )}

          {settingsTab === 'ai' && (
            <div className="space-y-5 animate-in fade-in duration-150">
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
                <span>Zero-Downtime Fallback Protected</span>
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
                              Requires Pro Trial or Paid Key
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

          {/* PART 2: Explicit Tier Selection Pill */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-white/90 flex items-center gap-1.5">
                <Layers size={14} className="text-indigo-400" />
                <span>Google AI Quota Tier &amp; Rate Limiter</span>
              </label>
              <span className="text-[10px] font-mono text-cyan-400">
                {selectedTier === 'auto'
                  ? 'Auto-Pacing Active'
                  : selectedTier === 'ai-pro-trial'
                  ? 'Safe 15–30 RPM Pacing'
                  : selectedTier === 'paid'
                  ? 'High Concurrency'
                  : 'Standard 15 RPM'}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-black/40 border border-white/[0.08]">
              {[
                { id: 'auto', label: 'Auto-Detect', sub: 'Pro Trial Default' },
                { id: 'ai-pro-trial', label: 'Google AI Pro', sub: 'Trial / Sub' },
                { id: 'free', label: 'Free Tier', sub: 'Flash Focus' },
                { id: 'paid', label: 'Paid Tier', sub: 'Pay-As-You-Go' },
              ].map((tierOpt) => {
                const isCurrent = selectedTier === tierOpt.id;
                return (
                  <button
                    key={tierOpt.id}
                    type="button"
                    onClick={() => setSelectedTier(tierOpt.id as UserAITier)}
                    className={`py-1.5 px-2 rounded-xl text-center transition flex flex-col items-center ${
                      isCurrent
                        ? 'bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 shadow-sm'
                        : 'text-[#94a3b8] hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="text-[11px] font-bold leading-tight">{tierOpt.label}</span>
                    <span className="text-[9px] font-mono opacity-75">{tierOpt.sub}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* PART 1: Non-Extractable API Key Input with Zero-Leak Masking & Multi-Key Support */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-white/90 flex items-center gap-1.5">
                <Key size={14} className="text-amber-400" />
                <span>API Key(s) • Non-Destructive Rotating Pool</span>
              </label>

              {/* Validation Status Indicator */}
              <div className="flex items-center gap-1 text-[11px]">
                {isValidatingKey ? (
                  <span className="text-[#94a3b8] flex items-center gap-1 font-mono">
                    <RefreshCw size={11} className="animate-spin text-cyan-400" />
                    Validating...
                  </span>
                ) : keyValidationStatus.valid ? (
                  <span className="text-emerald-400 flex items-center gap-1 font-mono">
                    <CheckCircle2 size={12} />
                    {keyValidationStatus.tierName || (keyValidationStatus.tier === 'ai-pro-trial' ? 'Google AI Pro (Trial)' : keyValidationStatus.tier === 'paid' ? 'Paid Tier' : 'Free Tier')}
                  </span>
                ) : keyValidationStatus.error ? (
                  <span className="text-rose-400 flex items-center gap-1 font-mono" title={keyValidationStatus.error}>
                    <AlertTriangle size={12} />
                    {keyValidationStatus.error.slice(0, 30)}
                  </span>
                ) : (
                  <span className="text-[#94a3b8] flex items-center gap-1">
                    <Shield size={12} className="text-emerald-400" />
                    <span>Hardware Non-Extractable</span>
                  </span>
                )}
              </div>
            </div>

            {/* Zero-Leak Masked / Edit Input */}
            <div className="relative">
              {showKey ? (
                <textarea
                  value={rawKeyInput}
                  onChange={(e) => handleKeyChange(e.target.value)}
                  placeholder="Paste single key or multiple rotating keys (one per line or comma-separated)..."
                  rows={Math.max(2, Math.min(5, parsedKeyList.length || 2))}
                  className="w-full pl-3.5 pr-10 py-2 rounded-xl bg-black/40 border border-cyan-400/40 text-xs font-mono text-white placeholder-[#64748b] focus:outline-none custom-scrollbar"
                />
              ) : (
                <input
                  type="text"
                  readOnly={hasSavedKeys}
                  value={hasSavedKeys ? maskedDisplay : rawKeyInput}
                  onClick={() => !hasSavedKeys && setShowKey(true)}
                  onChange={(e) => handleKeyChange(e.target.value)}
                  placeholder="AIzaSy... (Supports single or multiple rotating keys)"
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white placeholder-[#64748b] focus:outline-none focus:border-cyan-400/60"
                />
              )}

              <button
                type="button"
                onClick={() => setShowKey(!showKey)}
                title={showKey ? 'Hide and mask keys' : 'Reveal and edit keys'}
                className="absolute right-3 top-2.5 text-[#94a3b8] hover:text-white transition"
              >
                {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>

            {/* Key Count & Rotation Hint */}
            <div className="flex items-center justify-between mt-1 text-[10px] text-[#94a3b8] font-mono px-1">
              <span>
                {parsedKeyList.length > 1
                  ? `🔄 ${parsedKeyList.length} rotating keys (round-robin with 60s 429 cooldown)`
                  : 'Supports multiple rotating keys separated by comma or newline'}
              </span>
              {showKey && hasSavedKeys && (
                <button
                  type="button"
                  onClick={() => setRawKeyInput('')}
                  className="text-red-400 hover:text-red-300 underline"
                >
                  Clear Keys
                </button>
              )}
            </div>

            {/* Free Google AI Studio Key Helper Box */}
            <div className="mt-2.5 p-3 rounded-2xl bg-cyan-950/30 border border-cyan-500/30 flex flex-col gap-1.5 text-xs text-cyan-200">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white flex items-center gap-1.5">
                  <Sparkles size={13} className="text-cyan-400" />
                  Need a free Gemini API key?
                </span>
                <a
                  href="https://aistudio.google.com/app/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 font-mono text-[10px] border border-cyan-400/40 transition active:scale-95"
                >
                  <span>Get Free Key</span>
                  <ExternalLink size={10} />
                </a>
              </div>
              <p className="text-[11px] text-cyan-200/80 leading-relaxed">
                Google AI Studio provides 100% free API keys (15 RPM, zero credit card required).
                1) Sign in at <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener noreferrer" className="underline hover:text-white">aistudio.google.com</a>, 2) Click &quot;Create API key&quot;, 3) Paste your key above and click Save.
              </p>
            </div>
          </div>

          {/* Zero-Downtime Silent Fallback Notice */}
          <div className="p-3 rounded-2xl bg-cyan-950/20 border border-cyan-500/20 flex items-start gap-2.5 text-xs text-[#94a3b8]">
            <Zap size={16} className="text-cyan-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-cyan-200 font-semibold">Zero-Downtime Silent Fallback &amp; Cooldown Guard</div>
              <p className="text-[11px] leading-relaxed">
                If an active key encounters rate limits (HTTP 429), it automatically transitions to a 60-second cooldown while the compiler seamlessly rotates to the next key. If high demand persists, it cascades to <strong>Gemini 3.5 Flash-Lite</strong> without interrupting your work.
              </p>
            </div>
          </div>

          {/* Custom Endpoint / Base URL (Optional) */}
          <div>
            <label className="text-xs font-semibold text-white/90 mb-1.5 flex items-center gap-1.5">
              <Globe size={14} className="text-blue-400" />
              <span>Custom Endpoint / Base URL (Optional &amp; Encrypted)</span>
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
                Persisted in the encrypted Web Crypto vault and forwarded with every agent request.
              </p>
            </div>
          </div>
        </div>
      )}

      {settingsTab === 'copilot' && (
        <div className="space-y-4 animate-in fade-in duration-150">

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
                { ms: 350, label: 'Turbo (350ms)' },
                { ms: 600, label: 'Balanced (600ms)' },
                { ms: 1200, label: 'Battery (1.2s)' },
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

          {/* Remote Control Consent Toggle (Admin Only) */}
          {isAdmin && (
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
          )}
        </div>
      )}
    </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-white/[0.08] bg-white/[0.02]">
          <div className="text-[11px] text-[#94a3b8] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>IndexedDB AES-GCM Encrypted (Non-Extractable)</span>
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
              className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white shadow-sm border border-cyan-500/30 transition active:scale-95"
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
