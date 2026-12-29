import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  HelpCircle,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { DEFAULT_GEMINI_CHAT_MODEL, normalizeGeminiModel } from '@shared/geminiModels';
import type {
  AdminUnlockStatusResponse,
  CapabilitiesResponse,
  LLMProvider,
} from '@shared/types';
import {
  deleteProviderKey,
  getVaultMasterKeyInfo,
  listProviderKeys,
  rotateProviderKey,
  rotateVaultMasterKey,
  saveProviderApiKey,
  setActiveProviderKey,
  type StoredApiKeyEntry,
} from '@/storage/cryptoVault';
import type { AISettings, AdminKeyLockState } from '@/types/workbench';
import {
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  formatShortDate,
} from './SettingsPrimitives';

export interface AiVaultTabProps {
  aiSettings: AISettings;
  onUpdateAiSettings: (partial: Partial<AISettings>) => void;
  capabilities: CapabilitiesResponse | null;
  onRefreshCapabilities?: () => void;
  adminKeyLock?: AdminKeyLockState | null;
  onUnlockAdminKey?: (password: string) => Promise<AdminUnlockStatusResponse>;
  onLockAdminKey?: () => Promise<AdminUnlockStatusResponse>;
}

const PROVIDERS: Array<{ id: LLMProvider; label: string; defaultModel: string }> = [
  { id: 'gemini', label: 'Google Gemini', defaultModel: DEFAULT_GEMINI_CHAT_MODEL },
  { id: 'anthropic', label: 'Anthropic Claude', defaultModel: 'claude-sonnet-4-20250514' },
  { id: 'openai', label: 'OpenAI', defaultModel: 'gpt-4o' },
  { id: 'ollama', label: 'Ollama (Local)', defaultModel: 'qwen2.5-coder:7b' },
];

