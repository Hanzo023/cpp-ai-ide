import type React from 'react';
import { useEffect, useState } from 'react';
import { Command } from 'cmdk';
import {
  Cpu,
  Download,
  FileCode2,
  Maximize2,
  Moon,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Play,
  ScanLine,
  Search,
  Settings,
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

interface CommandPaletteProps {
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
  onOpenImport?: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
}

const renderShortcut = (keys: string[]) => (
  <span className="hidden shrink-0 items-center gap-0.5 sm:inline-flex">
    {keys.map((key) => (
      <kbd key={key} className="vesper-kbd text-[10px]">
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
  onOpenImport,
  onOpenExport,
  onOpenSettings,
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
    'flex min-h-[44px] md:min-h-[34px] cursor-pointer items-center justify-between gap-2 rounded-lg border border-transparent px-2.5 py-1.5 text-xs text-[var(--text-primary)] transition-all hover:bg-[var(--glass-hover-bg)] aria-selected:border-[var(--glass-pill-border)] aria-selected:bg-[var(--glass-pill-bg)] aria-selected:shadow-[var(--glass-pill-glow)]';

  const groupHeadingClass =
    '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-[var(--text-muted)]';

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
        className="absolute inset-0 cursor-default border-0 bg-[rgba(15,23,42,0.25)] p-0 backdrop-blur-[4px] dark:bg-[rgba(4,8,16,0.58)] [html.solid-mode_&]:bg-[rgba(15,23,42,0.45)] [html.solid-mode_&]:backdrop-blur-none dark:[html.solid-mode_&]:bg-[rgba(4,8,16,0.75)]"
        onClick={onClose}
      />

      <Command
        label="Workbench Command Palette"
        className="v3-glass-chrome v3-panel-enter relative z-10 flex w-full max-w-[min(580px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-[var(--glass-border)] text-[var(--text-primary)] shadow-overlay"
      >
        {/* Midnight-tinted Translucent Search Input Strip */}
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] bg-[rgba(244,248,252,0.72)] px-3.5 py-2.5 dark:bg-[rgba(9,16,28,0.55)]">
          <Search className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
          <Command.Input
            autoFocus
            value={query}
            onValueChange={setQuery}
            data-testid="command-palette-input"
            placeholder={`Search files, ${SUPPORTED_LANGUAGES.length} languages, standards, panels, or actions...`}
            className="w-full bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:text-[13px]"
          />
          <kbd className="vesper-kbd hidden shrink-0 sm:inline-flex">ESC</kbd>
        </div>

        <Command.List className="max-h-[400px] overflow-y-auto p-1.5">
          <Command.Empty className="px-3 py-8 text-center text-xs text-[var(--text-muted)]">
            No matching commands or files.
          </Command.Empty>

          <Command.Group heading="Workbench Actions" className={groupHeadingClass}>
            <Command.Item value="Compile and Run" onSelect={() => runAction(onRun)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                <Play className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <span>Compile &amp; Run Active File</span>
              </span>
              {renderShortcut(['Ctrl', 'Enter'])}
            </Command.Item>
            <Command.Item value="Step Debug and Memory" onSelect={() => runAction(onStepDebug)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                <StepForward className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <span>Start Step Debugger &amp; Memory View</span>
              </span>
              {renderShortcut(['Ctrl', 'Shift', 'D'])}
            </Command.Item>
            <Command.Item value="Inspect Intel Assembly" onSelect={() => runAction(onFetchAssembly)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Compile &amp; View Intel x86-64 Assembly</span>
              </span>
            </Command.Item>
            <Command.Item value="Toggle Left File Rail" onSelect={() => runAction(onToggleLeftRail)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                <PanelLeft className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Toggle File Rail</span>
              </span>
              {renderShortcut(['Ctrl', 'B'])}
            </Command.Item>
            <Command.Item value="Toggle Bottom Inspection Dock" onSelect={() => runAction(onToggleBottomDock)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                <PanelBottom className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Toggle Bottom Dock</span>
              </span>
              {renderShortcut(['Ctrl', 'J'])}
            </Command.Item>
            <Command.Item value="Toggle Right AI Rail Assistant" onSelect={() => runAction(onToggleRightRail)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                <PanelRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Toggle AI Assistant</span>
              </span>
              {renderShortcut(['Ctrl', 'Shift', 'A'])}
            </Command.Item>
            <Command.Item value="Focus Zen Mode" onSelect={() => runAction(onToggleFocusMode)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                <Maximize2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Toggle Focus / Zen Mode</span>
              </span>
              {renderShortcut(['Ctrl', '\\'])}
            </Command.Item>
            <Command.Item value="Toggle Theme Dark Light" onSelect={() => runAction(onToggleTheme)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                {theme === 'dark' ? (
                  <Sun className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                ) : (
                  <Moon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                )}
                <span>Switch to {theme === 'dark' ? 'Daylight Light' : 'Obsidian Dark'} Theme</span>
              </span>
            </Command.Item>
            {onOpenImport && (
              <Command.Item value="Import File Google Drive Screenshot OCR Scan" onSelect={() => runAction(onOpenImport)} className={itemClass}>
                <span className="flex items-center gap-2.5">
                  <ScanLine className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Import File / Drive / Screenshot</span>
                </span>
              </Command.Item>
            )}
            <Command.Item value="Export PDF DOCX ZIP" onSelect={() => runAction(onOpenExport)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                <Download className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Export File / Workspace (PDF, Word .docx, ZIP)</span>
              </span>
            </Command.Item>
            <Command.Item value="Open Settings Vault" onSelect={() => runAction(onOpenSettings)} className={itemClass}>
              <span className="flex items-center gap-2.5">
                <Settings className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
                <span>Open Settings &amp; API Key Vault</span>
              </span>
              {renderShortcut(['Ctrl', ','])}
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
                <span className="flex items-center gap-2.5">
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span className="font-mono">{f.name}</span>
                </span>
                <span className="rounded border border-[var(--border-subtle)] bg-[rgba(236,242,250,0.6)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--text-muted)] dark:bg-[rgba(9,16,28,0.5)]">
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
                <span className="rounded border border-[var(--border-subtle)] bg-[rgba(236,242,250,0.6)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--text-muted)] dark:bg-[rgba(9,16,28,0.5)]">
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
                <span className="rounded border border-[var(--border-subtle)] bg-[rgba(236,242,250,0.6)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--text-muted)] dark:bg-[rgba(9,16,28,0.5)]">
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
                <span className="rounded border border-[var(--border-subtle)] bg-[rgba(236,242,250,0.6)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--text-muted)] dark:bg-[rgba(9,16,28,0.5)]">
                  {d.badge}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
};
