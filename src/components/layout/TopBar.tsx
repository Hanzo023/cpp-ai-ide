import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Command,
  Download,
  LogIn,
  LogOut,
  Maximize2,
  Minimize2,
  Moon,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Play,
  ScanLine,
  Server,
  Settings,
  MessageSquareCode,
  Square,
  StepForward,
  Sun,
  User,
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
  onOpenImport?: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
  onOpenCommandPalette: () => void;
  authUser?: { email: string | null; displayName: string | null; photoURL: string | null } | null;
  onOpenAuth?: () => void;
  onSignOut?: () => void;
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
  onOpenImport,
  onOpenExport,
  onOpenSettings,
  onOpenCommandPalette,
  authUser,
  onOpenAuth,
  onSignOut,
}) => {
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [langSearch, setLangSearch] = useState('');
  const [runtimePopoverOpen, setRuntimePopoverOpen] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);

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
      if (runtimeRef.current && !runtimeRef.current.contains(e.target as Node)) {
        setRuntimePopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const renderLanguagePopover = () => (
    <div
      data-testid="language-picker-popover"
      className="absolute left-0 top-full z-50 mt-1 flex max-h-[420px] w-[320px] max-w-[calc(100vw-16px)] flex-col rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-overlay"
    >
      <div className="border-b border-[var(--border-subtle)] p-2">
        <input
          type="text"
          autoFocus
          value={langSearch}
          onChange={(e) => setLangSearch(e.target.value)}
          placeholder={`Search ${SUPPORTED_LANGUAGES.length} languages or extensions...`}
          data-testid="language-search-input"
          className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[16px] md:text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
        />
      </div>
      <div className="overflow-y-auto p-1.5">
        {LANGUAGE_CATEGORIES.map((cat) => {
          const items = filteredLanguages.filter((l) => l.category === cat.id);
          if (items.length === 0) return null;
          return (
            <div key={cat.id} className="mb-2 last:mb-0">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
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
                    className={`flex min-h-[44px] md:min-h-[28px] w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-xs transition-colors ${
                      selected
                        ? 'bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {selected ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                      ) : (
                        <span className="w-3.5 shrink-0" />
                      )}
                      <span className="truncate font-medium">{lang.name}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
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

  return (
    <header
      data-testid="top-bar"
      className="relative z-30 flex min-h-[56px] py-1.5 md:min-h-0 md:h-10 md:py-0 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 md:px-2.5"
    >
      {/* Left Cluster: Rail toggle + Breadcrumb + Searchable Language Pill */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button"
          data-testid="toggle-files-btn"
          title="Toggle File Rail (Ctrl+B)"
          aria-label="Toggle File Rail"
          aria-pressed={leftRailOpen && !focusMode}
          onClick={onToggleLeftRail}
          className={`hidden md:inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border transition-colors ${
            leftRailOpen && !focusMode
              ? 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <PanelLeft className="h-3.5 w-3.5" />
        </button>

        <span
          title={activeFileName}
          className="hidden lg:inline-block max-w-[180px] truncate font-mono text-xs text-[var(--text-secondary)]"
        >
          {activeFileName}
        </span>

        {/* Searchable Language Picker */}
        <div ref={langMenuRef} className="relative min-w-0">
          <button
            type="button"
            data-testid="language-picker-btn"
            aria-expanded={langMenuOpen}
            onClick={() => setLangMenuOpen((prev) => !prev)}
            className="inline-flex min-h-[44px] md:min-h-0 md:h-7 max-w-[min(165px,100%)] md:max-w-[min(200px,100%)] items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 md:px-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]"
          >
            <span className="truncate">{langDef.name}</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
          </button>
          {langMenuOpen && renderLanguagePopover()}
        </div>

        {/* Standard / Dialect Contextual Pill (Desktop + Tablet) */}
        {activeLanguage === 'cpp' && (
          <div className="relative hidden sm:inline-flex shrink-0 items-center">
            <select
              aria-label="C++ Standard"
              data-testid="cpp-standard-select"
              value={cppStandard}
              onChange={(e) => onChangeCppStandard(e.target.value as CppStandard)}
              className="h-7 shrink-0 appearance-none whitespace-nowrap rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] pl-2 pr-6 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              {CPP_STANDARDS.map((std) => (
                <option key={std.id} value={std.id}>
                  {std.label}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-[var(--text-muted)]" />
          </div>
        )}

        {activeLanguage === 'pseudocode' && (
          <div className="relative hidden sm:inline-flex shrink-0 items-center">
            <select
              aria-label="Pseudocode Dialect"
              data-testid="pseudocode-dialect-select"
              value={pseudocodeDialect}
              onChange={(e) => onChangePseudocodeDialect(e.target.value as PseudocodeDialectId)}
              className="h-7 max-w-[150px] shrink-0 appearance-none whitespace-nowrap rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] pl-2 pr-6 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              {PSEUDOCODE_DIALECTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-[var(--text-muted)]" />
          </div>
        )}
      </div>

      {/* Center Cluster: Primary Run / Stop + Step + Single/Multi */}
      <div className="flex shrink-0 items-center gap-1.5">
        {isExecuting ? (
          <button
            type="button"
            data-testid="stop-btn"
            onClick={onStop}
            className="inline-flex min-h-[44px] md:min-h-0 md:h-7 items-center gap-1.5 rounded bg-[var(--status-error)] px-3 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90"
          >
            <Square className="h-3 w-3 fill-current" />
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
            className="inline-flex min-h-[44px] md:min-h-0 md:h-7 items-center gap-1.5 rounded bg-[var(--accent)] px-3 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Play className="h-3 w-3 fill-current" />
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
            className={`hidden md:inline-flex h-7 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] ${
              stepUnavailableVisual
                ? 'text-[var(--text-muted)] opacity-65'
                : 'text-[var(--text-primary)]'
            }`}
          >
            <StepForward
              className={`h-3.5 w-3.5 ${
                stepUnavailableVisual ? 'text-[var(--text-muted)]' : 'text-[var(--accent)]'
              }`}
            />
            <span>Step</span>
          </button>
        )}

        {showBuildModeToggle && (activeLanguage === 'cpp' || activeLanguage === 'c') && (
          <div
            data-testid="build-mode-toggle"
            role="group"
            aria-label="C++ Build Scope"
            className="hidden md:inline-flex h-7 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[11px]"
          >
            {(['single', 'multi'] as BuildMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                data-testid={`build-mode-${mode}`}
                onClick={() => onChangeBuildMode(mode)}
                className={`rounded px-2 py-0.5 font-medium capitalize transition-colors ${
                  buildMode === mode
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Right Cluster: Desktop Controls + Mobile Overflow Trigger */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
        {/* Runtime Environment Indicator */}
        <div ref={runtimeRef} className="relative hidden lg:block">
          <button
            type="button"
            data-testid="runtime-badge"
            onClick={() => setRuntimePopoverOpen((prev) => !prev)}
            className="inline-flex h-7 items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <Server className="h-3 w-3 text-[var(--status-success)]" />
            <span>{runtimeLabel}</span>
          </button>
          {runtimePopoverOpen && (
            <div
              data-testid="runtime-popover"
              className="absolute right-0 top-full z-50 mt-1 w-64 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-xs shadow-overlay"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">Environment</span>
                <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                  {runtimeLabel}
                </span>
              </div>
              <div className="mb-2 text-[11px] text-[var(--text-secondary)]">
                Storage: <span className="font-mono text-[var(--text-primary)]">{storageMode === 'disk' ? 'Local Disk (workspace/)' : 'Browser IndexedDB'}</span>
              </div>
              <div className="max-h-44 space-y-1 overflow-y-auto border-t border-[var(--border-subtle)] pt-2">
                {(capabilities?.languages ?? [])
                  .filter((l) => l.executionMode !== 'highlight-only')
                  .map((cap) => (
                    <div key={cap.id} className="flex items-center justify-between gap-2 text-[11px]">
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
          className="hidden md:inline-flex h-7 items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 font-mono text-[11px] tabular-nums hover:border-[var(--border-strong)]"
        >
          <span className={errorCount > 0 ? 'text-[var(--status-error)]' : 'text-[var(--text-secondary)]'}>
            {errorCount}E
          </span>
          <span className={warningCount > 0 ? 'text-[var(--status-warning)]' : 'text-[var(--text-muted)]'}>
            {warningCount}W
          </span>
          {foreignCount > 0 && (
            <span className="rounded bg-[var(--diag-foreign-bg)] px-1 text-[10px] font-medium text-[var(--diag-foreign)]">
              {foreignCount}F
            </span>
          )}
        </button>

        {/* Import File / Drive / Screenshot Trigger */}
        {onOpenImport && (
          <button
            type="button"
            data-testid="import-btn"
            title="Import File / Drive / Screenshot"
            aria-label="Import File, Drive link, or Screenshot"
            onClick={onOpenImport}
            className="hidden md:inline-flex h-7 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <ScanLine className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Import</span>
          </button>
        )}

        {/* Unified Export Trigger */}
        <button
          type="button"
          data-testid="export-btn"
          title="Export PDF / Word / ZIP"
          onClick={onOpenExport}
          className="hidden md:inline-flex h-7 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Export</span>
        </button>

        {/* Focus / Zen Mode */}
        <button
          type="button"
          data-testid="focus-mode-btn"
          title={focusMode ? 'Exit Focus Mode (Ctrl+\\)' : 'Focus / Zen Mode (Ctrl+\\)'}
          aria-pressed={focusMode}
          onClick={onToggleFocusMode}
          className={`hidden md:inline-flex h-7 items-center gap-1 rounded px-2 text-xs transition-colors ${
            focusMode
              ? 'border border-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--accent)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          {focusMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          {focusMode && <span className="text-[11px] font-medium">Exit Focus</span>}
        </button>

        {/* Theme Toggle */}
        <button
          type="button"
          data-testid="theme-toggle-btn"
          title={`Switch to ${theme === 'dark' ? 'Daylight Light' : 'Obsidian Dark'} Theme`}
          aria-label="Toggle color theme"
          onClick={onToggleTheme}
          className="hidden md:inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </button>

        {/* Settings */}
        <button
          type="button"
          data-testid="settings-btn"
          title="Settings (Ctrl+,)"
          aria-label="Settings"
          onClick={onOpenSettings}
          className="hidden md:inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        {/* Command Palette */}
        <button
          type="button"
          data-testid="command-palette-btn"
          title="Command Palette (Ctrl+K / F1)"
          aria-label="Command Palette"
          onClick={onOpenCommandPalette}
          className="hidden md:inline-flex h-7 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 font-mono text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <Command className="h-3 w-3" />
          <span className="hidden xl:inline">K</span>
        </button>

        {/* Account / Auth Trigger */}
        {(onOpenAuth || authUser) && (
          <div ref={accountMenuRef} className="relative hidden md:block">
            {authUser ? (
              <>
                <button
                  type="button"
                  data-testid="auth-user-btn"
                  aria-label="Account menu"
                  aria-expanded={accountMenuOpen}
                  onClick={() => setAccountMenuOpen((prev) => !prev)}
                  className="inline-flex h-7 items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                >
                  {authUser.photoURL ? (
                    <img
                      src={authUser.photoURL}
                      alt=""
                      className="h-4 w-4 rounded-full object-cover"
                    />
                  ) : (
                    <User className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  )}
                  <span className="hidden max-w-[96px] truncate xl:inline">
                    {authUser.displayName || authUser.email || 'Account'}
                  </span>
                </button>
                {accountMenuOpen && (
                  <div
                    data-testid="auth-user-menu"
                    className="absolute right-0 top-full z-50 mt-1 w-56 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 shadow-overlay"
                  >
                    <div className="mb-1.5 border-b border-[var(--border-subtle)] px-2 pb-1.5">
                      <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {authUser.displayName || 'Signed In'}
                      </div>
                      {authUser.email && (
                        <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                          {authUser.email}
                        </div>
                      )}
                    </div>
                    {onSignOut && (
                      <button
                        type="button"
                        data-testid="auth-signout-btn"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onSignOut();
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <LogOut className="h-3.5 w-3.5" />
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
                  className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  <LogIn className="h-3.5 w-3.5" />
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
          className={`hidden md:inline-flex h-7 items-center gap-1 rounded border px-2 text-xs transition-colors ${
            rightRailOpen && !focusMode
              ? 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <MessageSquareCode className="h-3.5 w-3.5 text-[var(--accent)]" />
          <PanelRight className="h-3.5 w-3.5" />
        </button>

        {/* Mobile Overflow Tools Trigger */}
        <button
          type="button"
          data-testid="mobile-overflow-btn"
          aria-label="More tools and settings"
          onClick={() => setMobileSheetOpen(true)}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] md:hidden"
        >
          <MoreHorizontal className="h-5 w-5" />
        </button>
      </div>

      {/* Mobile Bottom Tools Sheet */}
      {mobileSheetOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center md:hidden">
          <div
            className="absolute inset-0"
            style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 65%, transparent)' }}
            onClick={() => setMobileSheetOpen(false)}
          />
          <div
            data-testid="mobile-overflow-sheet"
            className="relative z-10 mb-2 w-full max-w-[calc(100vw-16px)] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 pb-[calc(12px+env(safe-area-inset-bottom))] shadow-overlay"
          >
            <div className="mb-2 flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                  Workbench Actions
                </div>
                <div className="truncate font-mono text-[11px] text-[var(--text-secondary)]">
                  {runtimeLabel} · {storageMode === 'disk' ? 'Disk' : 'IndexedDB'}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close actions sheet"
                onClick={() => setMobileSheetOpen(false)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              {activeLanguage === 'cpp' && (
                <div className="flex min-h-[44px] items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3">
                  <span className="text-xs font-medium text-[var(--text-primary)]">C++ Standard</span>
                  <select
                    aria-label="Mobile C++ Standard"
                    value={cppStandard}
                    onChange={(e) => onChangeCppStandard(e.target.value as CppStandard)}
                    className="min-h-[36px] rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-mono text-[16px] text-[var(--text-primary)]"
                  >
                    {CPP_STANDARDS.map((std) => (
                      <option key={std.id} value={std.id}>
                        {std.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {activeLanguage === 'pseudocode' && (
                <div className="flex min-h-[44px] items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3">
                  <span className="text-xs font-medium text-[var(--text-primary)]">Dialect</span>
                  <select
                    aria-label="Mobile Pseudocode Dialect"
                    value={pseudocodeDialect}
                    onChange={(e) =>
                      onChangePseudocodeDialect(e.target.value as PseudocodeDialectId)
                    }
                    className="min-h-[36px] max-w-[190px] rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[16px] text-[var(--text-primary)]"
                  >
                    {PSEUDOCODE_DIALECTS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {langDef.supportsDebug && (
                <button
                  type="button"
                  aria-disabled={stepUnavailableVisual || undefined}
                  title={stepButtonTitle}
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onStepDebug();
                  }}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded px-3 text-left text-xs font-medium hover:bg-[var(--bg-hover)] ${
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
                    />
                    <span className="truncate">Step Debug &amp; Memory</span>
                  </span>
                  {stepUnavailableVisual && (
                    <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                      {stepDebugAvailability.state === 'missing_gdb'
                        ? 'No GDB'
                        : stepDebugAvailability.state === 'missing_compiler'
                          ? 'No GCC'
                          : 'Offline'}
                    </span>
                  )}
                </button>
              )}

              {showBuildModeToggle && (activeLanguage === 'cpp' || activeLanguage === 'c') && (
                <div className="flex min-h-[44px] items-center justify-between rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3">
                  <span className="text-xs font-medium text-[var(--text-primary)]">Build Scope</span>
                  <div className="flex gap-1">
                    {(['single', 'multi'] as BuildMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onChangeBuildMode(mode)}
                        className={`min-h-[44px] rounded px-3 text-xs font-medium capitalize ${
                          buildMode === mode
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setMobileSheetOpen(false);
                  onClickProblems();
                }}
                className="flex min-h-[44px] w-full items-center justify-between rounded px-3 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <span className="flex items-center gap-2.5">
                  <AlertCircle className="h-4 w-4 text-[var(--text-secondary)]" />
                  <span>Problems &amp; Diagnostics</span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                  {errorCount}E · {warningCount}W · {foreignCount}F
                </span>
              </button>

              {onOpenImport && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onOpenImport();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded px-3 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <ScanLine className="h-4 w-4 text-[var(--accent)]" />
                  <span>Import File / Drive / Screenshot</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMobileSheetOpen(false);
                  onOpenExport();
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded px-3 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Download className="h-4 w-4 text-[var(--text-secondary)]" />
                <span>Export (PDF / Word .docx / ZIP)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onToggleTheme();
                }}
                className="flex min-h-[44px] w-full items-center justify-between rounded px-3 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <span className="flex items-center gap-2.5">
                  {theme === 'dark' ? (
                    <Sun className="h-4 w-4 text-[var(--text-secondary)]" />
                  ) : (
                    <Moon className="h-4 w-4 text-[var(--text-secondary)]" />
                  )}
                  <span>Color Theme</span>
                </span>
                <span className="text-[11px] capitalize text-[var(--text-secondary)]">{theme}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileSheetOpen(false);
                  onOpenCommandPalette();
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded px-3 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Command className="h-4 w-4 text-[var(--text-secondary)]" />
                <span>Command Palette</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileSheetOpen(false);
                  onOpenSettings();
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded px-3 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Settings className="h-4 w-4 text-[var(--text-secondary)]" />
                <span>Workbench Settings &amp; Vault</span>
              </button>

              {authUser && onSignOut && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileSheetOpen(false);
                    onSignOut();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded border-t border-[var(--border-subtle)] px-3 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <LogOut className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                    <span className="truncate">Sign Out</span>
                  </span>
                  <span className="max-w-[140px] truncate font-mono text-[10px] text-[var(--text-muted)]">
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
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded border-t border-[var(--border-subtle)] px-3 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <LogIn className="h-4 w-4 text-[var(--accent)]" />
                  <span>Sign In</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
