import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  Cloud,
  Code2,
  Command,
  Download,
  FileCode2,
  FlaskConical,
  FolderInput,
  FolderOpen,
  HardDrive,
  Layers,
  LogIn,
  LogOut,
  Maximize2,
  Megaphone,
  MessageSquareCode,
  MessagesSquare,
  Minimize2,
  Moon,
  PanelLeft,
  Play,
  ScanLine,
  Settings,
  Share2,
  Shield,
  Sparkles,
  Square,
  StepForward,
  Sun,
  User,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  CPP_STANDARDS,
  LANGUAGE_CATEGORIES,
  PSEUDOCODE_DIALECTS,
  SUPPORTED_LANGUAGES,
  getLanguageDefinition,
} from '@shared/languages';
import type {
  BuildMode,
  CapabilitiesResponse,
  CppStandard,
  PseudocodeDialectId,
  StorageMode,
  SupportedLanguageId,
} from '@shared/types';
import type { SettingsTab } from '@/components/modals/SettingsModal';
import { getStepDebugAvailability } from '@/hooks/useDebugger';
import type { CompilerStatus, ThemeMode } from '@/types/workbench';

export interface TopBarProps {
  activeFileName: string;
  activeLanguage: SupportedLanguageId;
  onChangeLanguage: (lang: SupportedLanguageId) => void;
  cppStandard: CppStandard;
  onChangeCppStandard: (std: CppStandard) => void;
  pseudocodeDialect: PseudocodeDialectId;
  onChangePseudocodeDialect: (dialect: PseudocodeDialectId) => void;
  buildMode: BuildMode;
  onChangeBuildMode: (mode: BuildMode) => void;
  showBuildModeToggle: boolean;
  compilerStatus: CompilerStatus;
  onRun: () => void;
  onStop: () => void;
  onStepDebug: () => void;
  capabilities: CapabilitiesResponse | null;
  capabilitiesResolved?: boolean;
  storageMode: StorageMode;
  errorCount: number;
  warningCount: number;
  foreignCount: number;
  onClickProblems: () => void;
  leftRailOpen: boolean;
  onToggleLeftRail: () => void;
  rightRailOpen: boolean;
  onToggleRightRail: () => void;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenTemplates?: () => void;
  onOpenShare?: () => void;
  onOpenImport?: () => void;
  onOpenExport: () => void;
  onOpenForum?: () => void;
  onOpenWhatsNew?: () => void;
  hasUnreadUpdates?: boolean;
  onOpenStorage?: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  onOpenCommandPalette: () => void;
  authUser?: { email: string | null; displayName: string | null; photoURL: string | null } | null;
  onOpenAuth?: () => void;
  onSignOut?: () => void;
  onOpenAccountSettings?: () => void;
  pendingSecurityAlertCount?: number;
  canAnnounce?: boolean;
  hasActiveAnnouncement?: boolean;
  maintenanceEnabled?: boolean;
  maintenanceBusy?: boolean;
  onToggleMaintenance?: (nextEnabled: boolean) => void | Promise<void>;
  onOpenAnnounce?: () => void;
  audioEnabled?: boolean;
  onToggleAudio?: () => void;
  solidMode?: boolean;
  onToggleSolidMode?: () => void;
  lastRunPulse?: 'pass' | 'fail' | null;
  syncPanelOpen?: boolean;
  onToggleSyncPanel?: () => void;
  syncStatus?: 'idle' | 'syncing' | 'synced' | 'error' | 'offline';
  syncModifiedCount?: number;
  appMode?: 'lab' | 'code';
  onChangeAppMode?: (mode: 'lab' | 'code') => void;
  onOpenExportToLab?: () => void;
  linkedLabFolder?: { folderId: string; folderName: string } | null;
  onOpenLinkedFolder?: (folderId: string) => void;
}

