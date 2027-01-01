import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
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
import {
  DEFAULT_GEMINI_CHAT_MODEL,
  GEMINI_MODELS,
  normalizeGeminiModel,
} from '@shared/geminiModels';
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
  formatRelativeTime,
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

const PROVIDER_MODELS: Record<LLMProvider, Array<{ value: string; label: string }>> = {
  gemini: GEMINI_MODELS.map(({ value, label }) => ({ value, label })),
  anthropic: [
    { value: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
    { value: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
  ],
  openai: [
    { value: 'gpt-4o', label: 'GPT-4o' },
    { value: 'o3-mini', label: 'o3-mini' },
  ],
  ollama: [
    { value: 'qwen2.5-coder:7b', label: 'Qwen 2.5 Coder 7B' },
    { value: 'llama3.2', label: 'Llama 3.2' },
  ],
};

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
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [masterKeyCreatedAt, setMasterKeyCreatedAt] = useState<number | null>(null);
  const [masterRotateBusy, setMasterRotateBusy] = useState(false);
  const [masterRotateFeedback, setMasterRotateFeedback] = useState<string | null>(null);
  const [keyGuideOpen, setKeyGuideOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [adminUnlockBusy, setAdminUnlockBusy] = useState(false);
  const [adminUnlockError, setAdminUnlockError] = useState<string | null>(null);

  const rotateFeedbackTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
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
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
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
  const activeVaultKeyCount = vaultKeys.filter((k) => k.active).length;

  const handleCopyText = useCallback((id: string, value: string) => {
    if (!value) return;
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(value).then(() => {
      if (!mountedRef.current) return;
      setCopiedId(id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) setCopiedId(null);
      }, 1500);
    });
  }, []);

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
    if (!keyInput.trim() || savingKey) return;
    setSavingKey(true);
    setVaultError(null);
    try {
      await saveProviderApiKey(
        aiSettings.provider,
        keyInput.trim(),
        keyLabel.trim() || undefined
      );
      setKeyInput('');
      setKeyLabel('');
      setShowKeyInput(false);
      await refreshKeys(aiSettings.provider);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Failed to encrypt API key.');
    } finally {
      if (mountedRef.current) setSavingKey(false);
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

  const envStatusBadge = isAdminKeyLocked
    ? {
        label: 'Admin locked',
        dotClass: 'bg-[var(--status-warning)]',
        style: {
          color: 'var(--status-warning)',
          borderColor: 'color-mix(in srgb, var(--status-warning) 38%, var(--glass-border))',
          backgroundColor: 'color-mix(in srgb, var(--status-warning) 10%, transparent)',
        },
      }
    : serverKeyConfigured
      ? {
          label: '.env ready',
          dotClass: 'bg-[var(--status-success)]',
          style: {
            color: 'var(--status-success)',
            borderColor: 'color-mix(in srgb, var(--status-success) 38%, var(--glass-border))',
            backgroundColor: 'color-mix(in srgb, var(--status-success) 10%, transparent)',
          },
        }
      : {
          label: 'Local / BYOK',
          dotClass: 'bg-[var(--text-muted)]',
          style: undefined,
        };

  return (
    <div className="space-y-6">
      {/* Provider & Model */}
      <SettingsSection
        title="Model & Provider"
        action={
          <span
            style={envStatusBadge.style}
            className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-0.5 font-mono text-[11.5px] font-medium ${
              envStatusBadge.style ? '' : 'v3-glass-badge text-[var(--text-secondary)]'
            }`}
          >
            <span aria-hidden="true" className={`size-1.5 rounded-full ${envStatusBadge.dotClass}`} />
            <span>{envStatusBadge.label}</span>
          </span>
        }
      >
        <div className="space-y-4 py-3.5">
          <div className="min-w-0 space-y-1.5">
            <span className="block text-xs font-medium text-[var(--text-secondary)]">
              AI Provider
            </span>
            <div
              role="radiogroup"
              aria-label="AI Provider"
              data-testid="settings-provider-select"
              className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
            >
              {PROVIDERS.map((p) => {
                const active = aiSettings.provider === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      const nextProvider = p.id;
                      const defModel =
                        nextProvider === 'gemini'
                          ? capabilities?.aiDefaults?.geminiModel
                            ? normalizeGeminiModel(capabilities.aiDefaults.geminiModel)
                            : DEFAULT_GEMINI_CHAT_MODEL
                          : PROVIDERS.find((item) => item.id === nextProvider)?.defaultModel ??
                            DEFAULT_GEMINI_CHAT_MODEL;
                      onUpdateAiSettings({
                        provider: nextProvider,
                        model: defModel,
                        modelCustomized: false,
                      });
                    }}
                    className={`min-h-[44px] rounded-[6px] border px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors duration-150 md:min-h-[38px] ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="block truncate">{p.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="settings-model-id-input"
                className="font-sans text-[12.5px] font-medium text-[var(--text-secondary)]"
              >
                Model
              </label>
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
                    className="min-h-[32px] text-[12px] font-medium text-[var(--accent)] hover:underline md:min-h-0"
                  >
                    Use .env ({capabilities.aiDefaults.geminiModel})
                  </button>
                )}
            </div>
            <div className="relative flex items-center">
              <select
                id="settings-model-id-input"
                aria-label="AI Model"
                value={aiSettings.model}
                onChange={(e) =>
                  onUpdateAiSettings({ model: e.target.value, modelCustomized: true })
                }
                className="v3-glass-field min-h-[44px] w-full appearance-none rounded-[6px] pl-3 pr-9 py-1.5 font-sans text-[16px] font-medium text-[var(--text-primary)] transition-colors duration-150 md:min-h-[36px] md:text-[13.5px]"
              >
                {(PROVIDER_MODELS[aiSettings.provider] ?? []).map((m) => (
                  <option
                    key={m.value}
                    value={m.value}
                    className="bg-[var(--bg-elevated)] font-sans text-[var(--text-primary)]"
                  >
                    {m.label}
                  </option>
                ))}
                {!(PROVIDER_MODELS[aiSettings.provider] ?? []).some(
                  (m) => m.value === aiSettings.model
                ) &&
                  aiSettings.model && (
                    <option
                      value={aiSettings.model}
                      className="bg-[var(--bg-elevated)] font-sans text-[var(--text-primary)]"
                    >
                      {aiSettings.model}
                    </option>
                  )}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 h-4 w-4 text-[var(--text-muted)]"
                strokeWidth={1.75}
              />
            </div>
          </div>
        </div>

        {aiSettings.provider === 'ollama' && (
          <div className="py-3.5">
            <label className="block space-y-1.5">
              <span className="block text-xs font-medium text-[var(--text-secondary)]">
                Ollama Base Endpoint (Local PC Only)
              </span>
              <input
                type="url"
                value={aiSettings.customEndpoint ?? 'http://127.0.0.1:11434/v1'}
                onChange={(e) => onUpdateAiSettings({ customEndpoint: e.target.value })}
                className="v3-glass-field min-h-[44px] w-full rounded-[6px] px-3 py-1.5 font-mono text-[16px] transition-colors duration-150 md:min-h-[34px] md:text-xs"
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
                className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors duration-150 md:min-h-[28px] md:text-[12px]"
              >
                <Lock className="h-3 w-3" strokeWidth={1.75} />
                <span>Lock</span>
              </button>
            )}
            {onRefreshCapabilities && (
              <button
                type="button"
                data-testid="sync-env-btn"
                onClick={onRefreshCapabilities}
                title="Re-read .env from server"
                className="v3-glass-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors duration-150 md:min-h-[28px] md:text-[12px]"
              >
                <RefreshCw className="h-3 w-3" strokeWidth={1.75} />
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
              ariaLabel="Active credential source"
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
          <div className="py-3">
            <div
              data-testid="settings-admin-lock-box"
              className="space-y-2.5 rounded-[10px] border border-[color-mix(in_srgb,var(--status-warning)_45%,var(--border-subtle))] p-3"
              style={{ backgroundColor: 'color-mix(in srgb, var(--status-warning) 8%, transparent)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--status-warning)]">
                  <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Admin Key Locked</span>
                </span>
                <button
                  type="button"
                  data-testid="settings-use-own-key-btn"
                  onClick={() => {
                    onUpdateAiSettings({ keySource: 'vault' });
                    vaultKeyInputRef.current?.focus();
                  }}
                  className="v3-glass-btn inline-flex min-h-[44px] items-center rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors duration-150 md:min-h-[28px]"
                >
                  Use My Own Key
                </button>
              </div>
              <form onSubmit={(e) => void handleAdminUnlock(e)} className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="password"
                  data-testid="settings-admin-unlock-input"
                  value={adminPasswordInput}
                  onChange={(e) => {
                    setAdminPasswordInput(e.target.value);
                    if (adminUnlockError) setAdminUnlockError(null);
                  }}
                  placeholder="Enter admin unlock password..."
                  autoComplete="off"
                  className="v3-glass-field min-h-[44px] min-w-0 flex-1 rounded-[6px] px-3 py-1.5 font-mono text-[16px] placeholder:text-[var(--text-muted)] transition-colors duration-150 md:min-h-[34px] md:text-xs"
                />
                <button
                  type="submit"
                  data-testid="settings-admin-unlock-btn"
                  disabled={adminUnlockBusy || !adminPasswordInput}
                  className="v3-run-btn v3-glass-primary-btn inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-[6px] px-3.5 py-1.5 text-xs font-semibold hover:opacity-95 disabled:opacity-45 md:min-h-[34px]"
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
          </div>
        )}
      </SettingsSection>

      {/* Web Crypto Non-Extractable Vault */}
      <SettingsSection title="Encrypted Key Vault (AES-256-GCM)">
        {/* Vault Header with icon badge & key count pill */}
        <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden="true"
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-[6px] border border-[color-mix(in_srgb,var(--accent)_35%,var(--border-subtle))] bg-[var(--bg-active-row)] text-[var(--accent)]"
            >
              <ShieldCheck className="h-[18px] w-[18px]" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13.5px] font-medium text-[var(--text-primary)]">
                  Local Browser Vault
                </span>
                <span className="v3-glass-badge inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 font-mono text-[11.5px] font-medium tabular-nums text-[var(--text-secondary)]">
                  <span
                    aria-hidden="true"
                    className={`size-1.5 rounded-full ${
                      activeVaultKeyCount > 0 ? 'bg-[var(--status-success)]' : 'bg-[var(--text-muted)]'
                    }`}
                  />
                  <span>
                    {vaultKeys.length} {vaultKeys.length === 1 ? 'key' : 'keys'}
                    {activeVaultKeyCount > 0 ? ` · ${activeVaultKeyCount} active` : ''}
                  </span>
                </span>
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                Keys are sealed with a non-extractable Web Crypto key in IndexedDB only.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={masterRotateBusy}
            data-testid="vault-rotate-master-key-btn"
            onClick={() => void handleRotateMasterKey()}
            className="v3-glass-btn inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-xs font-medium transition-colors duration-150 disabled:opacity-50 md:min-h-[32px]"
          >
            {masterRotateBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
            <span>Rotate Master Key</span>
          </button>
        </div>

        {/* Master Key Rotation Status Strip */}
        <div className="py-3">
          <div
            data-testid="vault-master-key-rotation"
            className="v3-glass-subpanel flex flex-wrap items-center justify-between gap-2 rounded-[10px] px-3 py-2.5 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2 font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
              <Shield className="h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" strokeWidth={1.75} />
              <span className="truncate">
                Non-extractable master key &middot; Rotated {formatShortDate(masterKeyCreatedAt)}{' '}
                &middot; 7d auto-rotate
              </span>
            </div>
            {masterRotateFeedback ? (
              <span
                data-testid="vault-rotate-feedback"
                className="inline-flex items-center gap-1 rounded-[3px] border border-[color-mix(in_srgb,var(--status-success)_38%,var(--border-subtle))] px-2 py-0.5 font-mono text-[11.5px] font-medium text-[var(--status-success)]"
                style={{ backgroundColor: 'color-mix(in srgb, var(--status-success) 10%, transparent)' }}
              >
                <Check className="h-3 w-3 shrink-0" />
                <span>{masterRotateFeedback}</span>
              </span>
            ) : (
              <span className="v3-glass-badge rounded-[3px] px-2 py-0.5 font-mono text-[11.5px] font-medium text-[var(--text-muted)]">
                AES-GCM-256
              </span>
            )}
          </div>
        </div>

        {/* Add Key Form */}
        <div className="space-y-2.5 py-3.5">
          <form onSubmit={handleSaveKey} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="text"
              value={keyLabel}
              onChange={(e) => setKeyLabel(e.target.value)}
              placeholder="Label (e.g. Primary)"
              className="v3-glass-field min-h-[44px] w-full rounded-[6px] px-3 py-1.5 text-[16px] placeholder:text-[var(--text-muted)] transition-colors duration-150 sm:w-36 md:min-h-[34px] md:text-xs"
            />
            <div className="relative flex min-w-0 flex-1 items-center">
              <KeyRound
                aria-hidden="true"
                className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[var(--text-muted)]"
                strokeWidth={1.75}
              />
              <input
                ref={vaultKeyInputRef}
                type={showKeyInput ? 'text' : 'password'}
                data-testid="vault-key-input"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                autoComplete="off"
                placeholder={`Paste ${aiSettings.provider} API key...`}
                className="v3-glass-field min-h-[44px] w-full rounded-[6px] pl-8 pr-10 py-1.5 font-mono text-[16px] placeholder:text-[var(--text-muted)] transition-colors duration-150 md:min-h-[34px] md:text-xs"
              />
              <button
                type="button"
                aria-label={showKeyInput ? 'Hide API key' : 'Show API key'}
                title={showKeyInput ? 'Hide API key' : 'Show API key'}
                onClick={() => setShowKeyInput((prev) => !prev)}
                className="vesper-icon-ghost absolute right-0.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors duration-150 hover:text-[var(--text-primary)] md:right-1 md:h-6 md:min-h-0 md:w-6 md:min-w-0"
              >
                {showKeyInput ? (
                  <EyeOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                ) : (
                  <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
              </button>
            </div>
            <button
              type="submit"
              disabled={savingKey || !keyInput.trim()}
              data-testid="vault-save-key-btn"
              className="v3-run-btn v3-glass-primary-btn inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[6px] px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 hover:opacity-95 disabled:opacity-50 md:min-h-[34px]"
            >
              {savingKey ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" strokeWidth={2} />
              )}
              <span>{savingKey ? 'Encrypting...' : 'Encrypt'}</span>
            </button>
          </form>

          {vaultError && (
            <div
              role="alert"
              className="rounded-lg border border-[color-mix(in_srgb,var(--status-error)_45%,var(--glass-border))] px-3 py-2 text-xs text-[var(--status-error)]"
              style={{ backgroundColor: 'color-mix(in srgb, var(--status-error) 10%, transparent)' }}
            >
              {vaultError}
            </div>
          )}
        </div>

        {/* Stored Keys List (Rounded-xl Key Slot Cards) */}
        <div className="py-3.5">
          {vaultKeys.length > 0 ? (
            <div className="space-y-2.5">
              {vaultKeys.length > 1 && (
                <div className="flex items-center justify-between gap-2 px-0.5 text-xs text-[var(--text-muted)]">
                  <span className="font-medium">Stored {aiSettings.provider} keys</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await rotateProviderKey(aiSettings.provider);
                      await refreshKeys(aiSettings.provider);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md px-1.5 text-xs font-medium text-[var(--accent)] hover:underline md:min-h-0"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Rotate active</span>
                  </button>
                </div>
              )}
              <div className="space-y-2">
                {vaultKeys.map((entry) => (
                  <div
                    key={entry.id}
                    className={`flex flex-col gap-2.5 rounded-xl border p-3 transition-colors duration-150 sm:flex-row sm:items-center sm:justify-between ${
                      entry.active
                        ? 'border-[color-mix(in_srgb,var(--accent)_42%,var(--glass-border))]'
                        : 'v3-glass-subpanel'
                    }`}
                    style={
                      entry.active
                        ? { backgroundColor: 'color-mix(in srgb, var(--accent) 8%, transparent)' }
                        : undefined
                    }
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        await setActiveProviderKey(aiSettings.provider, entry.id);
                        await refreshKeys(aiSettings.provider);
                      }}
                      className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/45 rounded-lg md:min-h-0"
                    >
                      <span
                        aria-hidden="true"
                        className={`inline-flex size-8 shrink-0 items-center justify-center rounded-lg border ${
                          entry.active
                            ? 'border-[color-mix(in_srgb,var(--status-success)_38%,var(--glass-border))] bg-[color-mix(in_srgb,var(--status-success)_12%,transparent)] text-[var(--status-success)]'
                            : 'v3-glass-badge text-[var(--text-muted)]'
                        }`}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-[var(--text-primary)]">
                            {entry.label}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium ${
                              entry.active
                                ? 'border-[color-mix(in_srgb,var(--status-success)_38%,var(--glass-border))] text-[var(--status-success)]'
                                : 'v3-glass-badge text-[var(--text-muted)]'
                            }`}
                            style={
                              entry.active
                                ? {
                                    backgroundColor:
                                      'color-mix(in srgb, var(--status-success) 10%, transparent)',
                                  }
                                : undefined
                            }
                          >
                            <span
                              aria-hidden="true"
                              className={`size-1.5 rounded-full ${
                                entry.active ? 'bg-[var(--status-success)]' : 'bg-[var(--text-muted)]'
                              }`}
                            />
                            <span>{entry.active ? 'Active' : 'Standby'}</span>
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                          Updated {formatRelativeTime(entry.updatedAt)}
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
                      <span className="v3-glass-field inline-flex items-center rounded-lg px-2.5 py-1 font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                        {entry.maskedPreview}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label="Copy masked key preview"
                          title="Copy masked preview"
                          onClick={() => handleCopyText(`key-${entry.id}`, entry.maskedPreview)}
                          className="v3-glass-btn inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors duration-150 hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/45 md:h-8 md:min-h-0 md:w-8 md:min-w-0"
                        >
                          {copiedId === `key-${entry.id}` ? (
                            <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label="Delete key"
                          title="Delete key"
                          onClick={async () => {
                            await deleteProviderKey(entry.id);
                            await refreshKeys(aiSettings.provider);
                          }}
                          className="v3-glass-btn inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors duration-150 hover:border-[var(--status-error)] hover:text-[var(--status-error)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-error)]/40 md:h-8 md:min-h-0 md:w-8 md:min-w-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="v3-glass-subpanel flex items-center gap-3 rounded-xl px-3.5 py-3">
              <span
                aria-hidden="true"
                className="v3-glass-badge inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)]"
              >
                <KeyRound className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  No local key stored for {aiSettings.provider}
                </div>
                <div className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]">
                  Paste a key above to encrypt it locally. Keys stay in IndexedDB only.
                </div>
              </div>
            </div>
          )}
        </div>
      </SettingsSection>

      {/* Collapsible Free Gemini API Key Guide */}
      <div
        data-testid="gemini-api-key-guide"
        className="v3-glass-card overflow-hidden rounded-[10px] border border-[var(--border-subtle)]"
      >
        <button
          type="button"
          aria-expanded={keyGuideOpen}
          data-testid="gemini-api-key-guide-toggle"
          onClick={() => setKeyGuideOpen((prev) => !prev)}
          className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left text-[13.5px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
        >
          <span className="inline-flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="v3-glass-badge inline-flex size-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--accent)]"
            >
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
            </span>
            <span>How to get a free Gemini API key</span>
          </span>
          {keyGuideOpen ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
          )}
        </button>
        {keyGuideOpen && (
          <div className="space-y-3 border-t border-[var(--border-subtle)] px-4 py-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            <ol className="space-y-2">
              <li className="flex items-start gap-2.5">
                <span className="v3-glass-badge mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-[3px] font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                  1
                </span>
                <span>
                  Open{' '}
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[12px] text-[var(--accent)] hover:underline"
                  >
                    <span>aistudio.google.com/apikey</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                  </a>{' '}
                  and create an API key.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="v3-glass-badge mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-[3px] font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                  2
                </span>
                <span>
                  Set <span className="font-medium text-[var(--text-primary)]">API Key Source</span> to{' '}
                  <span className="font-medium text-[var(--text-primary)]">Browser Vault</span>, paste
                  above, and click <span className="font-medium text-[var(--text-primary)]">Encrypt</span>.
                </span>
              </li>
            </ol>
            <div className="v3-glass-subpanel flex items-start gap-2 rounded-[6px] px-3 py-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
              <span>
                Stored only in this browser&apos;s AES-256-GCM Vault — never synced to Firestore.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
