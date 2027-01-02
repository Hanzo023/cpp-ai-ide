import type React from 'react';
import { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import {
  BookOpen,
  Cloud,
  Code2,
  Cpu,
  Download,
  FileCode2,
  FlaskConical,
  FolderInput,
  HardDrive,
  Link2,
  Maximize2,
  MessagesSquare,
  Moon,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Play,
  ScanLine,
  Search,
  Settings,
  Sparkles,
  StepForward,
  Sun,
} from 'lucide-react';
import { CPP_STANDARDS, PSEUDOCODE_DIALECTS, SUPPORTED_LANGUAGES } from '@shared/languages';
import type {
  CppStandard,
  PseudocodeDialectId,
  SupportedLanguageId,
  WorkspaceFile,
} from '@shared/types';
import type { ThemeMode } from '@/types/workbench';

export interface CommandPaletteProps {
  open: boolean;
  initialQuery?: string;
  onClose: () => void;
  files: WorkspaceFile[];
  onSelectFile: (id: string) => void;
  onSelectLanguage: (lang: SupportedLanguageId) => void;
  onSelectCppStandard: (std: CppStandard) => void;
  onSelectDialect: (dialect: PseudocodeDialectId) => void;
  onRun: () => void;
  onStepDebug: () => void;
  onFetchAssembly: () => void;
  onToggleLeftRail: () => void;
  onToggleBottomDock: () => void;
  onToggleRightRail: () => void;
  onToggleFocusMode: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onCopyShareLink?: () => void;
  onOpenTemplates?: () => void;
  onOpenImport?: () => void;
  onOpenExport: () => void;
  onOpenForum?: () => void;
  onOpenWhatsNew?: () => void;
  onOpenStorage?: () => void;
  onToggleSyncPanel?: () => void;
  onOpenExportToLab?: () => void;
  onOpenSettings: () => void;
  appMode?: 'lab' | 'code';
  onChangeAppMode?: (mode: 'lab' | 'code') => void;
}

const renderShortcut = (keys: string[]) => (
  <span className="hidden shrink-0 items-center gap-0.5 sm:inline-flex">
    {keys.map((key) => (
      <kbd key={key} className="vesper-kbd font-mono text-[11px] tabular-nums">
        {key}
      </kbd>
    ))}
  </span>
);

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  initialQuery = '',
  onClose,
  files,
  onSelectFile,
  onSelectLanguage,
  onSelectCppStandard,
  onSelectDialect,
  onRun,
  onStepDebug,
  onFetchAssembly,
  onToggleLeftRail,
  onToggleBottomDock,
  onToggleRightRail,
  onToggleFocusMode,
  theme,
  onToggleTheme,
  onCopyShareLink,
  onOpenTemplates,
  onOpenImport,
  onOpenExport,
  onOpenForum,
  onOpenWhatsNew,
  onOpenStorage,
  onToggleSyncPanel,
  onOpenExportToLab,
  onOpenSettings,
  appMode,
  onChangeAppMode,
}) => {
  const [query, setQuery] = useState(initialQuery);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
    }
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const runAction = (fn: () => void) => {
    onClose();
    fn();
  };

  const itemClass =
    'flex min-h-[44px] md:min-h-[36px] cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2.5 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] aria-selected:bg-[var(--bg-active-row)] aria-selected:shadow-[inset_2px_0_0_var(--accent)]';

  const groupHeadingClass =
    '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-[var(--text-muted)]';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      data-testid="command-palette"
      className="fixed inset-0 z-50 flex items-start justify-center p-2 pt-[10vh] sm:p-4 sm:pt-[10vh]"
    >
      <button
        type="button"
        aria-label="Close command palette"
        tabIndex={-1}
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
        onClick={onClose}
      />

      <Command
        label="Workbench Command Palette"
        className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[88dvh] w-full max-w-[min(580px,calc(100vw-16px))] flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)] text-[var(--text-primary)] shadow-overlay"
      >
        {/* Search Input Header */}
        <div className="flex shrink-0 items-center gap-2.5 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
          <Command.Input
            autoFocus
            value={query}
            onValueChange={setQuery}
            data-testid="command-palette-input"
            placeholder={`Search files, ${SUPPORTED_LANGUAGES.length} languages, forum, storage, or commands...`}
            className="w-full bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:text-[13px]"
          />
          <kbd className="vesper-kbd hidden shrink-0 font-mono text-[11px] sm:inline-flex">Esc</kbd>
        </div>

        <Command.List className="min-h-0 max-h-[min(420px,calc(88dvh-104px))] flex-1 overflow-y-auto p-1.5">
          <Command.Empty className="px-3 py-6 text-center text-[12px] text-[var(--text-muted)]">
            No matching commands or files.
          </Command.Empty>

          {/* Navigation & Workspace Modes */}
          <Command.Group heading="Navigation & Mode" className={groupHeadingClass}>
            {onChangeAppMode && (
              <>
                <Command.Item
                  value="Switch Mode Research Lab PDF Notes Study"
                  onSelect={() => runAction(() => onChangeAppMode('lab'))}
                  className={itemClass}
                >
                  <span className="flex items-center gap-2.5">
                    <FlaskConical
                      className={`h-3.5 w-3.5 shrink-0 ${
                        appMode === 'lab' ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                      }`}
                      strokeWidth={1.75}
                    />
                    <span>Switch to Research Lab</span>
                  </span>
                  {renderShortcut(['Alt', '1'])}
                </Command.Item>
                <Command.Item
                  value="Switch Mode Code Studio Editor Compiler IDE"
                  onSelect={() => runAction(() => onChangeAppMode('code'))}
                  className={itemClass}
                >
                  <span className="flex items-center gap-2.5">
                    <Code2
                      className={`h-3.5 w-3.5 shrink-0 ${
                        appMode === 'code' ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                      }`}
                      strokeWidth={1.75}
                    />
                    <span>Switch to Code Studio</span>
                  </span>
                  {renderShortcut(['Alt', '2'])}
                </Command.Item>
              </>
            )}
            {onOpenForum && (
              <Command.Item
                value="Open Community Forum Discussions Snippets"
                onSelect={() => runAction(onOpenForum)}
                className={itemClass}
              >
                <span className="flex items-center gap-2.5">
                  <MessagesSquare className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  <span>Open Forum</span>
                </span>
              </Command.Item>
            )}
            {onOpenWhatsNew && (
              <Command.Item
                value="Open Updates Changelog Release Notes Whats New"
                onSelect={() => runAction(onOpenWhatsNew)}
                className={itemClass}
              >
                <span className="flex items-center gap-2.5">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  <span>Open Updates &amp; Changelog</span>
                </span>
              </Command.Item>
            )}
            {onOpenStorage && (
              <Command.Item
                value="Open Storage Quota Backups Vault Disk IndexedDB"
                onSelect={() => runAction(onOpenStorage)}
                className={itemClass}
              >
                <span className="flex items-center gap-2.5">
                  <HardDrive className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  <span>Open Storage</span>
                </span>
              </Command.Item>
            )}
            {onToggleSyncPanel && (
              <Command.Item
                value="Open Cloud Sync Panel Devices Push Pull"
                onSelect={() => runAction(onToggleSyncPanel)}
                className={itemClass}
              >
                <span className="flex items-center gap-2.5">
                  <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  <span>Open Cloud Sync</span>
                </span>
              </Command.Item>
            )}
            <Command.Item
              value="Open Settings Preferences API Key Vault"
              onSelect={() => runAction(onOpenSettings)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                <Settings className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Open Settings</span>
              </span>
              {renderShortcut(['Ctrl', ','])}
            </Command.Item>
          </Command.Group>

          {/* Workbench Actions */}
          <Command.Group heading="Workbench Actions" className={groupHeadingClass}>
            <Command.Item
              value="Compile and Run Active File"
              onSelect={() => runAction(onRun)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                <Play className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <span>Compile &amp; Run Active File</span>
              </span>
              {renderShortcut(['Ctrl', 'Enter'])}
            </Command.Item>
            <Command.Item
              value="Step Debug and Memory"
              onSelect={() => runAction(onStepDebug)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                <StepForward className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <span>Start Step Debugger &amp; Memory View</span>
              </span>
              {renderShortcut(['Ctrl', 'Shift', 'D'])}
            </Command.Item>
            <Command.Item
              value="Inspect Intel Assembly"
              onSelect={() => runAction(onFetchAssembly)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Compile &amp; View Intel x86-64 Assembly</span>
              </span>
            </Command.Item>
            {onOpenExportToLab && (
              <Command.Item
                value="Save Current Code to Research Lab Folder"
                onSelect={() => runAction(onOpenExportToLab)}
                className={itemClass}
              >
                <span className="flex items-center gap-2.5">
                  <FolderInput className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  <span>Save Active File to Research Lab</span>
                </span>
              </Command.Item>
            )}
            <Command.Item
              value="Toggle Left File Rail"
              onSelect={() => runAction(onToggleLeftRail)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                <PanelLeft className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Toggle File Rail</span>
              </span>
              {renderShortcut(['Ctrl', 'B'])}
            </Command.Item>
            <Command.Item
              value="Toggle Bottom Inspection Dock"
              onSelect={() => runAction(onToggleBottomDock)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                <PanelBottom className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Toggle Bottom Dock</span>
              </span>
              {renderShortcut(['Ctrl', 'J'])}
            </Command.Item>
            <Command.Item
              value="Toggle Right AI Rail Assistant"
              onSelect={() => runAction(onToggleRightRail)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                <PanelRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Toggle AI Assistant</span>
              </span>
              {renderShortcut(['Ctrl', 'Shift', 'A'])}
            </Command.Item>
            <Command.Item
              value="Focus Zen Mode"
              onSelect={() => runAction(onToggleFocusMode)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                <Maximize2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Toggle Focus / Zen Mode</span>
              </span>
              {renderShortcut(['Ctrl', '\\'])}
            </Command.Item>
            <Command.Item
              value="Toggle Theme Dark Light"
              onSelect={() => runAction(onToggleTheme)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                {theme === 'dark' ? (
                  <Sun className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                ) : (
                  <Moon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                )}
                <span>Switch to {theme === 'dark' ? 'Light' : 'Dark'} Theme</span>
              </span>
            </Command.Item>
            {onCopyShareLink && (
              <Command.Item
                value="Copy Shareable Link Permalink URL"
                onSelect={() => runAction(onCopyShareLink)}
                className={itemClass}
              >
                <span className="flex items-center gap-2.5">
                  <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  <span>Copy Shareable Link</span>
                </span>
              </Command.Item>
            )}
            {onOpenTemplates && (
              <Command.Item
                value="Open Starter Templates Examples Presets"
                onSelect={() => runAction(onOpenTemplates)}
                className={itemClass}
              >
                <span className="flex items-center gap-2.5">
                  <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  <span>Open Starter Templates</span>
                </span>
              </Command.Item>
            )}
            {onOpenImport && (
              <Command.Item
                value="Import File Google Drive Screenshot OCR Scan"
                onSelect={() => runAction(onOpenImport)}
                className={itemClass}
              >
                <span className="flex items-center gap-2.5">
                  <ScanLine className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                  <span>Import File / Drive / Screenshot</span>
                </span>
              </Command.Item>
            )}
            <Command.Item
              value="Export PDF DOCX ZIP"
              onSelect={() => runAction(onOpenExport)}
              className={itemClass}
            >
              <span className="flex items-center gap-2.5">
                <Download className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Export File / Workspace (PDF, Word .docx, ZIP)</span>
              </span>
            </Command.Item>
          </Command.Group>

          <Command.Group heading="Workspace Files" className={groupHeadingClass}>
            {files.map((f) => (
              <Command.Item
                key={f.id}
                value={`file ${f.name} ${f.path}`}
                onSelect={() => runAction(() => onSelectFile(f.id))}
                className={itemClass}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span className="truncate font-mono text-[12.5px]">{f.name}</span>
                </span>
                <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-muted)]">
                  {f.language}
                </span>
              </Command.Item>
            ))}
          </Command.Group>

          <Command.Group
            heading={`Languages (${SUPPORTED_LANGUAGES.length})`}
            className={groupHeadingClass}
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <Command.Item
                key={lang.id}
                value={`language ${lang.name} ${lang.id} ${lang.extensions.join(' ')}`}
                onSelect={() => runAction(() => onSelectLanguage(lang.id))}
                className={itemClass}
              >
                <span>Language: {lang.name}</span>
                <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-muted)]">
                  {lang.executable ? lang.runtime : 'Highlight-Only'}
                </span>
              </Command.Item>
            ))}
          </Command.Group>

          <Command.Group heading="Standards & Pseudocode Dialects" className={groupHeadingClass}>
            {CPP_STANDARDS.map((std) => (
              <Command.Item
                key={std.id}
                value={`standard ${std.label} ${std.flag}`}
                onSelect={() => runAction(() => onSelectCppStandard(std.id))}
                className={itemClass}
              >
                <span>C++ Standard: {std.label}</span>
                <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-muted)]">
                  {std.flag}
                </span>
              </Command.Item>
            ))}
            {PSEUDOCODE_DIALECTS.map((d) => (
              <Command.Item
                key={d.id}
                value={`dialect ${d.name} ${d.badge}`}
                onSelect={() => runAction(() => onSelectDialect(d.id))}
                className={itemClass}
              >
                <span>Pseudocode Dialect: {d.name}</span>
                <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-muted)]">
                  {d.badge}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>

        {/* Footer Shortcut Legend */}
        <div className="hidden shrink-0 items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-3.5 py-2 text-[11.5px] text-[var(--text-muted)] sm:flex">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <kbd className="vesper-kbd font-mono text-[11px]">↑</kbd>
              <kbd className="vesper-kbd font-mono text-[11px]">↓</kbd>
              <span>Navigate</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="vesper-kbd font-mono text-[11px]">↵</kbd>
              <span>Select</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="vesper-kbd font-mono text-[11px]">Esc</kbd>
            <span>Close</span>
          </span>
        </div>
      </Command>
    </div>
  );
};
