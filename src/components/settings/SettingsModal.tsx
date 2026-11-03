import React, { useState, useEffect } from 'react';
import { X, Key, Shield, Cpu, Eye, EyeOff, Check, Sparkles } from 'lucide-react';
import { AgentSettings, LLMProvider } from '../../types';
import { encryptApiKey, decryptApiKey } from '../../utils/cryptoVault';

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
  const [provider, setProvider] = useState<LLMProvider>(settings.provider);
  const [model, setModel] = useState<string>(settings.model);
  const [rawKey, setRawKey] = useState<string>('');
  const [showKey, setShowKey] = useState<boolean>(false);
  const [watchMode, setWatchMode] = useState<boolean>(settings.watchMode);
  const [debounceMs, setDebounceMs] = useState<number>(settings.debounceMs);
  const [isSaved, setIsSaved] = useState<boolean>(false);

  // Load decrypted key on open
  useEffect(() => {
    if (isOpen) {
      setProvider(settings.provider);
      setModel(settings.model);
      setWatchMode(settings.watchMode);
      setDebounceMs(settings.debounceMs);
      setIsSaved(false);

      const savedEncrypted = localStorage.getItem(`cpp_studio_key_${settings.provider}`);
      if (savedEncrypted) {
        decryptApiKey(savedEncrypted).then((dec) => setRawKey(dec));
      } else {
        setRawKey(settings.apiKey || '');
      }
    }
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleProviderChange = async (newProv: LLMProvider) => {
    setProvider(newProv);
    if (newProv === 'gemini') setModel('gemini-1.5-flash');
    else if (newProv === 'anthropic') setModel('claude-3-5-sonnet-latest');
    else if (newProv === 'openai') setModel('gpt-4o-mini');
    else setModel('local-engine');

    // Load key for this provider
    const enc = localStorage.getItem(`cpp_studio_key_${newProv}`);
    if (enc) {
      const dec = await decryptApiKey(enc);
      setRawKey(dec);
    } else {
      setRawKey('');
    }
  };

  const handleSave = async () => {
    let encrypted = '';
    if (rawKey.trim()) {
      encrypted = await encryptApiKey(rawKey.trim());
      localStorage.setItem(`cpp_studio_key_${provider}`, encrypted);
    } else {
      localStorage.removeItem(`cpp_studio_key_${provider}`);
    }

    onSaveSettings({
      provider,
      model,
      apiKey: rawKey.trim(),
      watchMode,
      debounceMs,
    });

    setIsSaved(true);
    setTimeout(() => {
      onClose();
    }, 400);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-lg bg-[#111726] border border-white/[0.1] rounded-2xl shadow-2xl overflow-hidden font-sans">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08] bg-[#0d131f]/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-ide-purple/20 border border-ide-purple/30 flex items-center justify-center text-ide-purple">
              <Sparkles size={17} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white tracking-tight">AI Agent &amp; Compiler Settings</h2>
              <p className="text-[11px] text-[#8b949e]">Configure AI providers and client-side encrypted key vault</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#8b949e] hover:text-white hover:bg-white/[0.06] transition"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 text-xs">
          {/* Provider Selection */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Cpu size={14} className="text-ide-accent" />
              Active AI Provider
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'anthropic', label: 'Anthropic Claude', badge: 'Sonnet 3.5' },
                { id: 'gemini', label: 'Google Gemini', badge: '1.5 Flash' },
                { id: 'openai', label: 'OpenAI', badge: 'GPT-4o' },
                { id: 'ollama', label: 'Offline Engine', badge: 'Zero Keys' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleProviderChange(p.id as LLMProvider)}
                  className={`p-3 rounded-xl border text-left transition flex flex-col justify-between ${
                    provider === p.id
                      ? 'border-ide-accent bg-ide-accent/15 text-white shadow-sm'
                      : 'border-white/[0.07] bg-[#0d131f] text-[#8b949e] hover:border-white/[0.15] hover:text-white'
                  }`}
                >
                  <span className="font-semibold text-xs">{p.label}</span>
                  <span className="text-[10px] opacity-70 mt-1">{p.badge}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Encrypted Key Input */}
          {provider !== 'ollama' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Key size={13} className="text-ide-purple" />
                  {provider.toUpperCase()} API Key
                </label>
                <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-mono">
                  <Shield size={11} /> AES-GCM Encrypted
                </span>
              </div>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  placeholder={`sk-... or paste your ${provider} key`}
                  value={rawKey}
                  onChange={(e) => setRawKey(e.target.value)}
                  className="w-full bg-[#090d16] border border-white/[0.1] rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-ide-accent font-mono pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  className="absolute right-3 top-2.5 text-[#8b949e] hover:text-white transition"
                >
                  {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <p className="text-[11px] text-[#8b949e] leading-relaxed">
                Your key is encrypted on this device using the W3C Web Cryptography API and stored safely in your browser. If empty, the server's environment key or the offline heuristic analyzer is used.
              </p>
            </div>
          )}

          {/* Watch Mode & Debounce */}
          <div className="pt-3 border-t border-white/[0.07] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-white block">Real-time Watch Mode</span>
                <span className="text-[11px] text-[#8b949e]">Analyzes AST &amp; memory continuously as you code</span>
              </div>
              <input
                type="checkbox"
                checked={watchMode}
                onChange={(e) => setWatchMode(e.target.checked)}
                className="w-4 h-4 rounded text-ide-accent cursor-pointer accent-ide-accent"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#8b949e]">Debounce Delay</span>
                <span className="text-white font-mono font-semibold">{debounceMs}ms</span>
              </div>
              <input
                type="range"
                min="400"
                max="2000"
                step="100"
                value={debounceMs}
                onChange={(e) => setDebounceMs(parseInt(e.target.value, 10))}
                className="w-full accent-ide-accent cursor-pointer h-1.5 bg-[#090d16] rounded-lg"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-white/[0.08] bg-[#0d131f]/60">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-medium text-[#8b949e] hover:text-white hover:bg-white/[0.06] transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-semibold text-white bg-ide-accent hover:bg-ide-accent/90 transition shadow-lg shadow-blue-500/20"
          >
            {isSaved ? <Check size={14} /> : null}
            {isSaved ? 'Saved!' : 'Save & Apply'}
          </button>
        </div>
      </div>
    </div>
  );
};
