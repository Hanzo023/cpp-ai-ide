import React, { useEffect, useRef, useState } from 'react';
import { Check, KeyRound, Lock, Plus, RefreshCw, Shield, Trash2, X } from 'lucide-react';
import { DEFAULT_GEMINI_CHAT_MODEL, normalizeGeminiModel } from '@shared/geminiModels';
import { CPP_STANDARDS, PSEUDOCODE_DIALECTS } from '@shared/languages';
import type {
  AdminUnlockStatusResponse,
  BuildMode,
  CapabilitiesResponse,
  CppStandard,
  LLMProvider,
  PseudocodeDialectId,
  StorageMode,
} from '@shared/types';
import {
  getConfiguredBackendUrl,
  setConfiguredBackendUrl,
} from '@/services/apiClient';
import {
  deleteProviderKey,
  listProviderKeys,
  rotateProviderKey,
  saveProviderApiKey,
  setActiveProviderKey,
  type StoredApiKeyEntry,
} from '@/storage/cryptoVault';
import type { AISettings, AdminKeyLockState, ThemeMode } from '@/types/workbench';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  fontSize: number;
  onSetFontSize: (size: number) => void;
  storageMode: StorageMode;
  diskAvailable: boolean;
  onSetStorageMode: (mode: StorageMode) => void;
  aiSettings: AISettings;
  onUpdateAiSettings: (partial: Partial<AISettings>) => void;
  cppStandard: CppStandard;
  onSetCppStandard: (std: CppStandard) => void;
  buildMode: BuildMode;
  onSetBuildMode: (mode: BuildMode) => void;
  pseudocodeDialect: PseudocodeDialectId;
  onSetPseudocodeDialect: (dialect: PseudocodeDialectId) => void;
  capabilities: CapabilitiesResponse | null;
  onRefreshCapabilities?: () => void;
  adminKeyLock?: AdminKeyLockState | null;
  onUnlockAdminKey?: (password: string) => Promise<AdminUnlockStatusResponse>;
  onLockAdminKey?: () => Promise<AdminUnlockStatusResponse>;
}

type SettingsTab = 'general' | 'ai' | 'compiler';

