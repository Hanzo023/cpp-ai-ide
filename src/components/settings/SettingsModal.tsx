import React, { useState, useEffect } from 'react';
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
} from 'lucide-react';
import { AgentSettings, LLMProvider } from '../../types';
import { encryptSecret, decryptSecret } from '../../utils/cryptoVault';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AgentSettings;
  onSaveSettings: (newSettings: AgentSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
}) => {
  const [provider, setProvider] = useState<LLMProvider>(settings.provider || 'gemini');
  const [model, setModel] = useState<string>(settings.model || 'gemini-3.8-flash');
  const [rawKey, setRawKey] = useState<string>('');
  const [customEndpoint, setCustomEndpoint] = useState<string>(settings.customEndpoint || '');
  const [showKey, setShowKey] = useState<boolean>(false);
  const [watchMode, setWatchMode] = useState<boolean>(settings.watchMode ?? true);
  const [remoteControlEnabled, setRemoteControlEnabled] = useState<boolean>(
    settings.remoteControlEnabled ?? false
  );
  const [debounceMs, setDebounceMs] = useState<number>(settings.debounceMs || 800);
  const [isSaved, setIsSaved] = useState<boolean>(false);

  // Preset models for each provider
  const providerModels: Record<LLMProvider, string[]> = {
    gemini: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'],
    anthropic: ['claude-3-7-sonnet', 'claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
    openai: ['gpt-4o', 'gpt-4o-mini', 'deepseek-chat', 'o1-mini'],
    ollama: ['qwen2.5-coder:7b', 'codellama:13b', 'deepseek-coder:6.7b'],
  };

  // Load decrypted key and endpoint on open
  useEffect(() => {
    if (isOpen) {
      setProvider(settings.provider || 'gemini');
      setModel(settings.model || 'gemini-3.8-flash');
      setWatchMode(settings.watchMode ?? true);
      setRemoteControlEnabled(settings.remoteControlEnabled ?? false);
      setDebounceMs(settings.debounceMs || 800);
      setIsSaved(false);

      const activeProv = settings.provider || 'gemini';
      const savedKeyEnc = localStorage.getItem(`cpp_studio_key_${activeProv}`);
      if (savedKeyEnc) {
        decryptSecret(savedKeyEnc).then((dec) => setRawKey(dec));
      } else {
        setRawKey(settings.apiKey || '');
      }

      const savedEndpointEnc = localStorage.getItem(`cpp_studio_endpoint_${activeProv}`);
      if (savedEndpointEnc) {
        decryptSecret(savedEndpointEnc).then((dec) => setCustomEndpoint(dec));
      } else {
        setCustomEndpoint(settings.customEndpoint || '');
      }
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleProviderChange = async (newProv: LLMProvider) => {
    setProvider(newProv);
    const defaultModel = providerModels[newProv][0] || 'default';
    setModel(defaultModel);

    // Load key for new provider
    const encKey = localStorage.getItem(`cpp_studio_key_${newProv}`);
    if (encKey) {
      const dec = await decryptSecret(encKey);
      setRawKey(dec);
    } else {
      setRawKey('');
    }

    // Load custom endpoint for new provider
    const encEp = localStorage.getItem(`cpp_studio_endpoint_${newProv}`);
    if (encEp) {
      const dec = await decryptSecret(encEp);
      setCustomEndpoint(dec);
    } else {
      setCustomEndpoint('');
    }
  };

  const handleSave = async () => {
    // Encrypt key with AES-GCM before saving to localStorage
    if (rawKey.trim()) {
      const encryptedKey = await encryptSecret(rawKey.trim());
      localStorage.setItem(`cpp_studio_key_${provider}`, encryptedKey);
    } else {
      localStorage.removeItem(`cpp_studio_key_${provider}`);
    }

    // Encrypt custom endpoint before saving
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200">
      <div className="w-full max-w-xl liquid-glass rounded-3xl border border-white/[0.12] shadow-2xl overflow-hidden font-sans">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] bg-white/[0.02]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-500/30 flex items-center justify-center text-purple-300">
              <Sparkles size={18} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white tracking-tight flex items-center gap-2">
                Liquid Glass AI Vault &amp; Settings
                <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">
                  AES-256
                </span>
              </h2>
              <p className="text-[11px] text-[#94a3b8]">
                Multi-provider models, client-side encryption &amp; custom endpoints
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg hover:bg-white/[0.08] text-[#94a3b8] hover:text-white flex items-center justify-center transition"
          >
            <X size={16} />
          </button>
        </div>

        {/* Form Body */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Provider Selection */}
          <div>
            <label className="text-xs font-semibold text-white/90 mb-2 flex items-center gap-1.5">
              <Cpu size={14} className="text-cyan-400" />
              <span>Active AI Provider</span>
            </label>
            <div className="grid grid-cols-4 gap-2">
              {(['gemini', 'anthropic', 'openai', 'ollama'] as LLMProvider[]).map((prov) => {
                const isSelected = provider === prov;
                const labels: Record<LLMProvider, string> = {
                  gemini: 'Google Gemini',
                  anthropic: 'Claude',
                  openai: 'OpenAI / Custom',
                  ollama: 'Offline / Ollama',
                };
                return (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => handleProviderChange(prov)}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-medium transition-all text-center ${
                      isSelected
                        ? 'bg-gradient-to-br from-cyan-500/20 to-purple-500/20 border-cyan-400/50 text-white shadow-lg shadow-cyan-950/40'
                        : 'bg-white/[0.02] border-white/[0.08] text-[#94a3b8] hover:text-white hover:bg-white/[0.05]'
                    }`}
                  >
                    {labels[prov]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Model Name & Presets */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-white/90 flex items-center gap-1.5">
                <Sliders size={14} className="text-purple-400" />
                <span>Model Name / Preset</span>
              </label>
              <div className="flex items-center gap-1">
                {providerModels[provider].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setModel(preset)}
                    className={`text-[10px] px-2 py-0.5 rounded font-mono transition ${
                      model === preset
                        ? 'bg-purple-500/30 text-purple-200 border border-purple-500/40'
                        : 'bg-white/[0.04] text-[#94a3b8] hover:text-white'
                    }`}
                  >
                    {preset.replace(/^(gemini-|claude-)/, '')}
                  </button>
                ))}
              </div>
            </div>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="e.g. gemini-3.8-flash"
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white placeholder-[#64748b] focus:outline-none focus:border-cyan-400/60"
            />
          </div>

          {/* API Key */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-white/90 flex items-center gap-1.5">
                <Key size={14} className="text-amber-400" />
                <span>Personal API Key</span>
              </label>
              <span className="text-[11px] text-[#94a3b8] flex items-center gap-1">
                <Shield size={12} className="text-emerald-400" />
                <span>W3C SubtleCrypto AES-GCM Encrypted</span>
              </span>
            </div>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={rawKey}
                onChange={(e) => setRawKey(e.target.value)}
                placeholder={
                  provider === 'gemini'
                    ? 'AIzaSy...'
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
              placeholder="e.g. https://gateway.ai.cloudflare.com/v1/... or https://custom-proxy.internal"
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/[0.1] text-xs font-mono text-white placeholder-[#64748b] focus:outline-none focus:border-cyan-400/60"
            />
            {/* REQUIRED UI HELPER NOTE */}
            <div className="mt-2 p-3 rounded-xl bg-cyan-950/30 border border-cyan-500/25 flex items-start gap-2.5">
              <Info size={15} className="text-cyan-400 mt-0.5 flex-shrink-0" />
              <p className="text-[11px] text-cyan-200/90 leading-relaxed">
                <strong>Note:</strong> If you are using a normal official API key with no custom proxy,
                you do <strong>NOT</strong> need to type anything in the Custom Endpoint box—leave it blank
                and it will connect to the official API automatically.
              </p>
            </div>
          </div>

          {/* Remote Control Consent Toggle */}
          <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-300">
                <Bot size={17} />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">
                  Agent Remote Control Takeover
                </div>
                <div className="text-[11px] text-[#94a3b8]">
                  Allow AI Agent to edit code, execute compiler, and switch tabs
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

          {/* Watch Mode Continuous Inspection */}
          <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-300">
                <Terminal size={17} />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">
                  Live Code Doctor Watcher
                </div>
                <div className="text-[11px] text-[#94a3b8]">
                  Continuous background anomaly detection as you type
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
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-white/[0.08] bg-white/[0.02]">
          <div className="text-[11px] text-[#94a3b8] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>Zero-leak client-side encryption</span>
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
