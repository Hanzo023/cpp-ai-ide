import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  ExternalLink,
  GitMerge,
  HardDrive,
  HelpCircle,
  History,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Tag,
  Trash2,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import {
  APP_CHANGELOG,
  CHANGELOG_KIND_LABELS,
  type ChangelogItemKind,
} from '@shared/changelog';
import { DEFAULT_GEMINI_CHAT_MODEL, normalizeGeminiModel } from '@shared/geminiModels';
import { CPP_STANDARDS, PSEUDOCODE_DIALECTS } from '@shared/languages';
import type {
  AdminUnlockStatusResponse,
  BuildMode,
  CapabilitiesResponse,
  CheckerId,
  CppStandard,
  LLMProvider,
  PseudocodeDialectId,
  StorageMode,
  WorkspaceFile,
} from '@shared/types';
import type { UseCloudSyncResult } from '@/hooks/useCloudSync';
import {
  getConfiguredBackendUrl,
  setConfiguredBackendUrl,
} from '@/services/apiClient';
import { playUiSound } from '@/services/uiAudio';
import type {
  DeviceSyncMode,
  MergeResolution,
  SyncFileRecord,
} from '@/services/syncService';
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
import type { AISettings, AdminKeyLockState, ThemeMode } from '@/types/workbench';

export type SettingsTab = 'general' | 'compiler' | 'ai' | 'sync' | 'news';

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsTab;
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
  cloudSync?: UseCloudSyncResult;
  authUserEmail?: string | null;
  localFiles?: WorkspaceFile[];
  hasUnreadUpdates?: boolean;
  onMarkUpdatesSeen?: () => void;
  onOpenWhatsNew?: () => void;
  solidMode?: boolean;
  onSetSolidMode?: (enabled: boolean) => void;
  reducedMotion?: boolean;
  onSetReducedMotion?: (enabled: boolean) => void;
  audioEnabled?: boolean;
  onSetAudioEnabled?: (enabled: boolean) => void;
  deepCheck?: boolean;
  onSetDeepCheck?: (enabled: boolean) => void;
  strictMode?: boolean;
  onSetStrictMode?: (enabled: boolean) => void;
  onPreviewLogin?: () => void;
}

const CHECKER_CAPABILITY_LIST: Array<{ id: CheckerId; label: string }> = [
  { id: 'cppcheck', label: 'cppcheck' },
  { id: 'ccache', label: 'ccache' },
  { id: 'fanalyzer', label: 'fanalyzer' },
  { id: 'asan', label: 'asan' },
  { id: 'ubsan', label: 'ubsan' },
  { id: 'tsan', label: 'tsan' },
  { id: 'pythonAst', label: 'pythonAst' },
  { id: 'ruff', label: 'ruff' },
  { id: 'tsc', label: 'tsc' },
  { id: 'biome', label: 'biome' },
  { id: 'html', label: 'html' },
  { id: 'sqlite', label: 'sqlite' },
  { id: 'pseudocode', label: 'pseudocode' },
  { id: 'dotnet', label: 'dotnet' },
  { id: 'java', label: 'java' },
  { id: 'go', label: 'go' },
  { id: 'rust', label: 'rust' },
  { id: 'shellcheck', label: 'shellcheck' },
];

interface PreferenceSwitchRowProps {
  label: string;
  description: string;
  checked: boolean;
  testId: string;
  onToggle: () => void;
  trailing?: React.ReactNode;
}