const PROVIDERS: Array<{ id: LLMProvider; label: string; defaultModel: string }> = [
  { id: 'gemini', label: 'Google Gemini', defaultModel: DEFAULT_GEMINI_CHAT_MODEL },
  { id: 'anthropic', label: 'Anthropic Claude', defaultModel: 'claude-sonnet-4-20250514' },
  { id: 'openai', label: 'OpenAI', defaultModel: 'gpt-4o' },
  { id: 'ollama', label: 'Ollama (Local)', defaultModel: 'qwen2.5-coder:7b' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  theme,
  onSetTheme,
  fontSize,
  onSetFontSize,
  storageMode,
  diskAvailable,
  onSetStorageMode,
  aiSettings,
  onUpdateAiSettings,
  cppStandard,
  onSetCppStandard,
  buildMode,
  onSetBuildMode,
  pseudocodeDialect,
  onSetPseudocodeDialect,
  capabilities,
  onRefreshCapabilities,
  adminKeyLock,
  onUnlockAdminKey,
  onLockAdminKey,
}) => {
  const [tab, setTab] = useState<SettingsTab>('general');
  const [vaultKeys, setVaultKeys] = useState<StoredApiKeyEntry[]>([]);
  const [keyInput, setKeyInput] = useState('');
  const [keyLabel, setKeyLabel] = useState('');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [backendUrlInput, setBackendUrlInput] = useState(() => getConfiguredBackendUrl());
  const [backendSaved, setBackendSaved] = useState(false);
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [adminUnlockBusy, setAdminUnlockBusy] = useState(false);
  const [adminUnlockError, setAdminUnlockError] = useState<string | null>(null);
  const backendSavedTimerRef = useRef<number | null>(null);
  const vaultKeyInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const cppCap = capabilities?.languages.find((l) => l.id === 'cpp');
  const gppLabel = cppCap?.available && cppCap.version ? `g++ ${cppCap.version}` : 'g++';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (backendSavedTimerRef.current !== null) {
        window.clearTimeout(backendSavedTimerRef.current);
        backendSavedTimerRef.current = null;
      }
    };
  }, []);

  const refreshKeys = async (provider: LLMProvider, isCancelled?: () => boolean) => {
    try {
      const list = await listProviderKeys(provider);
      if (!isCancelled?.()) {
        setVaultKeys(list);
      }
    } catch (err) {
      if (!isCancelled?.()) {
        setVaultError(err instanceof Error ? err.message : 'Unable to read IndexedDB vault.');
      }
    }
  };

  useEffect(() => {
    if (!open) {
      setAdminPasswordInput('');
      setAdminUnlockError(null);
      return;
    }
    let cancelled = false;
    setBackendUrlInput(getConfiguredBackendUrl());
    onRefreshCapabilities?.();
    void refreshKeys(aiSettings.provider, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [open, aiSettings.provider]);

  if (!open) return null;

  const effectiveAdminLock = adminKeyLock ?? capabilities?.adminKeyLock ?? null;
  const isAdminKeyLocked = Boolean(effectiveAdminLock?.required && !effectiveAdminLock.unlocked);

  const handleAdminUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUnlockAdminKey || !adminPasswordInput || adminUnlockBusy) return;
    setAdminUnlockBusy(true);
    setAdminUnlockError(null);
    try {
      await onUnlockAdminKey(adminPasswordInput);
      if (mountedRef.current) {
        setAdminPasswordInput('');
        setAdminUnlockError(null);
      }
    } catch (err) {
      if (mountedRef.current) {
        setAdminUnlockError(
          err instanceof Error ? err.message : 'Unable to unlock server admin key.'
        );
      }
    } finally {
      if (mountedRef.current) {
        setAdminUnlockBusy(false);
      }
    }
  };

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim()) return;
    setVaultError(null);
    try {
      await saveProviderApiKey(
        aiSettings.provider,
        keyInput.trim(),
        keyLabel.trim() || undefined
      );
      setKeyInput('');
      setKeyLabel('');
      await refreshKeys(aiSettings.provider);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Failed to encrypt API key.');
    }
  };

  const serverKeyConfigured = capabilities?.aiServerKeysConfigured?.[aiSettings.provider] ?? false;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workbench Settings"
      data-testid="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <div
        className="absolute inset-0"
        style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 70%, transparent)' }}
        onClick={onClose}
      />

      <div className="relative z-10 flex max-h-[90dvh] w-full max-w-[min(560px,calc(100vw-16px))] flex-col overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
          <h2 className="text-sm font-semibold">Workbench Settings</h2>
          <button
            type="button"
            aria-label="Close settings"
            data-testid="settings-close-btn"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4">
          {(
            [
              { id: 'general', label: 'General' },
              { id: 'ai', label: 'AI & Vault' },
              { id: 'compiler', label: 'Compiler' },
            ] as Array<{ id: SettingsTab; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`settings-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`relative min-h-[44px] md:min-h-[40px] px-3 text-xs font-medium transition-colors ${
                tab === item.id
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {item.label}
              {tab === item.id && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--accent)]" />
              )}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[13px]">
          {tab === 'general' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Color Theme</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Synced across UI surfaces and Monaco Editor
                  </div>
                </div>
                <div className="inline-flex rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
                  {(['dark', 'light'] as ThemeMode[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      data-testid={`settings-theme-${t}`}
                      onClick={() => onSetTheme(t)}
                      className={`min-h-[44px] md:min-h-0 rounded px-3 py-1 capitalize ${
                        theme === t
                          ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Editor Font Size</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Monaco monospace font size ({fontSize}px)
                  </div>
                </div>
                <select
                  aria-label="Editor font size"
                  value={fontSize}
                  onChange={(e) => onSetFontSize(Number(e.target.value))}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                >
                  {[12, 13, 14, 15, 16, 18, 20].map((sz) => (
                    <option key={sz} value={sz}>
                      {sz}px
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Workspace Storage</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {diskAvailable
                      ? 'Save directly to local workspace/ or isolate in browser IndexedDB'
                      : 'Local disk disabled; edits stay isolated in browser IndexedDB'}
                  </div>
                </div>
                <select
                  aria-label="Storage Mode"
                  disabled={!diskAvailable}
                  value={storageMode}
                  onChange={(e) => onSetStorageMode(e.target.value as StorageMode)}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] disabled:opacity-50"
                >
                  <option value="disk">Local Disk (workspace/)</option>
                  <option value="indexeddb">Browser IndexedDB</option>
                </select>
              </div>

              <div className="space-y-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div>
                  <label
                    htmlFor="settings-backend-url-input"
                    className="block font-medium"
                  >
                    Backend Server URL Override
                  </label>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Optional — leave blank for same-origin or local proxy
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="settings-backend-url-input"
                    type="url"
                    value={backendUrlInput}
                    onChange={(e) => setBackendUrlInput(e.target.value)}
                    placeholder="https://your-docker-runner.example.com"
                    className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setConfiguredBackendUrl(backendUrlInput);
                      onUpdateAiSettings({ backendUrl: backendUrlInput });
                      onRefreshCapabilities?.();
                      setBackendSaved(true);
                      if (backendSavedTimerRef.current !== null) {
                        window.clearTimeout(backendSavedTimerRef.current);
                      }
                      backendSavedTimerRef.current = window.setTimeout(() => {
                        backendSavedTimerRef.current = null;
                        setBackendSaved(false);
                      }, 1500);
                    }}
                    className="inline-flex min-h-[44px] md:min-h-0 shrink-0 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    {backendSaved && <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />}
                    <span>Save</span>
                  </button>
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-4 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div>
                  <div className="font-medium">AI Background Watchdog</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Non-blocking logic/runtime trap hints after edit pauses
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={aiSettings.watchdogEnabled}
                  onChange={(e) => onUpdateAiSettings({ watchdogEnabled: e.target.checked })}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
            </div>
          )}

          {tab === 'ai' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    AI Provider
                  </span>
                  <select
                    data-testid="settings-provider-select"
                    value={aiSettings.provider}
                    onChange={(e) => {
                      const nextProvider = e.target.value as LLMProvider;
                      const defModel =
                        nextProvider === 'gemini'
                          ? capabilities?.aiDefaults?.geminiModel
                            ? normalizeGeminiModel(capabilities.aiDefaults.geminiModel)
                            : DEFAULT_GEMINI_CHAT_MODEL
                          : PROVIDERS.find((p) => p.id === nextProvider)?.defaultModel ??
                            DEFAULT_GEMINI_CHAT_MODEL;
                      onUpdateAiSettings({
                        provider: nextProvider,
                        model: defModel,
                        modelCustomized: false,
                      });
                    }}
                    className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    {PROVIDERS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Model ID
                    </span>
                    {aiSettings.provider === 'gemini' &&
                      capabilities?.aiDefaults?.geminiModel &&
                      (aiSettings.modelCustomized ||
                        aiSettings.model !== capabilities.aiDefaults.geminiModel) && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateAiSettings({
                              model: capabilities.aiDefaults!.geminiModel,
                              modelCustomized: false,
                            })
                          }
                          className="text-[11px] text-[var(--accent)] hover:underline"
                        >
                          Use .env ({capabilities.aiDefaults.geminiModel})
                        </button>
                      )}
                  </div>
                  <input
                    type="text"
                    value={aiSettings.model}
                    onChange={(e) =>
                      onUpdateAiSettings({ model: e.target.value, modelCustomized: true })
                    }
                    className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
                  />
                </label>
              </div>

              {/* Key Source (.env Sync vs Browser Vault) */}
              <div className="space-y-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[var(--text-primary)]">
                      API Key Source
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {aiSettings.keySource === 'vault'
                        ? serverKeyConfigured
                          ? 'Using your Browser Vault key (BYOK).'
                          : 'Using your Browser Vault key.'
                        : isAdminKeyLocked
                          ? 'Server admin key is locked — enter admin password or use your own key.'
                          : serverKeyConfigured
                            ? 'Synced with .env on the server — no browser key needed.'
                            : 'No key detected in .env for this provider; using Browser Vault.'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="inline-flex rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => onUpdateAiSettings({ keySource: 'env' })}
                        className={`rounded px-2 py-0.5 ${
                          aiSettings.keySource !== 'vault'
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Server .env
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateAiSettings({ keySource: 'vault' })}
                        className={`rounded px-2 py-0.5 ${
                          aiSettings.keySource === 'vault'
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Browser Vault
                      </button>
                    </div>
                    {effectiveAdminLock?.required && effectiveAdminLock.unlocked && onLockAdminKey && (
                      <button
                        type="button"
                        data-testid="settings-lock-admin-btn"
                        onClick={() => void onLockAdminKey()}
                        title="Lock server admin key"
                        className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        <Lock className="h-3 w-3" />
                        <span>Lock</span>
                      </button>
                    )}
                    {onRefreshCapabilities && (
                      <button
                        type="button"
                        data-testid="sync-env-btn"
                        onClick={onRefreshCapabilities}
                        title="Re-read .env from server"
                        className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Sync .env</span>
                      </button>
                    )}
                  </div>
                </div>

                {isAdminKeyLocked && aiSettings.keySource !== 'vault' && onUnlockAdminKey && (
                  <div
                    data-testid="settings-admin-lock-box"
                    className="space-y-2 border-t border-[var(--border-subtle)] pt-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--status-warning)]">
                        <Lock className="h-3 w-3" />
                        <span>Admin Key Locked</span>
                      </span>
                      <button
                        type="button"
                        data-testid="settings-use-own-key-btn"
                        onClick={() => {
                          onUpdateAiSettings({ keySource: 'vault' });
                          vaultKeyInputRef.current?.focus();
                        }}
                        className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        Use My Own Key
                      </button>
                    </div>
                    <form onSubmit={(e) => void handleAdminUnlock(e)} className="flex gap-1.5">
                      <input
                        type="password"
                        data-testid="settings-admin-unlock-input"
                        value={adminPasswordInput}
                        onChange={(e) => {
                          setAdminPasswordInput(e.target.value);
                          if (adminUnlockError) setAdminUnlockError(null);
                        }}
                        placeholder="Enter admin unlock password..."
                        autoComplete="current-password"
                        className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
                      />
                      <button
                        type="submit"
                        data-testid="settings-admin-unlock-btn"
                        disabled={adminUnlockBusy || !adminPasswordInput}
                        className="inline-flex min-h-[44px] md:min-h-0 items-center rounded bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-[var(--accent-fg)] disabled:opacity-45"
                      >
                        {adminUnlockBusy ? 'Unlocking...' : 'Unlock'}
                      </button>
                    </form>
                    {adminUnlockError && (
                      <div role="alert" className="text-[11px] text-[var(--status-error)]">
                        {adminUnlockError}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Web Crypto Non-Extractable Vault */}
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium">
                    <Shield className="h-3.5 w-3.5 text-[var(--status-success)]" />
                    <span>Encrypted Key Vault (AES-GCM-256)</span>
                  </div>
                  {serverKeyConfigured && (
                    <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                      Server .env key active
                    </span>
                  )}
                </div>

                <form onSubmit={handleSaveKey} className="mb-2.5 flex flex-wrap gap-1.5">
                  <input
                    type="text"
                    value={keyLabel}
                    onChange={(e) => setKeyLabel(e.target.value)}
                    placeholder="Label (e.g. Primary)"
                    className="w-28 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[16px] md:text-xs text-[var(--text-primary)]"
                  />
                  <input
                    ref={vaultKeyInputRef}
                    type="password"
                    data-testid="vault-key-input"
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    placeholder={`Paste ${aiSettings.provider} API key...`}
                    className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="submit"
                    data-testid="vault-save-key-btn"
                    className="inline-flex min-h-[44px] md:min-h-0 items-center gap-1 rounded bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-[var(--accent-fg)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Encrypt</span>
                  </button>
                </form>

                {vaultError && (
                  <div className="mb-2 text-xs text-[var(--status-error)]">{vaultError}</div>
                )}

                {vaultKeys.length > 0 ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>Stored keys for {aiSettings.provider}</span>
                      {vaultKeys.length > 1 && (
                        <button
                          type="button"
                          onClick={async () => {
                            await rotateProviderKey(aiSettings.provider);
                            await refreshKeys(aiSettings.provider);
                          }}
                          className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>Rotate active</span>
                        </button>
                      )}
                    </div>
                    {vaultKeys.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                      >
                        <button
                          type="button"
                          onClick={async () => {
                            await setActiveProviderKey(aiSettings.provider, entry.id);
                            await refreshKeys(aiSettings.provider);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <KeyRound
                            className={`h-3.5 w-3.5 shrink-0 ${
                              entry.active ? 'text-[var(--status-success)]' : 'text-[var(--text-muted)]'
                            }`}
                          />
                          <span className="truncate font-medium">{entry.label}</span>
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            {entry.maskedPreview}
                          </span>
                          {entry.active && (
                            <span className="rounded bg-[var(--bg-active-row)] px-1 text-[10px] text-[var(--accent)]">
                              Active
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label="Delete key"
                          onClick={async () => {
                            await deleteProviderKey(entry.id);
                            await refreshKeys(aiSettings.provider);
                          }}
                          className="text-[var(--text-muted)] hover:text-[var(--status-error)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-[var(--text-muted)]">
                    No browser-encrypted key stored for {aiSettings.provider}. Keys never touch
                    localStorage or logs.
                  </div>
                )}
              </div>

              {aiSettings.provider === 'ollama' && (
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Ollama Base Endpoint (Local PC Only)
                  </span>
                  <input
                    type="url"
                    value={aiSettings.customEndpoint ?? 'http://127.0.0.1:11434/v1'}
                    onChange={(e) => onUpdateAiSettings({ customEndpoint: e.target.value })}
                    className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
                  />
                </label>
              )}
            </div>
          )}

          {tab === 'compiler' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Default C++ Standard</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Passed as -std=flag to {gppLabel}
                  </div>
                </div>
                <select
                  value={cppStandard}
                  onChange={(e) => onSetCppStandard(e.target.value as CppStandard)}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                >
                  {CPP_STANDARDS.map((std) => (
                    <option key={std.id} value={std.id}>
                      {std.label} ({std.flag})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">C/C++ Build Scope</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Single compiles active entry; Multi links all workspace .cpp/.c units
                  </div>
                </div>
                <select
                  value={buildMode}
                  onChange={(e) => onSetBuildMode(e.target.value as BuildMode)}
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="single">Single Entry File</option>
                  <option value="multi">Multi-File Project</option>
                </select>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium">Pseudocode Dialect</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Syntax rules &amp; stepper preset for .pseudo / .algo files
                  </div>
                </div>
                <select
                  value={pseudocodeDialect}
                  onChange={(e) =>
                    onSetPseudocodeDialect(e.target.value as PseudocodeDialectId)
                  }
                  className="rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  {PSEUDOCODE_DIALECTS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