function getUserInitials(user: { displayName: string | null; email: string | null }): string {
  const source = (user.displayName || user.email || 'U').trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export const TopBar: React.FC<TopBarProps> = ({
  activeFileName,
  activeLanguage,
  onChangeLanguage,
  cppStandard,
  onChangeCppStandard,
  pseudocodeDialect,
  onChangePseudocodeDialect,
  buildMode,
  onChangeBuildMode,
  showBuildModeToggle,
  compilerStatus,
  onRun,
  onStop,
  onStepDebug,
  capabilities,
  capabilitiesResolved = true,
  storageMode,
  errorCount,
  warningCount,
  foreignCount,
  onClickProblems,
  leftRailOpen,
  onToggleLeftRail,
  rightRailOpen,
  onToggleRightRail,
  focusMode,
  onToggleFocusMode,
  theme,
  onToggleTheme,
  onOpenTemplates,
  onOpenShare,
  onOpenImport,
  onOpenExport,
  onOpenForum,
  onOpenWhatsNew,
  hasUnreadUpdates = false,
  onOpenStorage,
  onOpenSettings,
  onOpenCommandPalette,
  authUser,
  onOpenAuth,
  onSignOut,
  onOpenAccountSettings,
  pendingSecurityAlertCount = 0,
  canAnnounce = false,
  hasActiveAnnouncement = false,
  maintenanceEnabled = false,
  maintenanceBusy = false,
  onToggleMaintenance,
  onOpenAnnounce,
  audioEnabled = true,
  onToggleAudio,
  solidMode = false,
  onToggleSolidMode,
  lastRunPulse = null,
  syncPanelOpen = false,
  onToggleSyncPanel,
  syncStatus = 'idle',
  syncModifiedCount = 0,
  appMode = 'code',
  onChangeAppMode,
  onOpenExportToLab,
  linkedLabFolder = null,
  onOpenLinkedFolder,
}) => {
  const hasModeSwitcher = Boolean(onChangeAppMode);
  const isLabMode = appMode === 'lab';
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [langSearch, setLangSearch] = useState('');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const selectorRef = useRef<HTMLDivElement>(null);
  const langSearchInputRef = useRef<HTMLInputElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selectorOpen) {
      langSearchInputRef.current?.focus();
    } else {
      setLangSearch('');
    }
  }, [selectorOpen]);

  useEffect(() => {
    if (!selectorOpen && !accountMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (selectorRef.current && !selectorRef.current.contains(e.target as Node)) {
        setSelectorOpen(false);
      }
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectorOpen(false);
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [selectorOpen, accountMenuOpen]);

  const langDef = getLanguageDefinition(activeLanguage);
  const isExecuting =
    compilerStatus === 'compiling' ||
    compilerStatus === 'running' ||
    compilerStatus === 'waiting_stdin';

  const capabilityForActive = useMemo(
    () => capabilities?.languages.find((l) => l.id === activeLanguage),
    [capabilities, activeLanguage]
  );

  const canRun = useMemo(() => {
    if (!langDef.executable) return false;
    if (!langDef.requiresServerToolchain) return true;
    if (!capabilities) return true;
    return capabilityForActive ? capabilityForActive.available : true;
  }, [langDef, capabilities, capabilityForActive]);

  const stepDebugAvailability = useMemo(
    () => getStepDebugAvailability(activeLanguage, capabilities, capabilitiesResolved),
    [activeLanguage, capabilities, capabilitiesResolved]
  );

  const stepButtonTitle = stepDebugAvailability.available
    ? 'Step Debug & Memory (Ctrl+Shift+D)'
    : stepDebugAvailability.reason || 'Step Debug unavailable';

  const stepUnavailableVisual =
    !stepDebugAvailability.available && stepDebugAvailability.state !== 'loading';

  const runtimeLabel = useMemo(() => {
    if (!capabilities) return 'Browser-Only';
    if (capabilities.hostingMode === 'local') return 'Local PC';
    if (capabilities.hostingMode === 'docker') return 'Cloud Docker';
    return 'Browser-Only';
  }, [capabilities]);

  const activeSpecLabel = useMemo(() => {
    if (activeLanguage === 'cpp') {
      return CPP_STANDARDS.find((s) => s.id === cppStandard)?.label ?? cppStandard;
    }
    if (activeLanguage === 'pseudocode') {
      return PSEUDOCODE_DIALECTS.find((d) => d.id === pseudocodeDialect)?.badge ?? 'Pseudo';
    }
    return langDef.name;
  }, [activeLanguage, cppStandard, pseudocodeDialect, langDef.name]);

  const filteredLanguages = useMemo(() => {
    const q = langSearch.trim().toLowerCase();
    if (!q) return SUPPORTED_LANGUAGES;
    return SUPPORTED_LANGUAGES.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q) ||
        l.runtime.toLowerCase().includes(q) ||
        l.extensions.some((ext) => ext.toLowerCase().includes(q))
    );
  }, [langSearch]);

  const pulseClass =
    lastRunPulse === 'pass'
      ? 'v3-pulse-pass'
      : lastRunPulse === 'fail'
        ? 'v3-pulse-fail'
        : '';

  const showAccountDot =
    pendingSecurityAlertCount > 0 ||
    (canAnnounce && (maintenanceEnabled || hasActiveAnnouncement)) ||
    hasUnreadUpdates;

  const accountDotTone =
    pendingSecurityAlertCount > 0 || (canAnnounce && (maintenanceEnabled || hasActiveAnnouncement))
      ? 'bg-[var(--status-warning)]'
      : 'bg-[var(--accent)]';

  const handleOpenStorage = () => {
    setAccountMenuOpen(false);
    if (onOpenStorage) {
      onOpenStorage();
    } else {
      onOpenSettings('storage');
    }
  };

  return (
    <>
      <header
        data-testid="top-bar"
        className={`${pulseClass} relative z-40 flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 sm:px-3 lg:rounded-[10px] lg:border`}
      >
        {!isLabMode && (compilerStatus === 'compiling' || compilerStatus === 'running') && (
          <div
            aria-hidden="true"
            data-testid="top-run-shimmer"
            className="v3-run-shimmer"
          />
        )}

        {/* LEFT ZONE — Hard budget: max 3 items */}
        <div className="flex min-w-0 shrink items-center gap-1.5 sm:gap-2">
          {/* Item 1: Compact brand mark (no version badge, no marketing tags, no emojis) */}
          <div
            data-testid="top-brand"
            className={`${
              isLabMode ? 'inline-flex' : 'hidden sm:inline-flex'
            } shrink-0 items-center gap-1.5 select-none`}
          >
            <span
              aria-hidden="true"
              className="inline-flex h-5 items-center justify-center rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 font-mono text-[11px] font-semibold leading-none tracking-tight text-[var(--accent)]"
            >
              C++
            </span>
            <span className="hidden lg:inline font-sans text-[13px] font-semibold leading-none tracking-[-0.015em] text-[var(--text-primary)]">
              Studio
            </span>
          </div>

          {/* Item 2: Segmented mode switch (Research Lab | Code Studio) inside --bg-shell recessed well */}
          {hasModeSwitcher && (
            <div
              role="tablist"
              aria-label="Workspace mode"
              data-testid="app-mode-switcher"
              className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={appMode === 'lab'}
                data-testid="app-mode-lab-btn"
                title="Research Lab (Alt+1)"
                onClick={() => onChangeAppMode?.('lab')}
                className={`inline-flex h-full shrink-0 items-center gap-1.5 rounded-[4px] border px-2 text-[12px] font-medium whitespace-nowrap transition-[opacity,transform] duration-150 ${
                  appMode === 'lab'
                    ? 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--inset-highlight)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <FlaskConical
                  className={`hidden sm:inline-block h-3.5 w-3.5 shrink-0 ${
                    appMode === 'lab' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                  }`}
                  strokeWidth={1.75}
                />
                <span className="md:hidden">Lab</span>
                <span className="hidden md:inline">Research Lab</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={appMode === 'code'}
                data-testid="app-mode-code-btn"
                title="Code Studio (Alt+2)"
                onClick={() => onChangeAppMode?.('code')}
                className={`inline-flex h-full shrink-0 items-center gap-1.5 rounded-[4px] border px-2 text-[12px] font-medium whitespace-nowrap transition-[opacity,transform] duration-150 ${
                  appMode === 'code'
                    ? 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--inset-highlight)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Code2
                  className={`hidden sm:inline-block h-3.5 w-3.5 shrink-0 ${
                    appMode === 'code' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                  }`}
                  strokeWidth={1.75}
                />
                <span className="md:hidden">Code</span>
                <span className="hidden md:inline">Code Studio</span>
              </button>
            </div>
          )}

          {/* Item 3 (Code Studio only): Compact active file / standard / compiler selector pill */}
          {!isLabMode && (
            <div ref={selectorRef} className="relative min-w-0">
              <button
                type="button"
                data-testid="language-picker-btn"
                aria-expanded={selectorOpen}
                aria-haspopup="dialog"
                title={`${activeFileName} · ${langDef.name} (${activeSpecLabel})`}
                onClick={() => {
                  setAccountMenuOpen(false);
                  setSelectorOpen((prev) => !prev);
                }}
                className="inline-flex h-7 max-w-[104px] sm:max-w-[200px] lg:max-w-[270px] min-w-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
              >
                <FileCode2
                  className="hidden md:inline-block h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="hidden md:inline truncate font-mono text-[12px] text-[var(--text-primary)]">
                  {activeFileName}
                </span>
                <span
                  aria-hidden="true"
                  className="hidden md:inline text-[var(--text-muted)]"
                >
                  ·
                </span>
                <span className="truncate font-mono text-[11.5px] font-medium text-[var(--text-secondary)]">
                  {activeSpecLabel}
                </span>
                {(errorCount > 0 || warningCount > 0) && (
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      errorCount > 0 ? 'bg-[var(--status-error)]' : 'bg-[var(--status-warning)]'
                    }`}
                  />
                )}
                <ChevronDown
                  className={`h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
                    selectorOpen ? 'rotate-180' : ''
                  }`}
                  strokeWidth={1.75}
                />
              </button>

              {/* Hidden synchronized native selects preserve keyboard/test semantics */}
              {activeLanguage === 'cpp' && (
                <select
                  aria-label="C++ Standard"
                  data-testid="cpp-standard-select"
                  tabIndex={-1}
                  value={cppStandard}
                  onChange={(e) => onChangeCppStandard(e.target.value as CppStandard)}
                  className="sr-only"
                >
                  {CPP_STANDARDS.map((std) => (
                    <option key={std.id} value={std.id}>
                      {std.label}
                    </option>
                  ))}
                </select>
              )}
              {activeLanguage === 'pseudocode' && (
                <select
                  aria-label="Pseudocode Dialect"
                  data-testid="pseudocode-dialect-select"
                  tabIndex={-1}
                  value={pseudocodeDialect}
                  onChange={(e) => onChangePseudocodeDialect(e.target.value as PseudocodeDialectId)}
                  className="sr-only"
                >
                  {PSEUDOCODE_DIALECTS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}

              {selectorOpen && (
                <div
                  data-testid="language-picker-popover"
                  className="v3-glass-popover v3-panel-enter absolute left-0 top-full z-50 mt-1.5 flex max-h-[min(520px,calc(100dvh-64px))] w-[320px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)]"
                >
                  {/* Active file & runtime summary */}
                  <div className="border-b border-[var(--border-subtle)] px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[12px] font-medium text-[var(--text-primary)]">
                        {activeFileName}
                      </span>
                      <span
                        data-testid="runtime-badge"
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]"
                      >
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${
                            capabilities ? 'bg-[var(--status-success)]' : 'bg-[var(--text-muted)]'
                          }`}
                        />
                        <span>{runtimeLabel}</span>
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11.5px] text-[var(--text-muted)]">
                      <span>{storageMode === 'disk' ? 'Local Disk (workspace/)' : 'Browser IndexedDB'}</span>
                      <button
                        type="button"
                        data-testid="problems-badge"
                        onClick={() => {
                          setSelectorOpen(false);
                          onClickProblems();
                        }}
                        className="inline-flex items-center gap-1 rounded-[4px] px-1 py-0.5 font-mono text-[11px] tabular-nums hover:bg-[var(--bg-hover)]"
                      >
                        <span className={errorCount > 0 ? 'text-[var(--status-error)]' : 'text-[var(--text-muted)]'}>
                          {errorCount}E
                        </span>
                        <span className={warningCount > 0 ? 'text-[var(--status-warning)]' : 'text-[var(--text-muted)]'}>
                          {warningCount}W
                        </span>
                        {foreignCount > 0 && (
                          <span className="text-[var(--status-warning)]">{foreignCount}F</span>
                        )}
                      </button>
                    </div>

                    {/* Compact workspace utility row */}
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        data-testid="toggle-files-btn"
                        aria-pressed={leftRailOpen && !focusMode}
                        onClick={() => {
                          onToggleLeftRail();
                          setSelectorOpen(false);
                        }}
                        className={`inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[11.5px] font-medium ${
                          leftRailOpen && !focusMode
                            ? 'border-[var(--border-strong)] bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <PanelLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Files</span>
                      </button>

                      <button
                        type="button"
                        data-testid="focus-mode-btn"
                        aria-pressed={focusMode}
                        onClick={() => {
                          onToggleFocusMode();
                          setSelectorOpen(false);
                        }}
                        className={`inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[11.5px] font-medium ${
                          focusMode
                            ? 'border-[var(--border-strong)] bg-[var(--bg-active-row)] text-[var(--accent)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {focusMode ? (
                          <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        ) : (
                          <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        )}
                        <span>{focusMode ? 'Exit Focus' : 'Focus'}</span>
                      </button>

                      {onOpenExportToLab && (
                        <button
                          type="button"
                          data-testid="top-save-to-lab-btn"
                          onClick={() => {
                            setSelectorOpen(false);
                            onOpenExportToLab();
                          }}
                          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <FolderInput className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                          <span>Save to Lab</span>
                        </button>
                      )}

                      {linkedLabFolder && onOpenLinkedFolder && (
                        <button
                          type="button"
                          data-testid="top-linked-lab-folder-chip"
                          onClick={() => {
                            setSelectorOpen(false);
                            onOpenLinkedFolder(linkedLabFolder.folderId);
                          }}
                          className="inline-flex h-7 max-w-[160px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                          <span className="truncate">{linkedLabFolder.folderName}</span>
                        </button>
                      )}

                      {onOpenTemplates && (
                        <button
                          type="button"
                          data-testid="templates-btn"
                          onClick={() => {
                            setSelectorOpen(false);
                            onOpenTemplates();
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <BookOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Templates</span>
                        </button>
                      )}

                      {onOpenShare && (
                        <button
                          type="button"
                          data-testid="share-btn"
                          onClick={() => {
                            setSelectorOpen(false);
                            onOpenShare();
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <Share2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Share</span>
                        </button>
                      )}

                      {onOpenImport && (
                        <button
                          type="button"
                          data-testid="import-btn"
                          onClick={() => {
                            setSelectorOpen(false);
                            onOpenImport();
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          <ScanLine className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Import</span>
                        </button>
                      )}

                      <button
                        type="button"
                        data-testid="export-btn"
                        onClick={() => {
                          setSelectorOpen(false);
                          onOpenExport();
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Export</span>
                      </button>
                    </div>
                  </div>

                  {/* Compiler Standard / Dialect / Build Mode controls */}
                  {(activeLanguage === 'cpp' ||
                    activeLanguage === 'pseudocode' ||
                    (showBuildModeToggle && activeLanguage === 'c')) && (
                    <div className="space-y-2 border-b border-[var(--border-subtle)] px-3 py-2">
                      {activeLanguage === 'cpp' && (
                        <div className="space-y-1">
                          <div className="text-[11.5px] font-medium text-[var(--text-muted)]">
                            C++ Standard
                          </div>
                          <div
                            role="listbox"
                            aria-label="C++ Standard options"
                            data-testid="cpp-standard-popover"
                            className="grid grid-cols-4 gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5"
                          >
                            {CPP_STANDARDS.map((std) => {
                              const selected = std.id === cppStandard;
                              return (
                                <button
                                  key={std.id}
                                  type="button"
                                  role="option"
                                  aria-selected={selected}
                                  data-testid={`cpp-standard-option-${std.id}`}
                                  onClick={() => onChangeCppStandard(std.id)}
                                  className={`h-7 rounded-[4px] border font-mono text-[11.5px] font-medium ${
                                    selected
                                      ? 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-[var(--inset-highlight)]'
                                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  {std.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {activeLanguage === 'pseudocode' && (
                        <div className="space-y-1">
                          <div className="text-[11.5px] font-medium text-[var(--text-muted)]">
                            Pseudocode Dialect
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {PSEUDOCODE_DIALECTS.map((d) => {
                              const selected = d.id === pseudocodeDialect;
                              return (
                                <button
                                  key={d.id}
                                  type="button"
                                  onClick={() => onChangePseudocodeDialect(d.id)}
                                  className={`h-7 rounded-[6px] border px-2 text-[11.5px] font-medium ${
                                    selected
                                      ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text-primary)]'
                                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  {d.name}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {showBuildModeToggle && (activeLanguage === 'cpp' || activeLanguage === 'c') && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-medium text-[var(--text-muted)]">
                            Build scope
                          </span>
                          <fieldset
                            data-testid="build-mode-toggle"
                            aria-label="C++ Build Scope"
                            className="m-0 inline-flex h-7 items-center gap-0.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5 text-[11.5px]"
                          >
                            {(['single', 'multi'] as BuildMode[]).map((mode) => (
                              <button
                                key={mode}
                                type="button"
                                data-testid={`build-mode-${mode}`}
                                onClick={() => onChangeBuildMode(mode)}
                                className={`h-full rounded-[4px] border px-2.5 font-medium capitalize ${
                                  buildMode === mode
                                    ? 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {mode}
                              </button>
                            ))}
                          </fieldset>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Searchable Language Picker */}
                  <div className="border-b border-[var(--border-subtle)] p-2">
                    <input
                      ref={langSearchInputRef}
                      type="text"
                      value={langSearch}
                      onChange={(e) => setLangSearch(e.target.value)}
                      placeholder={`Filter ${SUPPORTED_LANGUAGES.length} languages...`}
                      data-testid="language-search-input"
                      className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                    {LANGUAGE_CATEGORIES.map((cat) => {
                      const items = filteredLanguages.filter((l) => l.category === cat.id);
                      if (items.length === 0) return null;
                      return (
                        <div key={cat.id} className="mb-1.5 last:mb-0">
                          <div className="px-2 py-1 text-[11.5px] font-medium text-[var(--text-muted)]">
                            {cat.title}
                          </div>
                          {items.map((lang) => {
                            const cap = capabilities?.languages.find((c) => c.id === lang.id);
                            const selected = lang.id === activeLanguage;
                            return (
                              <button
                                key={lang.id}
                                type="button"
                                data-testid={`language-option-${lang.id}`}
                                onClick={() => {
                                  onChangeLanguage(lang.id);
                                  setSelectorOpen(false);
                                }}
                                className={`grid min-h-[44px] md:min-h-[36px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-[6px] px-2 text-left text-[13px] ${
                                  selected
                                    ? 'bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  {selected ? (
                                    <Check
                                      className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                                      strokeWidth={1.75}
                                    />
                                  ) : (
                                    <span className="w-3.5 shrink-0" />
                                  )}
                                  <span className="truncate font-medium">{lang.name}</span>
                                </span>
                                <span className="whitespace-nowrap font-mono text-[11.5px] text-[var(--text-muted)]">
                                  {!lang.executable
                                    ? 'Highlight'
                                    : cap && !cap.available && lang.requiresServerToolchain
                                      ? 'Unavailable'
                                      : lang.extensions[0]}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                    {filteredLanguages.length === 0 && (
                      <div className="px-3 py-4 text-center text-[12px] text-[var(--text-muted)]">
                        No matching language found.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT ZONE — Hard budget: max 4 items */}
        <div className="flex shrink-0 items-center justify-end gap-1.5">
          {/* Item 1 (Code Studio only): Primary Run / Stop + integrated Step split control */}
          {!isLabMode && (
            <div className="inline-flex h-7 shrink-0 items-center">
              {isExecuting ? (
                <button
                  type="button"
                  data-testid="stop-btn"
                  title="Stop execution"
                  onClick={onStop}
                  className="v3-run-btn v3-run-btn-active inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--status-error)] px-2.5 text-[12px] font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90"
                >
                  <Square className="h-3 w-3 fill-current" strokeWidth={1.75} />
                  <span>Stop</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="run-btn"
                    disabled={!canRun}
                    title={
                      !langDef.executable
                        ? `${langDef.name} is highlight-only`
                        : !canRun
                          ? `${langDef.name} toolchain unavailable in current environment`
                          : 'Compile & Run (Ctrl+Enter)'
                    }
                    onClick={onRun}
                    className={`v3-run-btn inline-flex h-7 items-center gap-1.5 bg-[var(--accent)] px-2.5 text-[12px] font-semibold text-[var(--accent-fg)] shadow-[var(--inset-highlight)] transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45 ${
                      langDef.supportsDebug ? 'rounded-[6px] sm:rounded-r-none' : 'rounded-[6px]'
                    }`}
                  >
                    <Play className="h-3 w-3 fill-current" strokeWidth={1.75} />
                    <span>Run</span>
                  </button>
                  {langDef.supportsDebug && (
                    <button
                      type="button"
                      data-testid="step-btn"
                      aria-label="Step Debug"
                      aria-disabled={stepUnavailableVisual || undefined}
                      title={stepButtonTitle}
                      onClick={onStepDebug}
                      className={`hidden sm:inline-flex h-7 items-center justify-center rounded-r-[6px] border border-l-0 border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[12px] font-medium hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] ${
                        stepUnavailableVisual
                          ? 'text-[var(--text-muted)] opacity-65'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <StepForward
                        className={`h-3.5 w-3.5 shrink-0 ${
                          stepUnavailableVisual ? 'text-[var(--text-muted)]' : 'text-[var(--accent)]'
                        }`}
                        strokeWidth={1.75}
                      />
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* Item 2: Sync status button (icon + quiet status dot) */}
          {onToggleSyncPanel && (
            <button
              type="button"
              data-testid="top-sync-btn"
              title={
                syncStatus === 'syncing'
                  ? 'Cloud Sync (Syncing...)'
                  : syncStatus === 'error'
                    ? 'Cloud Sync (Needs attention)'
                    : syncModifiedCount > 0
                      ? `Cloud Sync (${syncModifiedCount} pending)`
                      : 'Cloud Sync'
              }
              aria-label="Cloud Sync"
              aria-pressed={syncPanelOpen}
              onClick={onToggleSyncPanel}
              className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-[6px] border px-2 text-[12px] font-medium ${
                syncPanelOpen
                  ? 'border-[var(--border-strong)] bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="relative inline-flex shrink-0 items-center justify-center">
                <Cloud
                  className={`h-3.5 w-3.5 ${
                    syncPanelOpen ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                  }`}
                  strokeWidth={1.75}
                />
                <span
                  aria-hidden="true"
                  data-testid="top-sync-status-dot"
                  className={`absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full ${
                    syncStatus === 'error'
                      ? 'bg-[var(--status-error)]'
                      : syncStatus === 'syncing'
                        ? 'bg-[var(--accent)]'
                        : syncStatus === 'synced'
                          ? 'bg-[var(--status-success)]'
                          : syncModifiedCount > 0
                            ? 'bg-[var(--status-warning)]'
                            : 'bg-[var(--text-muted)]'
                  }`}
                />
              </span>
              <span className="hidden lg:inline">Sync</span>
            </button>
          )}

          {/* Item 3: AI rail toggle (Ctrl+Shift+A) */}
          <button
            type="button"
            data-testid="toggle-ai-btn"
            title="Toggle AI Assistant (Ctrl+Shift+A)"
            aria-label="Toggle AI Assistant"
            aria-pressed={rightRailOpen && !focusMode}
            onClick={onToggleRightRail}
            className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-[6px] border px-2 text-[12px] font-medium ${
              rightRailOpen && !focusMode
                ? 'border-[var(--border-strong)] bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <MessageSquareCode
              className={`h-3.5 w-3.5 shrink-0 ${
                rightRailOpen && !focusMode ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
              }`}
              strokeWidth={1.75}
            />
            <span className="hidden sm:inline">AI</span>
          </button>

          {/* Item 4: Account avatar button + categorized transient glass popover */}
          <div ref={accountMenuRef} className="relative shrink-0">
            <button
              type="button"
              data-testid={authUser ? 'auth-user-btn' : 'account-menu-btn'}
              aria-label={
                pendingSecurityAlertCount > 0
                  ? `Account menu (${pendingSecurityAlertCount} pending security alerts)`
                  : 'Account menu'
              }
              aria-expanded={accountMenuOpen}
              aria-haspopup="menu"
              onClick={() => {
                setSelectorOpen(false);
                setAccountMenuOpen((prev) => !prev);
              }}
              className={`relative inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-[6px] border px-1.5 text-[12px] font-medium ${
                accountMenuOpen
                  ? 'border-[var(--border-strong)] bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {authUser?.photoURL ? (
                <img
                  src={authUser.photoURL}
                  alt=""
                  className="h-5 w-5 rounded-[4px] object-cover"
                />
              ) : authUser ? (
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] bg-[var(--accent-subtle)] font-mono text-[10.5px] font-semibold text-[var(--accent)]">
                  {getUserInitials(authUser)}
                </span>
              ) : (
                <User className="h-3.5 w-3.5 text-[var(--text-secondary)]" strokeWidth={1.75} />
              )}
              {showAccountDot && (
                <span
                  aria-hidden="true"
                  data-testid={
                    pendingSecurityAlertCount > 0
                      ? 'auth-security-alert-dot'
                      : 'auth-announce-active-dot'
                  }
                  className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ${accountDotTone} ring-1 ring-[var(--bg-surface)]`}
                />
              )}
            </button>

            {accountMenuOpen && (
              <div
                role="menu"
                data-testid="auth-user-menu"
                className="v3-glass-popover v3-panel-enter absolute right-0 top-full z-50 mt-1.5 max-h-[min(560px,calc(100dvh-64px))] w-[272px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-[10px] border border-[var(--border-strong)] p-1.5"
              >
                {/* Account Header */}
                <div className="mb-1 border-b border-[var(--border-subtle)] px-2 pb-2 pt-1">
                  <div className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                    {authUser ? authUser.displayName || 'Signed In' : 'Local Workspace'}
                  </div>
                  <div className="truncate font-mono text-[11.5px] text-[var(--text-muted)]">
                    {authUser?.email ||
                      `${runtimeLabel} · ${storageMode === 'disk' ? 'Disk' : 'IndexedDB'}`}
                  </div>
                </div>

                {/* Category: Navigate */}
                <div className="px-2 pb-0.5 pt-1 text-[11.5px] font-medium text-[var(--text-muted)]">
                  Workspace
                </div>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-command-palette-btn"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onOpenCommandPalette();
                  }}
                  className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Command className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    <span className="truncate">Command Palette</span>
                  </span>
                  <kbd className="vesper-kbd font-mono text-[11px]">Ctrl+K</kbd>
                </button>

                {onOpenForum && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="menu-forum-btn"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onOpenForum();
                    }}
                    className="flex min-h-[44px] md:min-h-[36px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <MessagesSquare className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    <span className="truncate">Forum</span>
                  </button>
                )}

                {onOpenWhatsNew && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="menu-updates-btn"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onOpenWhatsNew();
                    }}
                    className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                      <span className="truncate">Updates &amp; Changelog</span>
                    </span>
                    {hasUnreadUpdates && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
                    )}
                  </button>
                )}

                {!isLabMode && langDef.supportsDebug && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onStepDebug();
                    }}
                    className="flex min-h-[44px] sm:hidden w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <StepForward className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                      <span className="truncate">Step Debug</span>
                    </span>
                    <kbd className="vesper-kbd font-mono text-[11px]">Ctrl+Shift+D</kbd>
                  </button>
                )}

                {/* Category: Settings & Storage */}
                <div className="mt-1 border-t border-[var(--border-subtle)] px-2 pb-0.5 pt-2 text-[11.5px] font-medium text-[var(--text-muted)]">
                  Preferences
                </div>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="settings-btn"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onOpenSettings();
                  }}
                  className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Settings className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    <span className="truncate">Settings</span>
                  </span>
                  <kbd className="vesper-kbd font-mono text-[11px]">Ctrl+,</kbd>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-storage-btn"
                  onClick={handleOpenStorage}
                  className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <HardDrive className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    <span className="truncate">Storage</span>
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {storageMode === 'disk' ? 'Disk' : 'IDB'}
                  </span>
                </button>

                {authUser && onOpenAccountSettings && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="auth-account-security-btn"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onOpenAccountSettings();
                    }}
                    className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Shield className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                      <span className="truncate">Account &amp; Security</span>
                    </span>
                    {pendingSecurityAlertCount > 0 && (
                      <span
                        data-testid="auth-account-security-badge"
                        className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-[4px] bg-[var(--bg-elevated)] px-1 font-mono text-[11px] font-semibold leading-none tabular-nums text-[var(--status-warning)]"
                      >
                        {pendingSecurityAlertCount}
                      </span>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  data-testid="theme-toggle-btn"
                  onClick={onToggleTheme}
                  className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {theme === 'dark' ? (
                      <Moon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    ) : (
                      <Sun className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    )}
                    <span className="truncate">Theme</span>
                  </span>
                  <span className="font-mono text-[11px] capitalize text-[var(--text-muted)]">
                    {theme}
                  </span>
                </button>

                {onToggleSolidMode && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="menu-solid-mode-btn"
                    onClick={onToggleSolidMode}
                    className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                      <span className="truncate">Surface</span>
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {solidMode ? 'Solid' : 'Glass'}
                    </span>
                  </button>
                )}

                {onToggleAudio && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="top-audio-toggle-btn"
                    onClick={onToggleAudio}
                    className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {audioEnabled ? (
                        <Volume2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                      ) : (
                        <VolumeX className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
                      )}
                      <span className="truncate">UI Audio</span>
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {audioEnabled ? 'On' : 'Muted'}
                    </span>
                  </button>
                )}

                {/* Category: Admin controls (owner-only) */}
                {authUser && canAnnounce && (onOpenAnnounce || onToggleMaintenance) && (
                  <>
                    <div className="mt-1 border-t border-[var(--border-subtle)] px-2 pb-0.5 pt-2 text-[11.5px] font-medium text-[var(--text-muted)]">
                      Admin
                    </div>
                    {onOpenAnnounce && (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="auth-announce-btn"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onOpenAnnounce();
                        }}
                        className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Megaphone className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                          <span className="truncate">Owner Announce</span>
                        </span>
                        {hasActiveAnnouncement && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-warning)]" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="auth-maintenance-toggle-btn"
                      disabled={maintenanceBusy}
                      onClick={() => {
                        if (onToggleMaintenance) {
                          void onToggleMaintenance(!maintenanceEnabled);
                        } else if (onOpenAnnounce) {
                          setAccountMenuOpen(false);
                          onOpenAnnounce();
                        }
                      }}
                      className="flex min-h-[44px] md:min-h-[36px] w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <Wrench
                          className={`h-3.5 w-3.5 shrink-0 ${
                            maintenanceEnabled
                              ? 'text-[var(--status-warning)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                          strokeWidth={1.75}
                        />
                        <span className="truncate">Maintenance Mode</span>
                      </span>
                      <span
                        className={`font-mono text-[11px] font-medium ${
                          maintenanceEnabled
                            ? 'text-[var(--status-warning)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {maintenanceBusy ? '...' : maintenanceEnabled ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  </>
                )}

                {/* Session Action */}
                {(authUser ? onSignOut : onOpenAuth) && (
                  <div className="mt-1 border-t border-[var(--border-subtle)] pt-1">
                    {authUser && onSignOut ? (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="auth-signout-btn"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onSignOut();
                        }}
                        className="flex min-h-[44px] md:min-h-[36px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <LogOut className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                        <span>Sign Out</span>
                      </button>
                    ) : (
                      onOpenAuth && (
                        <button
                          type="button"
                          role="menuitem"
                          data-testid="auth-signin-btn"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            onOpenAuth();
                          }}
                          className="flex min-h-[44px] md:min-h-[36px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]"
                        >
                          <LogIn className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                          <span>Sign In</span>
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Progressive Disclosure: slim 28px admin system notice strip when Maintenance Mode is ON */}
      {authUser && canAnnounce && maintenanceEnabled && (
        <div
          role="status"
          data-testid="maintenance-notice-strip"
          style={{
            borderLeftWidth: '2px',
            borderLeftColor: 'var(--status-warning)',
          }}
          className="relative z-30 flex h-7 w-full shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] lg:rounded-[6px] lg:border"
        >
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle
              className="h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <span className="truncate text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--text-primary)]">Maintenance mode active</span>
              {' — '}
              non-owner visitors see the lock screen.
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onToggleMaintenance && (
              <button
                type="button"
                data-testid="maintenance-strip-disable-btn"
                disabled={maintenanceBusy}
                onClick={() => void onToggleMaintenance(false)}
                className="inline-flex h-5 items-center rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11.5px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
              >
                {maintenanceBusy ? 'Updating...' : 'Turn off'}
              </button>
            )}
            {onOpenAnnounce && (
              <button
                type="button"
                data-testid="maintenance-strip-manage-btn"
                onClick={onOpenAnnounce}
                className="inline-flex h-5 items-center rounded-[4px] px-1.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                Manage
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
};