const PreferenceSwitchRow: React.FC<PreferenceSwitchRowProps> = ({
  label,
  description,
  checked,
  testId,
  onToggle,
  trailing,
}) => (
  <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-3 py-2">
    <div className="min-w-0 flex-1">
      <div className="font-medium text-[var(--text-primary)]">{label}</div>
      <div className="text-xs text-[var(--text-secondary)]">{description}</div>
    </div>
    <div className="flex shrink-0 items-center gap-2">
      {trailing}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        data-testid={testId}
        onClick={onToggle}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
          checked
            ? 'border-[var(--accent)] bg-[var(--accent)]'
            : 'border-[var(--border-strong)] bg-[rgba(15,23,42,0.12)] dark:bg-[rgba(210,232,255,0.12)]'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full transition-transform ${
            checked
              ? 'translate-x-5 bg-[var(--accent-fg)]'
              : 'translate-x-1 bg-[var(--text-secondary)]'
          }`}
        />
      </button>
    </div>
  </div>
);

const PROVIDERS: Array<{ id: LLMProvider; label: string; defaultModel: string }> = [
  { id: 'gemini', label: 'Google Gemini', defaultModel: DEFAULT_GEMINI_CHAT_MODEL },
  { id: 'anthropic', label: 'Anthropic Claude', defaultModel: 'claude-sonnet-4-20250514' },
  { id: 'openai', label: 'OpenAI', defaultModel: 'gpt-4o' },
  { id: 'ollama', label: 'Ollama (Local)', defaultModel: 'qwen2.5-coder:7b' },
];

const CHANGELOG_KIND_META: Record<
  ChangelogItemKind,
  {
    label: string;
    icon: React.FC<{ className?: string }>;
    className: string;
    style?: React.CSSProperties;
  }
> = {
  new: {
    label: CHANGELOG_KIND_LABELS.new,
    icon: Tag,
    className: 'border-[var(--accent)] text-[var(--accent)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' },
  },
  improved: {
    label: CHANGELOG_KIND_LABELS.improved,
    icon: ArrowUpRight,
    className:
      'border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] text-[var(--text-primary)]',
  },
  fix: {
    label: CHANGELOG_KIND_LABELS.fix,
    icon: Wrench,
    className: 'border-[var(--status-warning)] text-[var(--status-warning)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-warning) 12%, transparent)' },
  },
  security: {
    label: CHANGELOG_KIND_LABELS.security,
    icon: ShieldCheck,
    className: 'border-[var(--status-success)] text-[var(--status-success)]',
    style: { backgroundColor: 'color-mix(in srgb, var(--status-success) 12%, transparent)' },
  },
};

function normalizeMatchPath(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase();
}

function formatShortDate(ts: number | null): string {
  if (!ts || !Number.isFinite(ts)) return 'On first save';
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return 'Active';
  }
}

function formatRelativeTime(ts: number | null): string {
  if (!ts || !Number.isFinite(ts)) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return formatShortDate(ts);
}

function truncatePreview(content: string, maxLines = 8, maxChars = 420): string {
  const lines = content.split(/\r?\n/);
  const head = lines.slice(0, maxLines).join('\n');
  const clipped = head.length > maxChars ? `${head.slice(0, maxChars)}…` : head;
  return lines.length > maxLines ? `${clipped}\n… (${lines.length - maxLines} more lines)` : clipped;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  initialTab,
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
  cloudSync,
  authUserEmail,
  localFiles = [],
  hasUnreadUpdates = false,
  onMarkUpdatesSeen,
  onOpenWhatsNew,
  solidMode = false,
  onSetSolidMode,
  reducedMotion = false,
  onSetReducedMotion,
  audioEnabled = true,
  onSetAudioEnabled,
  deepCheck = true,
  onSetDeepCheck,
  strictMode = false,
  onSetStrictMode,
  onPreviewLogin,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? 'general');
  const [vaultKeys, setVaultKeys] = useState<StoredApiKeyEntry[]>([]);
  const [keyInput, setKeyInput] = useState('');
  const [keyLabel, setKeyLabel] = useState('');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [masterKeyCreatedAt, setMasterKeyCreatedAt] = useState<number | null>(null);
  const [masterRotateBusy, setMasterRotateBusy] = useState(false);
  const [masterRotateFeedback, setMasterRotateFeedback] = useState<string | null>(null);
  const [keyGuideOpen, setKeyGuideOpen] = useState(false);

  const [backendUrlInput, setBackendUrlInput] = useState(() => getConfiguredBackendUrl());
  const [backendSaved, setBackendSaved] = useState(false);
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [adminUnlockBusy, setAdminUnlockBusy] = useState(false);
  const [adminUnlockError, setAdminUnlockError] = useState<string | null>(null);

  // Sync & Devices state
  const [deviceLabelInput, setDeviceLabelInput] = useState('');
  const [deviceSavedFeedback, setDeviceSavedFeedback] = useState(false);
  const [mergeSourceId, setMergeSourceId] = useState<string>('shared');
  const [sourceFiles, setSourceFiles] = useState<SyncFileRecord[]>([]);
  const [loadingSourceFiles, setLoadingSourceFiles] = useState(false);
  const [checkedFileIds, setCheckedFileIds] = useState<Record<string, boolean>>({});
  const [conflictActions, setConflictActions] = useState<Record<string, MergeResolution>>({});
  const [expandedPreviewIds, setExpandedPreviewIds] = useState<Record<string, boolean>>({});
  const [mergeStatusNote, setMergeStatusNote] = useState<string | null>(null);
  const [splitTargetDeviceId, setSplitTargetDeviceId] = useState<string>('');

  const backendSavedTimerRef = useRef<number | null>(null);
  const deviceSavedTimerRef = useRef<number | null>(null);
  const rotateFeedbackTimerRef = useRef<number | null>(null);
  const vaultKeyInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const onMarkUpdatesSeenRef = useRef(onMarkUpdatesSeen);
  onMarkUpdatesSeenRef.current = onMarkUpdatesSeen;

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
      if (deviceSavedTimerRef.current !== null) {
        window.clearTimeout(deviceSavedTimerRef.current);
        deviceSavedTimerRef.current = null;
      }
      if (rotateFeedbackTimerRef.current !== null) {
        window.clearTimeout(rotateFeedbackTimerRef.current);
        rotateFeedbackTimerRef.current = null;
      }
    };
  }, []);

  // Sync active tab whenever modal opens with a requested initialTab
  useEffect(() => {
    if (open && initialTab) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  // Mark updates as seen whenever News & Updates tab is viewed while modal is open
  useEffect(() => {
    if (open && tab === 'news') {
      onMarkUpdatesSeenRef.current?.();
    }
  }, [open, tab]);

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
    if (!open) {
      setAdminPasswordInput('');
      setAdminUnlockError(null);
      setMasterRotateFeedback(null);
      setMergeStatusNote(null);
      return;
    }
    let cancelled = false;
    setBackendUrlInput(getConfiguredBackendUrl());
    onRefreshCapabilities?.();
    void refreshKeys(aiSettings.provider, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [open, aiSettings.provider, onRefreshCapabilities, refreshKeys]);

  // Keep device label input synced with active cloud device record
  const activeDeviceLabel = cloudSync?.device?.label;
  useEffect(() => {
    if (activeDeviceLabel) {
      setDeviceLabelInput(activeDeviceLabel);
    }
  }, [activeDeviceLabel]);

  const syncConfigured = cloudSync?.configured;
  const activeDeviceId = cloudSync?.device?.id;
  const activeDeviceSyncMode = cloudSync?.device?.syncMode;
  const loadRemoteSourceFiles = cloudSync?.loadSourceFiles;
  const otherDevices = cloudSync?.otherDevices;

  // Pick a sensible default merge source & split target when otherDevices load
  useEffect(() => {
    if (!otherDevices) return;
    if (otherDevices.length > 0 && !splitTargetDeviceId) {
      setSplitTargetDeviceId(otherDevices[0].id);
    }
    if (
      mergeSourceId !== 'shared' &&
      !otherDevices.some((d) => d.id === mergeSourceId)
    ) {
      setMergeSourceId(
        activeDeviceSyncMode === 'merged' && otherDevices.length > 0
          ? otherDevices[0].id
          : 'shared'
      );
    }
  }, [otherDevices, activeDeviceSyncMode, mergeSourceId, splitTargetDeviceId]);

  const localByPath = useMemo(() => {
    const map = new Map<string, WorkspaceFile>();
    for (const f of localFiles) {
      map.set(normalizeMatchPath(f.path || f.name), f);
    }
    return map;
  }, [localFiles]);

  const localByPathRef = useRef(localByPath);
  localByPathRef.current = localByPath;

  const handleLoadSourceFiles = useCallback(
    async (targetSourceId: string) => {
      if (!syncConfigured || !activeDeviceId || !loadRemoteSourceFiles) return;
      setLoadingSourceFiles(true);
      setMergeStatusNote(null);
      try {
        const files = await loadRemoteSourceFiles(
          targetSourceId === 'shared' ? 'shared' : targetSourceId
        );
        if (!mountedRef.current) return;
        const active = files.filter((f) => !f.deleted);
        setSourceFiles(active);

        const nextChecked: Record<string, boolean> = {};
        const nextActions: Record<string, MergeResolution> = {};
        const currentLocalByPath = localByPathRef.current;
        for (const sf of active) {
          const localMatch = currentLocalByPath.get(normalizeMatchPath(sf.path || sf.name));
          const identical = localMatch && localMatch.content === sf.content;
          nextChecked[sf.id] = !identical;
          nextActions[sf.id] = localMatch ? 'keep_both' : 'use_source';
        }
        setCheckedFileIds(nextChecked);
        setConflictActions(nextActions);
        setExpandedPreviewIds({});
      } finally {
        if (mountedRef.current) {
          setLoadingSourceFiles(false);
        }
      }
    },
    [syncConfigured, activeDeviceId, loadRemoteSourceFiles]
  );

  useEffect(() => {
    if (!open || tab !== 'sync' || !syncConfigured || !activeDeviceId) return;
    void handleLoadSourceFiles(mergeSourceId);
  }, [open, tab, mergeSourceId, syncConfigured, activeDeviceId, handleLoadSourceFiles]);

  if (!open) return null;

  const effectiveAdminLock = adminKeyLock ?? capabilities?.adminKeyLock ?? null;
  const isAdminKeyLocked = Boolean(effectiveAdminLock?.required && !effectiveAdminLock.unlocked);
  const serverKeyConfigured = capabilities?.aiServerKeysConfigured?.[aiSettings.provider] ?? false;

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

  const handleSaveDeviceLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudSync || !deviceLabelInput.trim()) return;
    await cloudSync.renameDevice(deviceLabelInput.trim());
    if (!mountedRef.current) return;
    setDeviceSavedFeedback(true);
    if (deviceSavedTimerRef.current !== null) {
      window.clearTimeout(deviceSavedTimerRef.current);
    }
    deviceSavedTimerRef.current = window.setTimeout(() => {
      deviceSavedTimerRef.current = null;
      if (mountedRef.current) setDeviceSavedFeedback(false);
    }, 1800);
  };

  const selectedSourceLabel =
    mergeSourceId === 'shared'
      ? 'Shared Merged Workspace'
      : cloudSync?.otherDevices.find((d) => d.id === mergeSourceId)?.label ?? 'Other Device';

  const selectedMergeCount = sourceFiles.filter((sf) => checkedFileIds[sf.id]).length;

  const handleMergeSelected = async () => {
    if (!cloudSync || selectedMergeCount === 0) return;
    setMergeStatusNote(null);
    const selections: Record<string, MergeResolution> = {};
    for (const sf of sourceFiles) {
      if (!checkedFileIds[sf.id]) continue;
      const hasConflict = localByPath.has(normalizeMatchPath(sf.path || sf.name));
      selections[sf.id] = hasConflict
        ? conflictActions[sf.id] ?? 'keep_both'
        : 'use_source';
    }
    const snap = await cloudSync.mergeFiles({
      sourceDeviceId: mergeSourceId === 'shared' ? 'shared' : mergeSourceId,
      sourceDeviceLabel: selectedSourceLabel,
      sourceFiles,
      selections,
      label: `Merge from ${selectedSourceLabel}`,
    });
    if (!mountedRef.current) return;
    if (snap) {
      setMergeStatusNote(
        `Merged ${snap.entries.length} ${snap.entries.length === 1 ? 'file' : 'files'} · Backup snapshot saved.`
      );
    } else if (!cloudSync.syncError) {
      setMergeStatusNote('All selected files already match this device.');
    }
  };

  const handleUnmergeSnapshot = async (snapshotId: string) => {
    if (!cloudSync) return;
    setMergeStatusNote(null);
    const ok = await cloudSync.unmergeSnapshot(snapshotId);
    if (mountedRef.current && ok) {
      setMergeStatusNote('Restored workspace from pre-merge backup snapshot.');
    }
  };

  const handleSplitSingleFile = async (file: SyncFileRecord) => {
    if (!cloudSync || !splitTargetDeviceId) return;
    const targetDev = cloudSync.otherDevices.find((d) => d.id === splitTargetDeviceId);
    const ok = await cloudSync.splitFile(file, splitTargetDeviceId);
    if (!mountedRef.current) return;
    if (ok) {
      setMergeStatusNote(
        `Moved ${file.name} to ${targetDev?.label ?? 'selected device'} bucket.`
      );
      void handleLoadSourceFiles(mergeSourceId);
    }
  };

  const isSignedInForSync = Boolean(cloudSync?.configured && (authUserEmail || cloudSync?.device));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workbench Settings"
      data-testid="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <button
        type="button"
        aria-label="Close settings"
        tabIndex={-1}
        className="absolute inset-0 cursor-default border-0 bg-[rgba(15,23,42,0.25)] p-0 backdrop-blur-[4px] dark:bg-[rgba(4,8,16,0.58)] [html.solid-mode_&]:bg-[rgba(15,23,42,0.45)] [html.solid-mode_&]:backdrop-blur-none dark:[html.solid-mode_&]:bg-[rgba(4,8,16,0.75)]"
        onClick={onClose}
      />

      <div className="v3-glass-chrome v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(596px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-[var(--glass-border)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[rgba(236,242,250,0.55)] px-4 dark:bg-[rgba(16,23,34,0.45)]">
          <h2 className="text-sm font-semibold">Workbench Settings</h2>
          <button
            type="button"
            aria-label="Close settings"
            data-testid="settings-close-btn"
            onClick={onClose}
            className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center md:h-7 md:min-h-0 md:w-7 md:min-w-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Scrollable 5-Tab Bar (Zero clipping on 360px mobile viewports) */}
        <div className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[rgba(236,242,250,0.42)] px-2 py-1.5 dark:bg-[rgba(16,23,34,0.36)] sm:px-3">
          {(
            [
              { id: 'general', label: 'General' },
              { id: 'ai', label: 'AI & Vault' },
              { id: 'compiler', label: 'Compiler & Checkers' },
              { id: 'sync', label: 'Sync & Devices' },
              { id: 'news', label: 'News & Updates' },
            ] as Array<{ id: SettingsTab; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`settings-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`relative inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-all sm:px-3 md:h-8 md:min-h-0 ${
                tab === item.id
                  ? 'v3-active-pill text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>{item.label}</span>
              {item.id === 'news' && hasUnreadUpdates && tab !== 'news' && (
                <span
                  aria-hidden="true"
                  title="Unread release notes"
                  className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                />
              )}
              {tab === item.id && (
                <span className="v3-tab-indicator absolute inset-x-2.5 bottom-0 h-[2px] rounded-full bg-[var(--accent)]" />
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
                <div className="inline-flex gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.5)] p-0.5 text-xs dark:bg-[rgba(9,16,28,0.45)]">
                  {(['dark', 'light'] as ThemeMode[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      data-testid={`settings-theme-${t}`}
                      onClick={() => onSetTheme(t)}
                      className={`min-h-[44px] rounded-md border px-3 py-1 capitalize transition-all md:min-h-0 ${
                        theme === t
                          ? 'v3-active-pill text-[var(--text-primary)]'
                          : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                  className="min-h-[44px] md:min-h-0 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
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
                  className="min-h-[44px] md:min-h-0 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] disabled:opacity-50"
                >
                  <option value="disk">Local Disk (workspace/)</option>
                  <option value="indexeddb">Browser IndexedDB</option>
                </select>
              </div>

              <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3">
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
                    className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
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
                    className="inline-flex min-h-[44px] md:min-h-0 shrink-0 items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    {backendSaved && <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />}
                    <span>Save</span>
                  </button>
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3">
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

              <section className="space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3">
                <div className="pb-1 text-xs font-semibold text-[var(--text-primary)]">
                  Appearance &amp; Performance
                </div>
                <div className="divide-y divide-[var(--border-subtle)]">
                  <PreferenceSwitchRow
                    label="Solid / Performance Mode"
                    description="Swaps glass blur for opaque slate surfaces"
                    checked={solidMode}
                    testId="settings-solid-mode-toggle"
                    onToggle={() => onSetSolidMode?.(!solidMode)}
                  />
                  <PreferenceSwitchRow
                    label="Reduced Motion"
                    description="Disables slide, aurora, and shimmer transitions"
                    checked={reducedMotion}
                    testId="settings-reduced-motion-toggle"
                    onToggle={() => onSetReducedMotion?.(!reducedMotion)}
                  />
                  <PreferenceSwitchRow
                    label="UI Audio Cues"
                    description="Enables polite Web Audio tones for run, pass, error, and panels"
                    checked={audioEnabled}
                    testId="settings-audio-toggle"
                    onToggle={() => onSetAudioEnabled?.(!audioEnabled)}
                    trailing={
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="settings-preview-chime-btn"
                          onClick={() => playUiSound('pass', true)}
                          className="v3-interactive inline-flex min-h-[44px] md:min-h-[30px] items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Volume2 className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                          <span>Preview Chime</span>
                        </button>
                        {onPreviewLogin && (
                          <button
                            type="button"
                            data-testid="preview-login-btn"
                            onClick={onPreviewLogin}
                            className="v3-interactive inline-flex min-h-[44px] md:min-h-[30px] items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            <span>Preview Login Screen</span>
                          </button>
                        )}
                      </div>
                    }
                  />
                </div>
              </section>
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
                    className="min-h-[44px] md:min-h-0 w-full rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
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
                          className="min-h-[44px] md:min-h-0 text-[11px] text-[var(--accent)] hover:underline"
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
                    className="w-full rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
                  />
                </label>
              </div>

              {/* Key Source (.env Sync vs Browser Vault) */}
              <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] px-3 py-2.5">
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
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="inline-flex gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.5)] p-0.5 text-[11px] dark:bg-[rgba(9,16,28,0.45)]">
                      <button
                        type="button"
                        onClick={() => onUpdateAiSettings({ keySource: 'env' })}
                        className={`min-h-[44px] rounded-md border px-2 py-0.5 transition-all md:min-h-0 ${
                          aiSettings.keySource !== 'vault'
                            ? 'v3-active-pill text-[var(--text-primary)]'
                            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Server .env
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateAiSettings({ keySource: 'vault' })}
                        className={`min-h-[44px] rounded-md border px-2 py-0.5 transition-all md:min-h-0 ${
                          aiSettings.keySource === 'vault'
                            ? 'v3-active-pill text-[var(--text-primary)]'
                            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                        className="inline-flex min-h-[44px] md:min-h-0 items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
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
                        className="inline-flex min-h-[44px] md:min-h-0 items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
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
                        className="min-h-[44px] md:min-h-0 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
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
                        className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-1 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
                      />
                      <button
                        type="submit"
                        data-testid="settings-admin-unlock-btn"
                        disabled={adminUnlockBusy || !adminPasswordInput}
                        className="v3-run-btn inline-flex min-h-[44px] items-center rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] disabled:opacity-45 md:min-h-0"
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
              <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium">
                    <Shield className="h-3.5 w-3.5 text-[var(--status-success)]" />
                    <span>Encrypted Key Vault (AES-GCM-256)</span>
                  </div>
                  {serverKeyConfigured && (
                    <span className="rounded bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-1.5 py-0.5 text-[10px] text-[var(--status-success)]">
                      Server .env key active
                    </span>
                  )}
                </div>

                {/* Master Key Rotation Strip */}
                <div
                  data-testid="vault-master-key-rotation"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] dark:bg-[rgba(16,23,34,0.48)] px-2.5 py-2 text-[11px]"
                >
                  <div className="min-w-0 text-[var(--text-secondary)]">
                    <div className="font-mono tabular-nums text-[var(--text-primary)]">
                      AES-256-GCM (non-extractable) &middot; Rotated{' '}
                      {formatShortDate(masterKeyCreatedAt)} &middot; Auto-rotates every 7d
                    </div>
                    {masterRotateFeedback && (
                      <div
                        data-testid="vault-rotate-feedback"
                        className="mt-0.5 font-medium text-[var(--status-success)]"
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
                    className="inline-flex min-h-[44px] md:min-h-0 shrink-0 items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                  >
                    {masterRotateBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    <span>Rotate Encryption Key</span>
                  </button>
                </div>

                <form onSubmit={handleSaveKey} className="flex flex-wrap gap-1.5">
                  <input
                    type="text"
                    value={keyLabel}
                    onChange={(e) => setKeyLabel(e.target.value)}
                    placeholder="Label (e.g. Primary)"
                    className="w-28 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-1 text-[16px] md:text-xs text-[var(--text-primary)]"
                  />
                  <input
                    ref={vaultKeyInputRef}
                    type="password"
                    data-testid="vault-key-input"
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    placeholder={`Paste ${aiSettings.provider} API key...`}
                    className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-1 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="submit"
                    data-testid="vault-save-key-btn"
                    className="v3-run-btn inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] md:min-h-0"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Encrypt</span>
                  </button>
                </form>

                {vaultError && (
                  <div className="text-xs text-[var(--status-error)]">{vaultError}</div>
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
                          className="inline-flex min-h-[44px] md:min-h-0 items-center gap-1 text-[var(--accent)] hover:underline"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>Rotate active</span>
                        </button>
                      )}
                    </div>
                    {vaultKeys.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] dark:bg-[rgba(16,23,34,0.48)] px-2.5 py-1.5 text-xs"
                      >
                        <button
                          type="button"
                          onClick={async () => {
                            await setActiveProviderKey(aiSettings.provider, entry.id);
                            await refreshKeys(aiSettings.provider);
                          }}
                          className="flex min-h-[44px] md:min-h-0 min-w-0 flex-1 items-center gap-2 text-left"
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
                          className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 items-center justify-center text-[var(--text-muted)] hover:text-[var(--status-error)]"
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

              {/* Collapsible Free Gemini API Key Guide */}
              <div
                data-testid="gemini-api-key-guide"
                className="rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)]"
              >
                <button
                  type="button"
                  aria-expanded={keyGuideOpen}
                  data-testid="gemini-api-key-guide-toggle"
                  onClick={() => setKeyGuideOpen((prev) => !prev)}
                  className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="inline-flex items-center gap-1.5">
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
                  <div className="space-y-2 border-t border-[var(--border-subtle)] px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                    <ol className="list-decimal space-y-1 pl-4 leading-5">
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
                        Switch <span className="font-medium text-[var(--text-primary)]">API Key Source</span>{' '}
                        to <span className="font-medium text-[var(--text-primary)]">Browser Vault</span>,
                        paste the key above, and click{' '}
                        <span className="font-medium text-[var(--text-primary)]">Encrypt</span>.
                      </li>
                    </ol>
                    <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] dark:bg-[rgba(16,23,34,0.48)] px-2.5 py-2 text-[11px] leading-4">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
                      <span>
                        API keys control your quota and billing tier. Keys stay strictly local inside
                        this browser&apos;s non-extractable AES-256-GCM Vault and are{' '}
                        <span className="font-medium text-[var(--text-primary)]">
                          never synced to Firestore
                        </span>{' '}
                        or sent to third parties.
                      </span>
                    </div>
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
                    className="w-full rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 font-mono text-[16px] md:text-xs text-[var(--text-primary)]"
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
                  className="min-h-[44px] md:min-h-0 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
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
                  className="min-h-[44px] md:min-h-0 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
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
                  className="min-h-[44px] md:min-h-0 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  {PSEUDOCODE_DIALECTS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <section className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      Polyglot Diagnostics
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Auto-routes per language: Cppcheck / Python AST / tsc + Biome / SQL dry-run /
                      HTML / Pseudocode
                    </div>
                  </div>
                  {onRefreshCapabilities && (
                    <button
                      type="button"
                      onClick={onRefreshCapabilities}
                      className="inline-flex min-h-[44px] md:min-h-[30px] items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                    >
                      <RefreshCw className="h-3 w-3 shrink-0" />
                      <span>Re-probe</span>
                    </button>
                  )}
                </div>

                <div className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
                  <PreferenceSwitchRow
                    label="Deep Static Checks"
                    description="Runs language-appropriate deep analyzers alongside compiler syntax checks"
                    checked={deepCheck}
                    testId="settings-deep-check-toggle"
                    onToggle={() => onSetDeepCheck?.(!deepCheck)}
                  />
                  <PreferenceSwitchRow
                    label="Strict Mode"
                    description="Enables strict C/C++ warnings (-Wpedantic -Wconversion -Wshadow) and TS strict mode"
                    checked={strictMode}
                    testId="settings-strict-mode-toggle"
                    onToggle={() => onSetStrictMode?.(!strictMode)}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Detected Checkers &amp; Sanitizers
                  </div>
                  <div
                    data-testid="settings-checker-pills"
                    className="flex flex-wrap gap-1.5"
                  >
                    {CHECKER_CAPABILITY_LIST.map(({ id, label }) => {
                      const cap = capabilities?.checkers?.[id];
                      const available = Boolean(cap?.available);
                      const tooltip = cap
                        ? [
                            available ? 'Available' : 'Unavailable',
                            cap.version,
                            cap.note,
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : 'Pending server capability probe';
                      return (
                        <span
                          key={id}
                          title={tooltip}
                          data-testid={`checker-pill-${id}`}
                          style={
                            available
                              ? {
                                  color: 'var(--status-success)',
                                  borderColor:
                                    'color-mix(in srgb, var(--status-success) 45%, var(--border-subtle))',
                                  backgroundColor:
                                    'color-mix(in srgb, var(--status-success) 10%, transparent)',
                                }
                              : undefined
                          }
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] leading-tight ${
                            available
                              ? ''
                              : 'border-[var(--border-subtle)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] text-[var(--text-muted)]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 rounded-full ${
                              available ? 'bg-[var(--status-success)]' : 'bg-[var(--text-muted)]'
                            }`}
                          />
                          <span>{label}</span>
                        </span>
                      );
                    })}
                  </div>
                </div>
              </section>
            </div>
          )}

          {tab === 'sync' && (
            <div className="space-y-4" data-testid="settings-sync-panel">
              {!isSignedInForSync ? (
                <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3.5 text-xs">
                  <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                    <Cloud className="h-4 w-4 text-[var(--accent)]" />
                    <span>
                      {!cloudSync?.configured
                        ? 'Cloud sync is not configured in this environment'
                        : 'Sign in to sync workspace files across devices'}
                    </span>
                  </div>
                  <p className="leading-5 text-[var(--text-secondary)]">
                    {!cloudSync?.configured
                      ? 'Firebase Auth / Firestore environment keys are not configured. Workspace files continue saving locally to Disk or Browser IndexedDB.'
                      : 'Sign in from the top bar to keep a shared workspace across desktop and mobile devices, or maintain separate per-device buckets with snapshot-backed file merges.'}
                  </p>
                  <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] dark:bg-[rgba(16,23,34,0.48)] px-2.5 py-2 text-[11px] text-[var(--text-secondary)]">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" />
                    <span>
                      Security guarantee: encrypted Vault API keys never leave this device and are
                      never uploaded to Firestore.
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  {/* Error or Merge Status Banner */}
                  {cloudSync?.syncError && (
                    <div
                      role="alert"
                      data-testid="sync-error-banner"
                      className="flex items-start gap-2 rounded border border-[var(--status-error)] px-3 py-2 text-xs text-[var(--status-error)]"
                      style={{
                        backgroundColor: 'color-mix(in srgb, var(--status-error) 10%, transparent)',
                      }}
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{cloudSync.syncError}</span>
                    </div>
                  )}

                  {mergeStatusNote && (
                    <div
                      data-testid="sync-status-note"
                      className="flex items-center gap-2 rounded border border-[var(--status-success)] px-3 py-2 text-xs text-[var(--status-success)]"
                      style={{
                        backgroundColor:
                          'color-mix(in srgb, var(--status-success) 10%, transparent)',
                      }}
                    >
                      <Check className="h-3.5 w-3.5 shrink-0" />
                      <span>{mergeStatusNote}</span>
                    </div>
                  )}

                  {/* This Device Card */}
                  <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          This Device
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                          {authUserEmail ? `${authUserEmail} · ` : ''}
                          {cloudSync?.device?.platform ?? 'Web'} &middot; Last synced:{' '}
                          {formatRelativeTime(cloudSync?.lastSyncedAt ?? null)}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={cloudSync?.syncing}
                        data-testid="sync-now-btn"
                        onClick={() => void cloudSync?.syncNow()}
                        className="inline-flex min-h-[44px] md:min-h-0 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${cloudSync?.syncing ? 'animate-spin' : ''}`}
                        />
                        <span>{cloudSync?.syncing ? 'Syncing...' : 'Sync Now'}</span>
                      </button>
                    </div>

                    <form onSubmit={(e) => void handleSaveDeviceLabel(e)} className="flex gap-2">
                      <input
                        type="text"
                        aria-label="Device name"
                        data-testid="sync-device-name-input"
                        value={deviceLabelInput}
                        onChange={(e) => setDeviceLabelInput(e.target.value)}
                        placeholder="Device name (e.g. Desktop PC)"
                        className="min-w-0 flex-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1.5 text-[16px] md:text-xs text-[var(--text-primary)]"
                      />
                      <button
                        type="submit"
                        data-testid="sync-device-name-save-btn"
                        className="inline-flex min-h-[44px] md:min-h-0 shrink-0 items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        {deviceSavedFeedback && (
                          <Check className="h-3.5 w-3.5 text-[var(--status-success)]" />
                        )}
                        <span>Save</span>
                      </button>
                    </form>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
                      <div>
                        <div className="text-xs font-medium text-[var(--text-primary)]">
                          Workspace Sync Mode
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          {cloudSync?.device?.syncMode === 'separate'
                            ? 'Separate per-device cloud bucket'
                            : 'Merged shared workspace across devices'}
                        </div>
                      </div>
                      <div className="inline-flex gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.5)] p-0.5 text-xs dark:bg-[rgba(9,16,28,0.45)]">
                        {(
                          [
                            { id: 'merged', label: 'Merged' },
                            { id: 'separate', label: 'Separate' },
                          ] as Array<{ id: DeviceSyncMode; label: string }>
                        ).map((m) => {
                          const active = (cloudSync?.device?.syncMode ?? 'merged') === m.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              disabled={cloudSync?.syncing}
                              data-testid={`sync-mode-${m.id}`}
                              onClick={() => void cloudSync?.setSyncMode(m.id)}
                              className={`min-h-[44px] rounded-md border px-2.5 py-1 font-medium transition-all md:min-h-0 ${
                                active
                                  ? 'v3-active-pill text-[var(--text-primary)]'
                                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {m.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-2.5">
                      <div>
                        <div className="text-xs font-medium text-[var(--text-primary)]">
                          Sync AI chat threads
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Mirror non-sensitive conversation threads across signed-in devices
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        data-testid="sync-threads-checkbox"
                        checked={Boolean(cloudSync?.syncThreads)}
                        onChange={(e) => cloudSync?.setSyncThreads(e.target.checked)}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                    </label>
                  </div>

                  {/* Other Devices List */}
                  <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3">
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      Other Devices ({cloudSync?.otherDevices.length ?? 0})
                    </div>
                    {!cloudSync || cloudSync.otherDevices.length === 0 ? (
                      <div className="text-xs text-[var(--text-muted)]">
                        No other devices registered on this account yet.
                      </div>
                    ) : (
                      <ul className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] dark:bg-[rgba(16,23,34,0.48)]">
                        {cloudSync.otherDevices.map((dev) => (
                          <li
                            key={dev.id}
                            data-testid={`other-device-row-${dev.id}`}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[var(--text-primary)]">
                                {dev.label}
                              </div>
                              <div className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                                {dev.platform} &middot; Active {formatRelativeTime(dev.lastSeenAt)}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="rounded border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                                {dev.fileCount} {dev.fileCount === 1 ? 'file' : 'files'}
                              </span>
                              <span className="rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                                {dev.syncMode === 'merged' ? 'Merged' : 'Separate'}
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Per-File Merge Tool */}
                  <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                        <GitMerge className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span>Per-File Merge Tool</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Merge source"
                          data-testid="merge-source-select"
                          value={mergeSourceId}
                          onChange={(e) => setMergeSourceId(e.target.value)}
                          className="min-h-[44px] md:min-h-0 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-1 text-xs text-[var(--text-primary)]"
                        >
                          <option value="shared">Shared Merged Workspace</option>
                          {(cloudSync?.otherDevices ?? []).map((dev) => (
                            <option key={dev.id} value={dev.id}>
                              {dev.label} ({dev.platform})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={loadingSourceFiles}
                          onClick={() => void handleLoadSourceFiles(mergeSourceId)}
                          aria-label="Reload source files"
                          className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 items-center justify-center rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${loadingSourceFiles ? 'animate-spin' : ''}`}
                          />
                        </button>
                      </div>
                    </div>

                    {loadingSourceFiles ? (
                      <div className="flex items-center gap-2 py-3 text-xs text-[var(--text-muted)]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Loading remote files...</span>
                      </div>
                    ) : sourceFiles.length === 0 ? (
                      <div className="text-xs text-[var(--text-muted)]">
                        No remote files found in {selectedSourceLabel}.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <ul className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] dark:bg-[rgba(16,23,34,0.48)]">
                          {sourceFiles.map((sf) => {
                            const localMatch = localByPath.get(
                              normalizeMatchPath(sf.path || sf.name)
                            );
                            const hasConflict = Boolean(localMatch);
                            const identical = Boolean(
                              localMatch && localMatch.content === sf.content
                            );
                            const checked = Boolean(checkedFileIds[sf.id]);
                            const previewOpen = Boolean(expandedPreviewIds[sf.id]);

                            return (
                              <li key={sf.id} className="p-2.5 text-xs">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) =>
                                        setCheckedFileIds((prev) => ({
                                          ...prev,
                                          [sf.id]: e.target.checked,
                                        }))
                                      }
                                      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                                    />
                                    <span className="truncate font-mono font-medium text-[var(--text-primary)]">
                                      {sf.path || sf.name}
                                    </span>
                                    {identical ? (
                                      <span className="shrink-0 rounded bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                                        Identical
                                      </span>
                                    ) : hasConflict ? (
                                      <span className="shrink-0 rounded border border-[var(--status-warning)] px-1.5 py-0.5 text-[10px] text-[var(--status-warning)]">
                                        Conflict
                                      </span>
                                    ) : (
                                      <span className="shrink-0 rounded border border-[var(--accent)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">
                                        New
                                      </span>
                                    )}
                                  </label>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {hasConflict && checked && (
                                      <select
                                        aria-label={`Conflict action for ${sf.name}`}
                                        value={conflictActions[sf.id] ?? 'keep_both'}
                                        onChange={(e) =>
                                          setConflictActions((prev) => ({
                                            ...prev,
                                            [sf.id]: e.target.value as MergeResolution,
                                          }))
                                        }
                                        className="min-h-[44px] md:min-h-0 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-0.5 text-[11px] text-[var(--text-primary)]"
                                      >
                                        <option value="use_source">Use Source</option>
                                        <option value="use_target">Keep This Device</option>
                                        <option value="keep_both">Keep Both</option>
                                      </select>
                                    )}

                                    {mergeSourceId === 'shared' &&
                                      (cloudSync?.otherDevices.length ?? 0) > 0 && (
                                        <button
                                          type="button"
                                          title="Split file to selected device bucket"
                                          onClick={() => void handleSplitSingleFile(sf)}
                                          className="inline-flex min-h-[44px] md:min-h-0 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                                        >
                                          <HardDrive className="h-3 w-3" />
                                          <span>Split</span>
                                        </button>
                                      )}

                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedPreviewIds((prev) => ({
                                          ...prev,
                                          [sf.id]: !prev[sf.id],
                                        }))
                                      }
                                      className="inline-flex min-h-[44px] md:min-h-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-[var(--accent)] hover:underline"
                                    >
                                      {previewOpen ? 'Hide' : 'Preview'}
                                    </button>
                                  </div>
                                </div>

                                {previewOpen && (
                                  <div
                                    className={`mt-2 grid gap-2 ${
                                      localMatch ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                                    }`}
                                  >
                                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-2">
                                      <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                                        Source ({selectedSourceLabel})
                                      </div>
                                      <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-4 text-[var(--text-secondary)]">
                                        {truncatePreview(sf.content) || '(empty file)'}
                                      </pre>
                                    </div>
                                    {localMatch && (
                                      <div className="rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-2">
                                        <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                                          This Device ({localMatch.path || localMatch.name})
                                        </div>
                                        <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-4 text-[var(--text-secondary)]">
                                          {truncatePreview(localMatch.content) || '(empty file)'}
                                        </pre>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>

                        {mergeSourceId === 'shared' &&
                          (cloudSync?.otherDevices.length ?? 0) > 1 && (
                            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                              <span>Split destination device:</span>
                              <select
                                aria-label="Split destination device"
                                value={splitTargetDeviceId}
                                onChange={(e) => setSplitTargetDeviceId(e.target.value)}
                                className="min-h-[44px] md:min-h-0 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2 py-0.5 text-[11px] text-[var(--text-primary)]"
                              >
                                {(cloudSync?.otherDevices ?? []).map((dev) => (
                                  <option key={dev.id} value={dev.id}>
                                    {dev.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={cloudSync?.syncing || selectedMergeCount === 0}
                            data-testid="merge-selected-btn"
                            onClick={() => void handleMergeSelected()}
                            className="v3-run-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-0"
                          >
                            <GitMerge className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Merge Selected (Saves Backup)</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Pre-Merge Backups & Unmerge */}
                  <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <History className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                      <span>Pre-Merge Backups &amp; Unmerge</span>
                    </div>
                    {!cloudSync || cloudSync.snapshots.length === 0 ? (
                      <div className="text-xs text-[var(--text-muted)]">
                        No merge snapshots saved yet. Every file merge automatically creates a
                        restore point here.
                      </div>
                    ) : (
                      <ul className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] dark:bg-[rgba(16,23,34,0.48)]">
                        {cloudSync.snapshots.map((snap) => (
                          <li
                            key={snap.id}
                            data-testid={`merge-snapshot-row-${snap.id}`}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-[var(--text-primary)]">
                                {snap.label}
                              </div>
                              <div className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                                {formatShortDate(snap.createdAt)} &middot; {snap.entries.length}{' '}
                                {snap.entries.length === 1 ? 'file' : 'files'}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={cloudSync.syncing}
                              data-testid={`unmerge-snapshot-btn-${snap.id}`}
                              onClick={() => void handleUnmergeSnapshot(snap.id)}
                              className="inline-flex min-h-[44px] md:min-h-0 shrink-0 items-center gap-1 rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Unmerge / Restore</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'news' && (
            <div className="space-y-4" data-testid="settings-news-panel">
              {onOpenWhatsNew && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] px-3 py-2">
                  <div className="min-w-0 text-xs text-[var(--text-secondary)]">
                    Latest updates from git commits and curated releases.
                  </div>
                  <button
                    type="button"
                    data-testid="settings-show-whats-new-btn"
                    onClick={onOpenWhatsNew}
                    className="v3-interactive inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border bg-[rgba(244,248,252,0.62)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--glass-hover-bg)] dark:bg-[rgba(210,232,255,0.06)] md:min-h-[34px]"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Show What&apos;s New</span>
                  </button>
                </div>
              )}

              {APP_CHANGELOG.map((entry) => (
                <section
                  key={entry.id}
                  data-testid={`changelog-release-${entry.version}`}
                  className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[rgba(244,248,252,0.58)] dark:bg-[rgba(9,16,28,0.46)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-[var(--border-strong)] bg-[rgba(244,248,252,0.62)] dark:bg-[rgba(210,232,255,0.07)] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[var(--text-secondary)]">
                        v{entry.version}
                      </span>
                      <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                        {entry.title}
                      </h3>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                      {entry.date}
                    </span>
                  </div>

                  <p className="text-xs leading-5 text-[var(--text-secondary)]">
                    {entry.summary}
                  </p>

                  <ul className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[rgba(255,255,255,0.58)] dark:bg-[rgba(16,23,34,0.48)] text-xs">
                    {entry.items.map((item) => {
                      const meta = CHANGELOG_KIND_META[item.kind];
                      const Icon = meta.icon;
                      return (
                        <li
                          key={`${entry.id}-${item.kind}-${item.text}`}
                          className="flex items-start gap-2.5 px-3 py-2"
                        >
                          <span
                            style={meta.style}
                            className={`mt-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none ${meta.className}`}
                          >
                            <Icon className="h-2.5 w-2.5 shrink-0" />
                            <span>{meta.label}</span>
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="font-medium leading-4 text-[var(--text-primary)]">
                              {item.text}
                            </div>
                            {item.detail && (
                              <p className="mt-1 text-[11px] leading-4 text-[var(--text-secondary)]">
                                {item.detail}
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