export const AiVaultTab: React.FC<AiVaultTabProps> = ({
  aiSettings,
  onUpdateAiSettings,
  capabilities,
  onRefreshCapabilities,
  adminKeyLock,
  onUnlockAdminKey,
  onLockAdminKey,
}) => {
  const [vaultKeys, setVaultKeys] = useState<StoredApiKeyEntry[]>([]);
  const [keyInput, setKeyInput] = useState('');
  const [keyLabel, setKeyLabel] = useState('');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [masterKeyCreatedAt, setMasterKeyCreatedAt] = useState<number | null>(null);
  const [masterRotateBusy, setMasterRotateBusy] = useState(false);
  const [masterRotateFeedback, setMasterRotateFeedback] = useState<string | null>(null);
  const [keyGuideOpen, setKeyGuideOpen] = useState(false);

  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [adminUnlockBusy, setAdminUnlockBusy] = useState(false);
  const [adminUnlockError, setAdminUnlockError] = useState<string | null>(null);

  const rotateFeedbackTimerRef = useRef<number | null>(null);
  const vaultKeyInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (rotateFeedbackTimerRef.current !== null) {
        window.clearTimeout(rotateFeedbackTimerRef.current);
        rotateFeedbackTimerRef.current = null;
      }
    };
  }, []);

  const refreshMasterKeyInfo = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const info = await getVaultMasterKeyInfo();
      if (!isCancelled?.() && mountedRef.current) {
        setMasterKeyCreatedAt(info.createdAt);
      }
    } catch {
      // Non-fatal in environments without Web Crypto / IndexedDB
    }
  }, []);

  const refreshKeys = useCallback(
    async (provider: LLMProvider, isCancelled?: () => boolean) => {
      try {
        const list = await listProviderKeys(provider);
        if (!isCancelled?.() && mountedRef.current) {
          setVaultKeys(list);
        }
        await refreshMasterKeyInfo(isCancelled);
      } catch (err) {
        if (!isCancelled?.() && mountedRef.current) {
          setVaultError(err instanceof Error ? err.message : 'Unable to read IndexedDB vault.');
        }
      }
    },
    [refreshMasterKeyInfo]
  );

  useEffect(() => {
    let cancelled = false;
    void refreshKeys(aiSettings.provider, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [aiSettings.provider, refreshKeys]);

  const effectiveAdminLock = adminKeyLock ?? capabilities?.adminKeyLock ?? null;
  const isAdminKeyLocked = Boolean(effectiveAdminLock?.required && !effectiveAdminLock.unlocked);
  const serverKeyConfigured = capabilities?.aiServerKeysConfigured?.[aiSettings.provider] ?? false;
  const activeKeySource: 'env' | 'vault' = aiSettings.keySource === 'vault' ? 'vault' : 'env';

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

  const handleRotateMasterKey = async () => {
    if (masterRotateBusy) return;
    setMasterRotateBusy(true);
    setVaultError(null);
    try {
      const result = await rotateVaultMasterKey();
      if (!mountedRef.current) return;
      setMasterKeyCreatedAt(result.rotatedAt);
      const noun = result.reencryptedCount === 1 ? 'key' : 'keys';
      setMasterRotateFeedback(`Re-encrypted ${result.reencryptedCount} ${noun}`);
      if (rotateFeedbackTimerRef.current !== null) {
        window.clearTimeout(rotateFeedbackTimerRef.current);
      }
      rotateFeedbackTimerRef.current = window.setTimeout(() => {
        rotateFeedbackTimerRef.current = null;
        if (mountedRef.current) setMasterRotateFeedback(null);
      }, 4000);
      await refreshKeys(aiSettings.provider);
    } catch (err) {
      if (mountedRef.current) {
        setVaultError(
          err instanceof Error ? err.message : 'Failed to rotate master encryption key.'
        );
      }
    } finally {
      if (mountedRef.current) {
        setMasterRotateBusy(false);
      }
    }
  };

  const keySourceDescription =
    activeKeySource === 'vault'
      ? serverKeyConfigured
        ? 'Using your Browser Vault key (BYOK).'
        : 'Using your Browser Vault key.'
      : isAdminKeyLocked
        ? 'Server admin key is locked — enter admin password or use your own key.'
        : serverKeyConfigured
          ? 'Synced with .env on the server — no browser key needed.'
          : 'No key detected in .env for this provider; using Browser Vault.';

  return (
    <div className="space-y-5">
      {/* Provider & Model */}
      <SettingsSection
        title="Model & Provider"
        description="Select the AI provider and model used for chat, inline fixes, and background watchdog hints."
      >
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
          <label className="block min-w-0 space-y-1.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">AI Provider</span>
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
              className="min-h-[44px] w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] md:min-h-[34px]"
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block min-w-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--text-secondary)]">Model ID</span>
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
                    className="min-h-[36px] text-[11px] font-medium text-[var(--accent)] hover:underline md:min-h-0"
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
              className="min-h-[44px] w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[16px] text-[var(--text-primary)] md:min-h-[34px] md:text-xs"
            />
          </label>
        </div>

        {aiSettings.provider === 'ollama' && (
          <div className="p-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Ollama Base Endpoint (Local PC Only)
              </span>
              <input
                type="url"
                value={aiSettings.customEndpoint ?? 'http://127.0.0.1:11434/v1'}
                onChange={(e) => onUpdateAiSettings({ customEndpoint: e.target.value })}
                className="min-h-[44px] w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[16px] text-[var(--text-primary)] md:min-h-[34px] md:text-xs"
              />
            </label>
          </div>
        )}
      </SettingsSection>

      {/* API Key Source (.env vs Browser Vault) */}
      <SettingsSection
        title="API Key Source"
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            {effectiveAdminLock?.required && effectiveAdminLock.unlocked && onLockAdminKey && (
              <button
                type="button"
                data-testid="settings-lock-admin-btn"
                onClick={() => void onLockAdminKey()}
                title="Lock server admin key"
                className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[28px]"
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
                className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[28px]"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Sync .env</span>
              </button>
            )}
          </div>
        }
      >
        <SettingsRow
          label="Active Credential Source"
          description={keySourceDescription}
          control={
            <SettingsSegmented<'env' | 'vault'>
              value={activeKeySource}
              onChange={(source) => onUpdateAiSettings({ keySource: source })}
              options={[
                { id: 'env', label: 'Server .env' },
                { id: 'vault', label: 'Browser Vault' },
              ]}
            />
          }
        />

        {isAdminKeyLocked && activeKeySource !== 'vault' && onUnlockAdminKey && (
          <div data-testid="settings-admin-lock-box" className="space-y-2.5 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--status-warning)]">
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>Admin Key Locked</span>
              </span>
              <button
                type="button"
                data-testid="settings-use-own-key-btn"
                onClick={() => {
                  onUpdateAiSettings({ keySource: 'vault' });
                  vaultKeyInputRef.current?.focus();
                }}
                className="inline-flex min-h-[40px] items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] md:min-h-[28px]"
              >
                Use My Own Key
              </button>
            </div>
            <form onSubmit={(e) => void handleAdminUnlock(e)} className="flex gap-2">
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
                className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[16px] text-[var(--text-primary)] md:min-h-[34px] md:text-xs"
              />
              <button
                type="submit"
                data-testid="settings-admin-unlock-btn"
                disabled={adminUnlockBusy || !adminPasswordInput}
                className="inline-flex min-h-[44px] shrink-0 items-center rounded-md border border-[var(--accent)] bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:opacity-95 disabled:opacity-45 md:min-h-[34px]"
              >
                {adminUnlockBusy ? 'Unlocking...' : 'Unlock'}
              </button>
            </form>
            {adminUnlockError && (
              <div role="alert" className="text-xs text-[var(--status-error)]">
                {adminUnlockError}
              </div>
            )}
          </div>
        )}
      </SettingsSection>

      {/* Web Crypto Non-Extractable Vault (21st.dev @laziekiki/api-key-manager inspired) */}
      <SettingsSection
        title="Encrypted Key Vault (AES-GCM-256)"
        description="Keys are encrypted in IndexedDB with a non-extractable Web Crypto master key and never leave this browser."
        action={
          serverKeyConfigured ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border border-[var(--status-success)]/40 px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--status-success)]"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--status-success) 10%, transparent)',
              }}
            >
              <Shield className="h-3 w-3" />
              <span>Server .env key active</span>
            </span>
          ) : undefined
        }
      >
        {/* Master Key Rotation Strip */}
        <div
          data-testid="vault-master-key-rotation"
          className="flex flex-wrap items-center justify-between gap-2.5 bg-[var(--bg-canvas)]/45 px-4 py-3 text-xs"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[var(--text-primary)]">
              <Shield className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
              <span>
                AES-256-GCM (non-extractable) &middot; Rotated {formatShortDate(masterKeyCreatedAt)}{' '}
                &middot; Auto-rotates every 7d
              </span>
            </div>
            {masterRotateFeedback && (
              <div
                data-testid="vault-rotate-feedback"
                className="mt-1 text-[11px] font-medium text-[var(--status-success)]"
              >
                {masterRotateFeedback}
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={masterRotateBusy}
            data-testid="vault-rotate-master-key-btn"
            onClick={() => void handleRotateMasterKey()}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 md:min-h-[28px]"
          >
            {masterRotateBusy ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            <span>Rotate Encryption Key</span>
          </button>
        </div>

        {/* Add Key Form */}
        <div className="space-y-2.5 p-4">
          <form onSubmit={handleSaveKey} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={keyLabel}
              onChange={(e) => setKeyLabel(e.target.value)}
              placeholder="Label (e.g. Primary)"
              className="min-h-[44px] w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[16px] text-[var(--text-primary)] sm:w-32 md:min-h-[34px] md:text-xs"
            />
            <input
              ref={vaultKeyInputRef}
              type="password"
              data-testid="vault-key-input"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder={`Paste ${aiSettings.provider} API key...`}
              className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[16px] text-[var(--text-primary)] md:min-h-[34px] md:text-xs"
            />
            <button
              type="submit"
              data-testid="vault-save-key-btn"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md border border-[var(--accent)] bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:opacity-95 md:min-h-[34px]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Encrypt</span>
            </button>
          </form>

          {vaultError && <div className="text-xs text-[var(--status-error)]">{vaultError}</div>}
        </div>

        {/* Stored Keys List */}
        {vaultKeys.length > 0 ? (
          <div className="space-y-2 p-4">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>Stored keys for {aiSettings.provider}</span>
              {vaultKeys.length > 1 && (
                <button
                  type="button"
                  onClick={async () => {
                    await rotateProviderKey(aiSettings.provider);
                    await refreshKeys(aiSettings.provider);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 font-medium text-[var(--accent)] hover:underline md:min-h-0"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Rotate active</span>
                </button>
              )}
            </div>
            <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/45">
              {vaultKeys.map((entry) => (
                <div
                  key={entry.id}
                  className={`flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                    entry.active ? 'bg-[var(--bg-active-row)]/60' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={async () => {
                      await setActiveProviderKey(aiSettings.provider, entry.id);
                      await refreshKeys(aiSettings.provider);
                    }}
                    className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left md:min-h-[30px]"
                  >
                    <KeyRound
                      className={`h-3.5 w-3.5 shrink-0 ${
                        entry.active ? 'text-[var(--status-success)]' : 'text-[var(--text-muted)]'
                      }`}
                    />
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {entry.label}
                    </span>
                    <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                      {entry.maskedPreview}
                    </span>
                    {entry.active && (
                      <span className="rounded border border-[var(--accent)]/40 bg-[var(--bg-active-row)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--accent)]">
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
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)] md:h-7 md:min-h-0 md:w-7 md:min-w-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="px-4 py-3 text-xs text-[var(--text-muted)]">
            No browser-encrypted key stored for {aiSettings.provider}. Keys never touch localStorage
            or logs.
          </div>
        )}
      </SettingsSection>

      {/* Collapsible Free Gemini API Key Guide */}
      <div
        data-testid="gemini-api-key-guide"
        className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85"
      >
        <button
          type="button"
          aria-expanded={keyGuideOpen}
          data-testid="gemini-api-key-guide-toggle"
          onClick={() => setKeyGuideOpen((prev) => !prev)}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]/60 md:min-h-[40px]"
        >
          <span className="inline-flex items-center gap-2">
            <HelpCircle className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>Need a free Gemini API key?</span>
          </span>
          {keyGuideOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          )}
        </button>
        {keyGuideOpen && (
          <div className="space-y-3 border-t border-[var(--border-subtle)] px-4 py-3 text-xs text-[var(--text-secondary)]">
            <ol className="list-decimal space-y-1.5 pl-4 leading-5">
              <li>
                Open{' '}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--accent)] hover:underline"
                >
                  <span>aistudio.google.com/apikey</span>
                  <ExternalLink className="h-3 w-3" />
                </a>{' '}
                and sign in with your Google account.
              </li>
              <li>
                Click <span className="font-medium text-[var(--text-primary)]">Create API key</span>{' '}
                and copy the generated key string.
              </li>
              <li>
                Switch{' '}
                <span className="font-medium text-[var(--text-primary)]">API Key Source</span> to{' '}
                <span className="font-medium text-[var(--text-primary)]">Browser Vault</span>, paste
                the key above, and click{' '}
                <span className="font-medium text-[var(--text-primary)]">Encrypt</span>.
              </li>
            </ol>
            <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[11px] leading-4">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
              <span>
                API keys control your quota and billing tier. Keys stay strictly local inside this
                browser&apos;s non-extractable AES-256-GCM Vault and are{' '}
                <span className="font-medium text-[var(--text-primary)]">
                  never synced to Firestore
                </span>{' '}
                or sent to third parties.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
