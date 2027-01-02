import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  LogIn,
  LogOut,
  Maximize2,
  Megaphone,
  MessageSquareCode,
  MessagesSquare,
  Minimize2,
  Moon,
  MoreHorizontal,
  PanelLeft,
  Play,
  ScanLine,
  Settings,
  Share2,
  Shield,
  Square,
  StepForward,
  Sun,
  User,
  Volume2,
  VolumeX,
  X,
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
import { getStepDebugAvailability } from '@/hooks/useDebugger';
import type { CompilerStatus, ThemeMode } from '@/types/workbench';

interface TopBarProps {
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
  onOpenSettings: () => void;
  onOpenCommandPalette: () => void;
  authUser?: { email: string | null; displayName: string | null; photoURL: string | null } | null;
  onOpenAuth?: () => void;
  onSignOut?: () => void;
  onOpenAccountSettings?: () => void;
  pendingSecurityAlertCount?: number;
  canAnnounce?: boolean;
  hasActiveAnnouncement?: boolean;
  maintenanceEnabled?: boolean;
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
  appMode,
  onChangeAppMode,
  onOpenExportToLab,
  linkedLabFolder = null,
  onOpenLinkedFolder,
}) => {
  const hasModeSwitcher = Boolean(appMode && onChangeAppMode);
  const isLabMode = appMode === 'lab';
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [langSearch, setLangSearch] = useState('');
  const [cppMenuOpen, setCppMenuOpen] = useState(false);
  const [runtimePopoverOpen, setRuntimePopoverOpen] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement>(null);
  const langSearchInputRef = useRef<HTMLInputElement>(null);
  const cppMenuRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (langMenuOpen) {
      langSearchInputRef.current?.focus();
    }
  }, [langMenuOpen]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [accountMenuOpen]);

  const langDef = getLanguageDefinition(activeLanguage);
  const isExecuting =
    compilerStatus === 'compiling' ||
    compilerStatus === 'running' ||
    compilerStatus === 'waiting_stdin';

  const capabilityForActive = useMemo(() => {
    return capabilities?.languages.find((l) => l.id === activeLanguage);
  }, [capabilities, activeLanguage]);

  const canRun = useMemo(() => {
    if (!langDef.executable) return false;
    if (!langDef.requiresServerToolchain) return true;
    if (!capabilities) return true; // Optimistic until capabilities load; server handles errors cleanly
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

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
      if (cppMenuRef.current && !cppMenuRef.current.contains(e.target as Node)) {
        setCppMenuOpen(false);
      }
      if (runtimeRef.current && !runtimeRef.current.contains(e.target as Node)) {
        setRuntimePopoverOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLangMenuOpen(false);
        setCppMenuOpen(false);
        setRuntimePopoverOpen(false);
        setAccountMenuOpen(false);
        setMobileSheetOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const renderLanguagePopover = () => (
    <div
      data-testid="language-picker-popover"
      className="v3-glass-popover v3-panel-enter absolute left-0 top-full z-50 mt-1.5 flex max-h-[420px] w-[300px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-[10px]"
    >
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
        <input
          ref={langSearchInputRef}
          type="text"
          value={langSearch}
          onChange={(e) => setLangSearch(e.target.value)}
          placeholder={`Search ${SUPPORTED_LANGUAGES.length} languages or extensions...`}
          data-testid="language-search-input"
          className="v3-vesper-field w-full rounded-lg border px-2.5 py-1.5 text-[16px] md:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />
      </div>
      <div className="overflow-y-auto overflow-x-hidden p-1.5">
        {LANGUAGE_CATEGORIES.map((cat) => {
          const items = filteredLanguages.filter((l) => l.category === cat.id);
          if (items.length === 0) return null;
          return (
            <div key={cat.id} className="mb-2 last:mb-0">
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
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
                      setLangMenuOpen(false);
                      setLangSearch('');
                    }}
                    className={`grid min-h-[44px] md:min-h-[32px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg border px-2.5 py-2 md:py-1.5 text-left text-xs transition-colors ${
                      selected
                        ? 'v3-active-pill text-[var(--text-primary)]'
                        : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {selected ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                      ) : (
                        <span className="w-3.5 shrink-0" />
                      )}
                      <span className="truncate font-medium">{lang.name}</span>
                    </div>
                    <span className="justify-self-end whitespace-nowrap text-right font-mono text-[11px] text-[var(--text-muted)]">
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
          <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
            No matching language found.
          </div>
        )}
      </div>
    </div>
  );

  const pulseClass =
    lastRunPulse === 'pass'
      ? 'v3-pulse-pass'
      : lastRunPulse === 'fail'
        ? 'v3-pulse-fail'
        : '';

  return (
    <header
      data-testid="top-bar"
      className={`v3-glass-chrome v3-enter-topbar ${pulseClass} relative z-40 flex min-h-[52px] py-1 md:min-h-0 md:h-12 md:py-0 shrink-0 items-center justify-between gap-1.5 md:gap-2.5 border-b border-[var(--glass-border)] px-2 sm:px-2.5 md:px-3 lg:rounded-[10px] lg:border`}
    >
      {!isLabMode && (compilerStatus === 'compiling' || compilerStatus === 'running') && (
        <div
          aria-hidden="true"
          data-testid="top-run-shimmer"
          className="v3-run-shimmer"
        />
      )}
      {/* Left Cluster: Brand + Mode Switcher + (Code Mode: Rail toggle, Breadcrumb, Language) */}
      <div className="flex min-w-0 shrink items-center gap-1.5 md:gap-2">
        {hasModeSwitcher && (
          <>
            <span className="hidden lg:inline-flex shrink-0 items-center gap-1.5 pr-0.5 font-sans text-[13px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              <span
                aria-hidden="true"
                className="inline-flex h-5 items-center justify-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 font-mono text-[10.5px] font-semibold tracking-tight text-[var(--accent)]"
              >
                C++
              </span>
              <span className="hidden xl:inline">Studio</span>
            </span>

            <div
              role="tablist"
              aria-label="Workspace mode"
              data-testid="app-mode-switcher"
              className="inline-flex min-h-[36px] md:min-h-0 md:h-7 shrink-0 items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={appMode === 'lab'}
                data-testid="app-mode-lab-btn"
                title="Research Lab (Alt+1)"
                onClick={() => onChangeAppMode?.('lab')}
                className={`inline-flex h-full shrink-0 items-center gap-1 rounded-[4px] border px-2 md:px-2.5 text-[11.5px] md:text-[12px] font-medium whitespace-nowrap transition-colors ${
                  appMode === 'lab'
                    ? 'border-[var(--border-raised)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <FlaskConical
                  className={`hidden sm:inline-block h-3 w-3 shrink-0 ${
                    appMode === 'lab' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                  }`}
                  strokeWidth={1.75}
                />
                <span className="xl:hidden">Lab</span>
                <span className="hidden xl:inline">Research Lab</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={appMode === 'code'}
                data-testid="app-mode-code-btn"
                title="Code Studio (Alt+2)"
                onClick={() => onChangeAppMode?.('code')}
                className={`inline-flex h-full shrink-0 items-center gap-1 rounded-[4px] border px-2 md:px-2.5 text-[11.5px] md:text-[12px] font-medium whitespace-nowrap transition-colors ${
                  appMode === 'code'
                    ? 'border-[var(--border-raised)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Code2
                  className={`hidden sm:inline-block h-3 w-3 shrink-0 ${
                    appMode === 'code' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                  }`}
                  strokeWidth={1.75}
                />
                <span className="xl:hidden">Code</span>
                <span className="hidden xl:inline">Code Studio</span>
              </button>
            </div>
          </>
        )}

        {!isLabMode && (
          <>
            {hasModeSwitcher && (
              <span
                aria-hidden="true"
                className="hidden md:block h-4 w-[1px] shrink-0 bg-[var(--border-subtle)]"
              />
            )}

            <button
              type="button"
              data-testid="toggle-files-btn"
              title="Toggle File Rail (Ctrl+B)"
              aria-label="Toggle File Rail"
              aria-pressed={leftRailOpen && !focusMode}
              onClick={onToggleLeftRail}
              className="vesper-icon-well hidden md:inline-flex h-8 w-8 shrink-0 items-center justify-center"
            >
              <PanelLeft
                className={`h-3.5 w-3.5 ${
                  leftRailOpen && !focusMode ? 'text-[var(--accent)]' : ''
                }`}
                strokeWidth={1.75}
              />
            </button>

            <span
              title={activeFileName}
              className="hidden xl:inline-flex max-w-[140px] min-w-0 items-center gap-1.5 px-0.5 font-mono text-xs text-[var(--text-secondary)]"
            >
              <FileCode2
                className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="truncate">{activeFileName}</span>
            </span>

            {appMode === 'code' && linkedLabFolder && (
              <button
                type="button"
                data-testid="top-linked-lab-folder-chip"
                title={`Linked Research Lab folder: ${linkedLabFolder.folderName}`}
                onClick={() => onOpenLinkedFolder?.(linkedLabFolder.folderId)}
                className="hidden 2xl:inline-flex h-7 max-w-[148px] min-w-0 shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <FolderOpen className="h-3 w-3 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <span className="truncate">Lab: {linkedLabFolder.folderName}</span>
              </button>
            )}

            <span
              aria-hidden="true"
              className="hidden xl:block h-4 w-[1px] shrink-0 bg-[var(--border-subtle)]"
            />

            {/* Language + Standard / Dialect Control Cluster */}
            <div className="flex min-w-0 items-center gap-1">
              {/* Searchable Language Picker */}
              <div ref={langMenuRef} className="relative min-w-0">
                <button
                  type="button"
                  data-testid="language-picker-btn"
                  aria-expanded={langMenuOpen}
                  onClick={() => setLangMenuOpen((prev) => !prev)}
                  className={`vesper-top-pill vesper-top-pill-btn inline-flex min-h-[36px] sm:min-h-[44px] md:min-h-0 md:h-8 items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 text-xs font-medium ${
                    hasModeSwitcher
                      ? 'max-w-[84px] sm:max-w-[160px] md:max-w-[200px]'
                      : 'max-w-full md:max-w-[min(200px,100%)]'
                  }`}
                >
                  <span className="truncate">{langDef.name}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
                </button>
                {langMenuOpen && renderLanguagePopover()}
              </div>

              {/* Standard / Dialect Contextual Pill (strictly C++ only for C++ Standard) */}
              {activeLanguage === 'cpp' && (
                <div ref={cppMenuRef} className="relative hidden sm:block shrink-0">
                  <button
                    type="button"
                    aria-label="C++ Standard"
                    aria-haspopup="listbox"
                    aria-expanded={cppMenuOpen}
                    data-testid="cpp-standard-trigger"
                    onClick={() => setCppMenuOpen((prev) => !prev)}
                    className="vesper-top-pill vesper-top-pill-btn inline-flex h-8 shrink-0 items-center gap-1.5 px-2.5"
                  >
                    <span className="whitespace-nowrap font-mono text-[12px] font-medium leading-none text-[var(--text-primary)]">
                      {CPP_STANDARDS.find((std) => std.id === cppStandard)?.label ?? cppStandard}
                    </span>
                    <ChevronDown
                      className={`h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform ${
                        cppMenuOpen ? 'rotate-180' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>
                  {/* Synchronized sr-only native select preserves Playwright selectOption() & form semantics */}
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
                  {cppMenuOpen && (
                    <div
                      role="listbox"
                      aria-label="C++ Standard options"
                      data-testid="cpp-standard-popover"
                      className="v3-glass-popover v3-panel-enter absolute left-0 top-full z-50 mt-1.5 min-w-[132px] rounded-[10px] p-1"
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
                            onClick={() => {
                              onChangeCppStandard(std.id);
                              setCppMenuOpen(false);
                            }}
                            className={`flex min-h-[32px] w-full items-center justify-between gap-2 rounded-[6px] border px-2.5 py-1.5 text-left font-mono text-xs transition-colors ${
                              selected
                                ? 'v3-active-pill font-medium text-[var(--text-primary)]'
                                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span>{std.label}</span>
                            {selected && (
                              <Check
                                className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                                strokeWidth={1.75}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeLanguage === 'pseudocode' && (
                <div className="vesper-top-pill relative hidden sm:inline-flex h-8 max-w-[160px] shrink-0 items-center gap-1.5 px-2.5">
                  <span className="pointer-events-none truncate text-[12px] font-medium leading-none text-[var(--text-primary)]">
                    {PSEUDOCODE_DIALECTS.find((d) => d.id === pseudocodeDialect)?.name ?? pseudocodeDialect}
                  </span>
                  <ChevronDown
                    className="pointer-events-none h-3 w-3 shrink-0 text-[var(--text-muted)]"
                    strokeWidth={1.75}
                  />
                  <select
                    aria-label="Pseudocode Dialect"
                    data-testid="pseudocode-dialect-select"
                    value={pseudocodeDialect}
                    onChange={(e) => onChangePseudocodeDialect(e.target.value as PseudocodeDialectId)}
                    className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
                  >
                    {PSEUDOCODE_DIALECTS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Center Cluster: Primary Run / Stop + Step + Single/Multi (Code Studio only) */}
      {!isLabMode && (
        <div className="flex shrink-0 items-center gap-1.5">
          {isExecuting ? (
            <button
              type="button"
              data-testid="stop-btn"
              onClick={onStop}
              className="v3-run-btn v3-run-btn-active inline-flex min-h-[36px] sm:min-h-[44px] md:min-h-0 md:h-8 items-center gap-1.5 rounded-[6px] bg-[var(--status-error)] px-2.5 sm:px-3.5 text-xs font-semibold text-[var(--accent-fg)]"
            >
              <Square className="h-3 w-3 fill-current" strokeWidth={1.75} />
              <span>Stop</span>
            </button>
          ) : (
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
              className="v3-run-btn inline-flex min-h-[36px] sm:min-h-[44px] md:min-h-0 md:h-8 items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-2.5 sm:px-3.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Play className="h-3 w-3 fill-current" strokeWidth={1.75} />
              <span>Run</span>
            </button>
          )}

          {langDef.supportsDebug && (
            <button
              type="button"
              data-testid="step-btn"
              aria-disabled={stepUnavailableVisual || undefined}
              title={stepButtonTitle}
              onClick={onStepDebug}
              className={`vesper-top-pill vesper-top-pill-btn hidden md:inline-flex h-8 shrink-0 items-center gap-1.5 px-2.5 text-xs font-medium ${
                stepUnavailableVisual ? 'text-[var(--text-muted)] opacity-65' : ''
              }`}
            >
              <StepForward
                className={`h-3.5 w-3.5 shrink-0 ${
                  stepUnavailableVisual ? 'text-[var(--text-muted)]' : 'text-[var(--accent)]'
                }`}
                strokeWidth={1.75}
              />
              <span>Step</span>
            </button>
          )}

          {showBuildModeToggle && (activeLanguage === 'cpp' || activeLanguage === 'c') && (
            <fieldset
              data-testid="build-mode-toggle"
              aria-label="C++ Build Scope"
              className="m-0 hidden lg:inline-flex h-8 shrink-0 items-center gap-0.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5 text-[12px]"
            >
              {(['single', 'multi'] as BuildMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  data-testid={`build-mode-${mode}`}
                  onClick={() => onChangeBuildMode(mode)}
                  className={`h-full rounded-[4px] border px-2.5 font-medium capitalize transition-colors ${
                    buildMode === mode
                      ? 'v3-active-pill text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </fieldset>
          )}
        </div>
      )}

      {/* Right Cluster: Telemetry | Utility Strip | Workspace & AI */}
      <div className="flex shrink-0 items-center justify-end gap-1 md:gap-1.5">
        {/* Save to Lab Trigger (Code Studio mode) */}
        {!isLabMode && appMode === 'code' && onOpenExportToLab && (
          <button
            type="button"
            data-testid="top-save-to-lab-btn"
            title="Save current file & output to a Research Lab folder"
            aria-label="Save to Lab"
            onClick={onOpenExportToLab}
            className="vesper-top-pill vesper-top-pill-btn hidden sm:inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-2 xl:px-2.5 text-xs font-medium text-[var(--text-primary)]"
          >
            <FolderInput className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <span className="hidden lg:inline text-[12px]">Save to Lab</span>
          </button>
        )}

        {/* Telemetry Group: Runtime + Diagnostics (Code Studio only) */}
        {!isLabMode && (
          <>
            <div ref={runtimeRef} className="relative hidden shrink-0 lg:block">
              <button
                type="button"
                data-testid="runtime-badge"
                onClick={() => setRuntimePopoverOpen((prev) => !prev)}
                className="vesper-top-pill vesper-top-pill-btn inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    capabilities ? 'bg-[var(--status-success)]' : 'bg-[var(--text-muted)]'
                  }`}
                />
                <span>{runtimeLabel}</span>
              </button>
              {runtimePopoverOpen && (
                <div
                  data-testid="runtime-popover"
                  className="v3-glass-popover v3-panel-enter absolute right-0 top-full z-50 mt-1.5 w-64 rounded-[10px] p-3 text-xs"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-primary)]">Environment</span>
                    <span className="v3-active-pill rounded-[4px] border px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">
                      {runtimeLabel}
                    </span>
                  </div>
                  <div className="mb-2 text-[12px] text-[var(--text-secondary)]">
                    Storage:{' '}
                    <span className="font-mono text-[var(--text-primary)]">
                      {storageMode === 'disk' ? 'Local Disk (workspace/)' : 'Browser IndexedDB'}
                    </span>
                  </div>
                  <div className="max-h-44 space-y-0.5 overflow-y-auto border-t border-[var(--border-subtle)] pt-2">
                    {(capabilities?.languages ?? [])
                      .filter((l) => l.executionMode !== 'highlight-only')
                      .map((cap) => (
                        <div
                          key={cap.id}
                          className="flex items-center justify-between gap-2 rounded-[6px] px-1.5 py-1 text-[12px] transition-colors hover:bg-[var(--glass-hover-bg)]"
                        >
                          <span className="font-mono text-[var(--text-primary)]">{cap.id}</span>
                          <span
                            className={`truncate ${
                              cap.available
                                ? 'text-[var(--status-success)]'
                                : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {cap.available ? cap.version || cap.executionMode : 'Unavailable'}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>

            {/* Diagnostics Badge */}
            <button
              type="button"
              data-testid="problems-badge"
              title="Open Problems Dock"
              onClick={onClickProblems}
              style={
                errorCount > 0
                  ? {
                      borderColor: 'color-mix(in srgb, var(--status-error) 40%, var(--border-subtle))',
                      backgroundColor: 'color-mix(in srgb, var(--status-error) 8%, var(--bg-surface))',
                    }
                  : warningCount > 0
                    ? {
                        borderColor: 'color-mix(in srgb, var(--status-warning) 40%, var(--border-subtle))',
                        backgroundColor: 'color-mix(in srgb, var(--status-warning) 8%, var(--bg-surface))',
                      }
                    : undefined
              }
              className="vesper-top-pill vesper-top-pill-btn hidden md:inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 font-mono text-[12px] tabular-nums"
            >
              <span
                className={
                  errorCount > 0
                    ? 'font-medium text-[var(--status-error)]'
                    : 'text-[var(--text-muted)]'
                }
              >
                {errorCount}E
              </span>
              <span
                className={
                  warningCount > 0
                    ? 'font-medium text-[var(--status-warning)]'
                    : 'text-[var(--text-muted)]'
                }
              >
                {warningCount}W
              </span>
              {foreignCount > 0 && (
                <span className="rounded-[3px] bg-[var(--diag-foreign-bg)] px-1 text-[11px] font-medium text-[var(--diag-foreign)]">
                  {foreignCount}F
                </span>
              )}
            </button>

            <span
              aria-hidden="true"
              className="hidden lg:block h-4 w-[1px] shrink-0 bg-[var(--border-subtle)] mx-0.5"
            />

            {/* Utility Strip: Share, Import, Export, Focus */}
            {onOpenShare && (
              <button
                type="button"
                data-testid="share-btn"
                title="Share Permalink (#s=...)"
                aria-label="Share Permalink"
                onClick={onOpenShare}
                className="vesper-icon-well hidden lg:inline-flex h-8 w-8 2xl:w-auto shrink-0 items-center justify-center gap-1.5 whitespace-nowrap 2xl:px-2.5 text-xs"
              >
                <Share2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span className="hidden 2xl:inline">Share</span>
              </button>
            )}

            {onOpenImport && (
              <button
                type="button"
                data-testid="import-btn"
                title="Import File / Drive / Screenshot"
                aria-label="Import File, Drive link, or Screenshot"
                onClick={onOpenImport}
                className="vesper-icon-well hidden lg:inline-flex h-8 w-8 2xl:w-auto shrink-0 items-center justify-center gap-1.5 whitespace-nowrap 2xl:px-2.5 text-xs"
              >
                <ScanLine className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span className="hidden 2xl:inline">Import</span>
              </button>
            )}

            <button
              type="button"
              data-testid="export-btn"
              title="Export PDF / Word / ZIP"
              aria-label="Export PDF, Word, or ZIP"
              onClick={onOpenExport}
              className="vesper-icon-well hidden lg:inline-flex h-8 w-8 2xl:w-auto shrink-0 items-center justify-center gap-1.5 whitespace-nowrap 2xl:px-2.5 text-xs"
            >
              <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="hidden 2xl:inline">Export</span>
            </button>

            <button
              type="button"
              data-testid="focus-mode-btn"
              title={focusMode ? 'Exit Focus Mode (Ctrl+\\)' : 'Focus / Zen Mode (Ctrl+\\)'}
              aria-pressed={focusMode}
              onClick={onToggleFocusMode}
              className={`vesper-icon-well hidden md:inline-flex h-8 shrink-0 items-center justify-center gap-1.5 text-xs ${
                focusMode ? 'px-2.5 text-[var(--accent)]' : 'w-8'
              }`}
            >
              {focusMode ? (
                <Minimize2 className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              {focusMode && <span className="text-[12px] font-medium">Exit Focus</span>}
            </button>
          </>
        )}

        {/* Audio Cues Mute/Unmute Toggle — calm ghost icon (hidden < sm when Code mode pill is active to preserve 360px zero-overflow) */}
        {onToggleAudio && (
          <button
            type="button"
            data-testid="top-audio-toggle-btn"
            title={audioEnabled ? 'Mute UI audio cues' : 'Unmute UI audio cues'}
            aria-label={audioEnabled ? 'Mute UI audio cues' : 'Unmute UI audio cues'}
            aria-pressed={audioEnabled}
            onClick={onToggleAudio}
            className={`vesper-icon-ghost ${
              hasModeSwitcher && !isLabMode ? 'hidden sm:inline-flex' : 'inline-flex'
            } min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-8 md:w-8 shrink-0 items-center justify-center`}
          >
            {audioEnabled ? (
              <Volume2 className="h-4 w-4 md:h-3.5 md:w-3.5" strokeWidth={1.75} />
            ) : (
              <VolumeX className="h-4 w-4 md:h-3.5 md:w-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
            )}
          </button>
        )}

        {/* Compact Studio Slide Theme Toggle */}
        <button
          type="button"
          role="switch"
          aria-checked={theme === 'dark'}
          data-testid="theme-toggle-btn"
          title={`Switch to ${theme === 'dark' ? 'Daylight Light' : 'Obsidian Dark'} Theme`}
          aria-label="Toggle color theme"
          onClick={onToggleTheme}
          className="vesper-theme-toggle hidden md:inline-flex"
        >
          <Sun
            className="vesper-theme-toggle-glyph vesper-theme-toggle-glyph-sun h-3 w-3"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <Moon
            className="vesper-theme-toggle-glyph vesper-theme-toggle-glyph-moon h-3 w-3"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span className="vesper-theme-toggle-thumb" aria-hidden="true">
            {theme === 'dark' ? (
              <Moon className="h-2.5 w-2.5" strokeWidth={1.9} />
            ) : (
              <Sun className="h-2.5 w-2.5" strokeWidth={1.9} />
            )}
          </span>
        </button>

        <span
          aria-hidden="true"
          className="hidden md:block h-4 w-[1px] shrink-0 bg-[var(--border-subtle)] mx-0.5"
        />

        {/* Owner-only Announce & Maintenance shortcut (lg+; tablet/mobile keep the menu entries) */}
        {authUser && canAnnounce && onOpenAnnounce && (
          <div className="hidden lg:inline-flex shrink-0 items-center gap-1.5">
            {maintenanceEnabled && (
              <button
                type="button"
                data-testid="top-maintenance-active-btn"
                title="Maintenance mode is ON — click to manage or turn off"
                onClick={onOpenAnnounce}
                style={{
                  borderColor: 'color-mix(in srgb, var(--status-warning) 45%, transparent)',
                  backgroundColor: 'color-mix(in srgb, var(--status-warning) 14%, transparent)',
                  color: 'var(--status-warning)',
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2.5 text-[12px] font-semibold transition-colors duration-150 hover:opacity-90"
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]"
                />
                <span>Maintenance ON</span>
              </button>
            )}
            <button
              type="button"
              data-testid="top-announce-btn"
              title="Announcements & Maintenance Mode"
              aria-label="Announcements and maintenance mode"
              onClick={onOpenAnnounce}
              className="vesper-icon-well relative inline-flex h-8 w-8 shrink-0 items-center justify-center"
            >
              <Megaphone className="h-3.5 w-3.5" strokeWidth={1.75} />
              {(hasActiveAnnouncement || maintenanceEnabled) && (
                <span
                  aria-hidden="true"
                  className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]"
                />
              )}
            </button>
          </div>
        )}

        {/* Community Forum Trigger */}
        {onOpenForum && (
          <button
            type="button"
            data-testid="top-forum-btn"
            title="Community Forum"
            aria-label="Open Community Forum"
            onClick={onOpenForum}
            className="vesper-top-pill vesper-top-pill-btn hidden sm:inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap px-2 xl:px-2.5 text-xs font-medium"
          >
            <MessagesSquare
              className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
              strokeWidth={1.75}
            />
            <span className="hidden xl:inline text-[12px]">Forum</span>
          </button>
        )}

        {/* Cloud Sync Floating Side Panel Trigger */}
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
            aria-label="Open Cloud Sync panel"
            aria-pressed={syncPanelOpen}
            onClick={onToggleSyncPanel}
            className="vesper-top-pill vesper-top-pill-btn relative hidden sm:inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap px-2 xl:px-2.5 text-xs font-medium"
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
            <span className="hidden xl:inline text-[12px]">Sync</span>
          </button>
        )}

        {/* Settings */}
        <button
          type="button"
          data-testid="settings-btn"
          title="Settings (Ctrl+,)"
          aria-label="Settings"
          onClick={onOpenSettings}
          className="vesper-icon-well hidden md:inline-flex h-8 w-8 shrink-0 items-center justify-center"
        >
          <Settings className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>

        {/* Account / Auth Trigger */}
        {(onOpenAuth || authUser) && (
          <div ref={accountMenuRef} className="relative hidden md:block">
            {authUser ? (
              <>
                <button
                  type="button"
                  data-testid="auth-user-btn"
                  aria-label={
                    pendingSecurityAlertCount > 0
                      ? `Account menu (${pendingSecurityAlertCount} pending security alert${pendingSecurityAlertCount === 1 ? '' : 's'})`
                      : 'Account menu'
                  }
                  aria-expanded={accountMenuOpen}
                  onClick={() => setAccountMenuOpen((prev) => !prev)}
                  className="vesper-top-pill vesper-top-pill-btn inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-xs text-[var(--text-primary)]"
                >
                  <span className="relative inline-flex shrink-0 items-center justify-center">
                    {authUser.photoURL ? (
                      <img
                        src={authUser.photoURL}
                        alt=""
                        className="h-4 w-4 rounded-full object-cover"
                      />
                    ) : (
                      <User className="h-3.5 w-3.5 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    )}
                    {pendingSecurityAlertCount > 0 && (
                      <span
                        aria-hidden="true"
                        data-testid="auth-security-alert-dot"
                        className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[var(--status-warning)] ring-1 ring-[var(--bg-surface)]"
                      />
                    )}
                  </span>
                  <span className="hidden max-w-[96px] truncate xl:inline">
                    {authUser.displayName || authUser.email || 'Account'}
                  </span>
                  {canAnnounce && hasActiveAnnouncement && (
                    <span
                      aria-hidden="true"
                      data-testid="auth-announce-active-dot"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-warning)]"
                    />
                  )}
                </button>
                {accountMenuOpen && (
                  <div
                    data-testid="auth-user-menu"
                    className="v3-glass-popover v3-panel-enter absolute right-0 top-full z-50 mt-1.5 w-56 rounded-[10px] p-2"
                  >
                    <div className="mb-1.5 border-b border-[var(--border-subtle)] px-2 pb-1.5">
                      <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {authUser.displayName || 'Signed In'}
                      </div>
                      {authUser.email && (
                        <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                          {authUser.email}
                        </div>
                      )}
                    </div>
                    {onOpenAccountSettings && (
                      <button
                        type="button"
                        data-testid="auth-account-security-btn"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onOpenAccountSettings();
                        }}
                        className="mb-0.5 flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Shield className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                          <span className="truncate">Account &amp; Security</span>
                        </span>
                        {pendingSecurityAlertCount > 0 && (
                          <span
                            data-testid="auth-account-security-badge"
                            style={{
                              backgroundColor:
                                'color-mix(in srgb, var(--status-warning) 16%, var(--bg-surface))',
                              borderColor:
                                'color-mix(in srgb, var(--status-warning) 50%, var(--border-subtle))',
                            }}
                            className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full border px-1 font-mono text-[11px] font-semibold leading-none tabular-nums text-[var(--status-warning)]"
                          >
                            {pendingSecurityAlertCount}
                          </span>
                        )}
                      </button>
                    )}
                    {canAnnounce && onOpenAnnounce && (
                      <button
                        type="button"
                        data-testid="auth-announce-btn"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onOpenAnnounce();
                        }}
                        className="mb-0.5 flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Megaphone className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                          <span className="truncate">Announce</span>
                        </span>
                        {hasActiveAnnouncement && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-warning)]" />
                        )}
                      </button>
                    )}
                    {onSignOut && (
                      <button
                        type="button"
                        data-testid="auth-signout-btn"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onSignOut();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--glass-hover-bg)] hover:text-[var(--text-primary)]"
                      >
                        <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>Sign Out</span>
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              onOpenAuth && (
                <button
                  type="button"
                  data-testid="auth-signin-btn"
                  title="Sign In"
                  aria-label="Sign In"
                  onClick={onOpenAuth}
                  className="vesper-top-pill vesper-top-pill-btn inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <LogIn className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span className="hidden xl:inline">Sign In</span>
                </button>
              )
            )}
          </div>
        )}

        {/* Right AI Rail Toggle */}
        <button
          type="button"
          data-testid="toggle-ai-btn"
          title="Toggle AI Assistant (Ctrl+Shift+A)"
          aria-label="Toggle AI Assistant"
          aria-pressed={rightRailOpen && !focusMode}
          onClick={onToggleRightRail}
          className="vesper-icon-well hidden md:inline-flex h-8 w-8 xl:w-auto shrink-0 items-center justify-center gap-1.5 xl:px-2.5 text-xs font-medium"
        >
          <MessageSquareCode
            className={`h-3.5 w-3.5 shrink-0 ${
              rightRailOpen && !focusMode ? 'text-[var(--accent)]' : ''
            }`}
            strokeWidth={1.75}
          />
          <span className="hidden xl:inline text-[12px]">AI</span>
        </button>

        {/* Mobile Overflow Tools Trigger */}
        <button
          type="button"
          data-testid="mobile-overflow-btn"
          aria-label="More tools and settings"
          onClick={() => setMobileSheetOpen(true)}
          className="vesper-icon-ghost relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center md:hidden"
        >
          <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
          {pendingSecurityAlertCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[var(--status-warning)] ring-1 ring-[var(--bg-surface)]"
            />
          )}
        </button>
      </div>

      {/* Mobile Bottom Tools Sheet (portaled outside header backdrop-filter/transform) */}
      {mobileSheetOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end justify-center md:hidden">
          <button
            type="button"
            aria-label="Close actions sheet"
            className="v3-modal-backdrop absolute inset-0"
            onClick={() => setMobileSheetOpen(false)}
          />
          <div
            data-testid="mobile-overflow-sheet"
            className="v3-glass-popover v3-panel-enter relative z-10 mb-2 flex max-h-[85dvh] w-full max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-[14px] p-3 pb-[calc(12px+env(safe-area-inset-bottom))]"
          >
            <div className="mb-2.5 flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
              <div className="min-w-0">
                <div className="truncate font-sans text-[15px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text-primary)]">
                  Workbench Actions
                </div>
                <div className="mt-0.5 truncate font-mono text-[11.5px] text-[var(--text-secondary)]">
                  {runtimeLabel} · {storageMode === 'disk' ? 'Disk' : 'IndexedDB'}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close actions sheet"
                onClick={() => setMobileSheetOpen(false)}
                className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] items-center justify-center"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain">
              {!isLabMode && appMode === 'code' && onOpenExportToLab && (
                <button
                  type="button"
                  data-testid="mobile-save-to-lab-btn"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenExportToLab();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <FolderInput className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Save to Research Lab</span>
                </button>
              )}

              {!isLabMode && appMode === 'code' && linkedLabFolder && onOpenLinkedFolder && (
                <button
                  type="button"
                  data-testid="mobile-linked-lab-folder-btn"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenLinkedFolder(linkedLabFolder.folderId);
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <FolderOpen className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                    <span className="truncate">Open Linked Folder</span>
                  </span>
                  <span className="max-w-[130px] truncate font-mono text-[11px] text-[var(--text-secondary)]">
                    {linkedLabFolder.folderName}
                  </span>
                </button>
              )}

              {!isLabMode && activeLanguage === 'cpp' && (
                <div className="flex min-h-[44px] items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] px-3">
                  <span className="text-xs font-medium text-[var(--text-primary)]">C++ Standard</span>
                  <div className="vesper-top-pill relative inline-flex min-h-[36px] items-center gap-1.5 px-2.5">
                    <span className="pointer-events-none whitespace-nowrap font-mono text-xs font-medium text-[var(--text-primary)]">
                      {CPP_STANDARDS.find((std) => std.id === cppStandard)?.label ?? cppStandard}
                    </span>
                    <ChevronDown
                      className="pointer-events-none h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                      strokeWidth={1.75}
                    />
                    <select
                      aria-label="Mobile C++ Standard"
                      value={cppStandard}
                      onChange={(e) => onChangeCppStandard(e.target.value as CppStandard)}
                      className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
                    >
                      {CPP_STANDARDS.map((std) => (
                        <option key={std.id} value={std.id}>
                          {std.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {!isLabMode && activeLanguage === 'pseudocode' && (
                <div className="flex min-h-[44px] items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] px-3">
                  <span className="text-xs font-medium text-[var(--text-primary)]">Dialect</span>
                  <div className="vesper-top-pill relative inline-flex min-h-[36px] max-w-[190px] items-center gap-1.5 px-2.5">
                    <span className="pointer-events-none truncate text-xs font-medium text-[var(--text-primary)]">
                      {PSEUDOCODE_DIALECTS.find((d) => d.id === pseudocodeDialect)?.name ??
                        pseudocodeDialect}
                    </span>
                    <ChevronDown
                      className="pointer-events-none h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                      strokeWidth={1.75}
                    />
                    <select
                      aria-label="Mobile Pseudocode Dialect"
                      value={pseudocodeDialect}
                      onChange={(e) =>
                        onChangePseudocodeDialect(e.target.value as PseudocodeDialectId)
                      }
                      className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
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

              {!isLabMode && langDef.supportsDebug && (
                <button
                  type="button"
                  aria-disabled={stepUnavailableVisual || undefined}
                  title={stepButtonTitle}
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onStepDebug();
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-lg px-3 text-left text-xs font-medium transition-colors hover:bg-[var(--glass-hover-bg)] ${
                    stepUnavailableVisual
                      ? 'text-[var(--text-muted)] opacity-70'
                      : 'text-[var(--text-primary)]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <StepForward
                      className={`h-4 w-4 shrink-0 ${
                        stepUnavailableVisual ? 'text-[var(--text-muted)]' : 'text-[var(--accent)]'
                      }`}
                      strokeWidth={1.75}
                    />
                    <span className="truncate">Step Debug &amp; Memory</span>
                  </span>
                  {stepUnavailableVisual && (
                    <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                      {stepDebugAvailability.state === 'missing_gdb'
                        ? 'No GDB'
                        : stepDebugAvailability.state === 'missing_compiler'
                          ? 'No GCC'
                          : 'Offline'}
                    </span>
                  )}
                </button>
              )}

              {!isLabMode && showBuildModeToggle && (activeLanguage === 'cpp' || activeLanguage === 'c') && (
                <div className="flex min-h-[44px] items-center justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] px-3">
                  <span className="text-xs font-medium text-[var(--text-primary)]">Build Scope</span>
                  <div className="flex gap-1">
                    {(['single', 'multi'] as BuildMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onChangeBuildMode(mode)}
                        className={`min-h-[44px] rounded-[6px] border px-3 text-xs font-medium capitalize transition-colors ${
                          buildMode === mode
                            ? 'v3-active-pill text-[var(--text-primary)]'
                            : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--glass-hover-bg)]'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {!isLabMode && <div className="my-1 border-t border-[var(--border-subtle)]" />}

              {!isLabMode && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onClickProblems();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-[6px] px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <span className="flex items-center gap-2.5">
                    <AlertCircle className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    <span>Problems &amp; Diagnostics</span>
                  </span>
                  <span className="font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {errorCount}E · {warningCount}W · {foreignCount}F
                  </span>
                </button>
              )}

              {!isLabMode && onOpenTemplates && (
                <button
                  type="button"
                  data-testid="mobile-templates-btn"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenTemplates();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <BookOpen className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Starter Templates</span>
                </button>
              )}

              {!isLabMode && onOpenShare && (
                <button
                  type="button"
                  data-testid="mobile-share-btn"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenShare();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <Share2 className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Share Permalink</span>
                </button>
              )}

              {!isLabMode && onOpenImport && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenImport();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <ScanLine className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Import File / Drive / Screenshot</span>
                </button>
              )}

              {!isLabMode && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenExport();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <Download className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  <span>Export (PDF / Word .docx / ZIP)</span>
                </button>
              )}

              {!isLabMode && <div className="my-1 border-t border-[var(--border-subtle)]" />}

              {onToggleAudio && (
                <button
                  type="button"
                  onClick={onToggleAudio}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-[6px] px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <span className="flex items-center gap-2.5">
                    {audioEnabled ? (
                      <Volume2 className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    ) : (
                      <VolumeX className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.75} />
                    )}
                    <span>UI Audio Cues</span>
                  </span>
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    {audioEnabled ? 'On' : 'Muted'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onToggleTheme();
                }}
                className="flex min-h-[44px] w-full items-center justify-between rounded-[6px] px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
              >
                <span className="flex items-center gap-2.5">
                  {theme === 'dark' ? (
                    <Sun className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  ) : (
                    <Moon className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  )}
                  <span>Color Theme</span>
                </span>
                <span className="text-[12px] capitalize text-[var(--text-secondary)]">{theme}</span>
              </button>

              {onToggleSolidMode && (
                <button
                  type="button"
                  data-testid="mobile-solid-mode-btn"
                  onClick={onToggleSolidMode}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <span>Surface Mode</span>
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    {solidMode ? 'Solid' : 'Studio Glass'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMobileSheetOpen(false);
                  onOpenCommandPalette();
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
              >
                <Command className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Command Palette</span>
              </button>

              {onOpenForum && (
                <button
                  type="button"
                  data-testid="mobile-forum-btn"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenForum();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <MessagesSquare className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Community Forum</span>
                </button>
              )}

              {onToggleSyncPanel && (
                <button
                  type="button"
                  data-testid="mobile-sync-panel-btn"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onToggleSyncPanel();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <span className="flex items-center gap-2.5">
                    <Cloud className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>Cloud Sync Panel</span>
                  </span>
                  {syncModifiedCount > 0 && (
                    <span className="font-mono text-[11px] tabular-nums text-[var(--status-warning)]">
                      {syncModifiedCount} pending
                    </span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMobileSheetOpen(false);
                  onOpenSettings();
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
              >
                <Settings className="h-4 w-4 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Workbench Settings &amp; Vault</span>
              </button>

              {authUser && onOpenAccountSettings && (
                <button
                  type="button"
                  data-testid="mobile-account-security-btn"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenAccountSettings();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-lg border-t border-[var(--border-subtle)] px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Shield className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                    <span className="truncate">Account &amp; Security</span>
                  </span>
                  {pendingSecurityAlertCount > 0 && (
                    <span
                      data-testid="mobile-account-security-badge"
                      style={{
                        backgroundColor:
                          'color-mix(in srgb, var(--status-warning) 16%, var(--bg-surface))',
                        borderColor:
                          'color-mix(in srgb, var(--status-warning) 50%, var(--border-subtle))',
                      }}
                      className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full border px-1.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--status-warning)]"
                    >
                      {pendingSecurityAlertCount}
                    </span>
                  )}
                </button>
              )}

              {authUser && canAnnounce && onOpenAnnounce && (
                <button
                  type="button"
                  data-testid="mobile-announce-btn"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenAnnounce();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-lg border-t border-[var(--border-subtle)] px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Megaphone className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                    <span className="truncate">
                      {maintenanceEnabled ? 'Maintenance ON' : 'Announce / Maintenance'}
                    </span>
                  </span>
                  {(hasActiveAnnouncement || maintenanceEnabled) && (
                    <span className="shrink-0 font-mono text-[11px] text-[var(--status-warning)]">
                      {maintenanceEnabled ? 'Locked' : 'Live'}
                    </span>
                  )}
                </button>
              )}

              {authUser && onSignOut && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onSignOut();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-lg border-t border-[var(--border-subtle)] px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <LogOut className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                    <span className="truncate">Sign Out</span>
                  </span>
                  <span className="max-w-[140px] truncate font-mono text-[11px] text-[var(--text-muted)]">
                    {authUser.email || authUser.displayName}
                  </span>
                </button>
              )}
              {!authUser && onOpenAuth && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenAuth();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg border-t border-[var(--border-subtle)] px-3 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--glass-hover-bg)]"
                >
                  <LogIn className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Sign In</span>
                </button>
              )}
            </div>
          </div>
        </div>,
          document.body
        )}
    </header>
  );
};
