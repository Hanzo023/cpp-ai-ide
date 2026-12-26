import React, { useEffect } from 'react';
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
  const [query, setQuery] = React.useState(initialQuery);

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
    'flex cursor-pointer items-center justify-between gap-2 rounded px-2.5 py-2 text-xs text-[var(--text-primary)] aria-selected:bg-[var(--bg-active-row)] aria-selected:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      data-testid="command-palette"
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] p-2 sm:p-4"
    >
      <div
        className="absolute inset-0"
        style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 65%, transparent)' }}
        onClick={onClose}
      />

      <Command
        label="Workbench Command Palette"
        className="relative z-10 flex w-full max-w-[min(560px,calc(100vw-16px))] flex-col overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-overlay"
      >
        <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <Command.Input
            autoFocus
            value={query}
            onValueChange={setQuery}
            data-testid="command-palette-input"
            placeholder={`Search files, ${SUPPORTED_LANGUAGES.length} languages, standards, panels, or actions...`}
            className="w-full bg-transparent text-[16px] md:text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="hidden sm:inline-block rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <Command.List className="max-h-[380px] overflow-y-auto p-1.5">
          <Command.Empty className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
            No matching commands or files.
          </Command.Empty>

          <Command.Group
            heading="Workbench Actions"
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-[var(--text-muted)]"
          >
            <Command.Item value="Compile and Run" onSelect={() => runAction(onRun)} className={itemClass}>
              <span className="flex items-center gap-2">
                <Play className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Compile &amp; Run Active File</span>
              </span>
              <kbd className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+Enter</kbd>
            </Command.Item>
            <Command.Item value="Step Debug and Memory" onSelect={() => runAction(onStepDebug)} className={itemClass}>
              <span className="flex items-center gap-2">
                <StepForward className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Start Step Debugger &amp; Memory View</span>
              </span>
              <kbd className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+Shift+D</kbd>
            </Command.Item>
            <Command.Item value="Inspect Intel Assembly" onSelect={() => runAction(onFetchAssembly)} className={itemClass}>
              <span className="flex items-center gap-2">
                <Cpu className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Compile &amp; View Intel x86-64 Assembly</span>
              </span>
            </Command.Item>
            <Command.Item value="Toggle Left File Rail" onSelect={() => runAction(onToggleLeftRail)} className={itemClass}>
              <span className="flex items-center gap-2">
                <PanelLeft className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Toggle File Rail</span>
              </span>
              <kbd className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+B</kbd>
            </Command.Item>
            <Command.Item value="Toggle Bottom Inspection Dock" onSelect={() => runAction(onToggleBottomDock)} className={itemClass}>
              <span className="flex items-center gap-2">
                <PanelBottom className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Toggle Bottom Dock</span>
              </span>
              <kbd className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+J</kbd>
            </Command.Item>
            <Command.Item value="Toggle Right AI Rail Assistant" onSelect={() => runAction(onToggleRightRail)} className={itemClass}>
              <span className="flex items-center gap-2">
                <PanelRight className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Toggle AI Assistant</span>
              </span>
              <kbd className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+Shift+A</kbd>
            </Command.Item>
            <Command.Item value="Focus Zen Mode" onSelect={() => runAction(onToggleFocusMode)} className={itemClass}>
              <span className="flex items-center gap-2">
                <Maximize2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Toggle Focus / Zen Mode</span>
              </span>
              <kbd className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+\</kbd>
            </Command.Item>
            <Command.Item value="Toggle Theme Dark Light" onSelect={() => runAction(onToggleTheme)} className={itemClass}>
              <span className="flex items-center gap-2">
                {theme === 'dark' ? (
                  <Sun className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                ) : (
                  <Moon className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                )}
                <span>Switch to {theme === 'dark' ? 'Daylight Light' : 'Obsidian Dark'} Theme</span>
              </span>
            </Command.Item>
            {onOpenImport && (
              <Command.Item value="Import File Google Drive Screenshot OCR Scan" onSelect={() => runAction(onOpenImport)} className={itemClass}>
                <span className="flex items-center gap-2">
                  <ScanLine className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span>Import File / Drive / Screenshot</span>
                </span>
              </Command.Item>
            )}
            <Command.Item value="Export PDF DOCX ZIP" onSelect={() => runAction(onOpenExport)} className={itemClass}>
              <span className="flex items-center gap-2">
                <Download className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Export File / Workspace (PDF, Word .docx, ZIP)</span>
              </span>
            </Command.Item>
            <Command.Item value="Open Settings Vault" onSelect={() => runAction(onOpenSettings)} className={itemClass}>
              <span className="flex items-center gap-2">
                <Settings className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                <span>Open Settings &amp; API Key Vault</span>
              </span>
              <kbd className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+,</kbd>
            </Command.Item>
          </Command.Group>

          <Command.Group
            heading="Workspace Files"
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-[var(--text-muted)]"
          >
            {files.map((f) => (
              <Command.Item
                key={f.id}
                value={`file ${f.name} ${f.path}`}
                onSelect={() => runAction(() => onSelectFile(f.id))}
                className={itemClass}
              >
                <span className="flex items-center gap-2">
                  <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span className="font-mono">{f.name}</span>
                </span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">{f.language}</span>
              </Command.Item>
            ))}
          </Command.Group>

          <Command.Group
            heading={`Languages (${SUPPORTED_LANGUAGES.length})`}
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-[var(--text-muted)]"
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <Command.Item
                key={lang.id}
                value={`language ${lang.name} ${lang.id} ${lang.extensions.join(' ')}`}
                onSelect={() => runAction(() => onSelectLanguage(lang.id))}
                className={itemClass}
              >
                <span>Language: {lang.name}</span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {lang.executable ? lang.runtime : 'Highlight-Only'}
                </span>
              </Command.Item>
            ))}
          </Command.Group>

          <Command.Group
            heading="Standards & Pseudocode Dialects"
            className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-[var(--text-muted)]"
          >
            {CPP_STANDARDS.map((std) => (
              <Command.Item
                key={std.id}
                value={`standard ${std.label} ${std.flag}`}
                onSelect={() => runAction(() => onSelectCppStandard(std.id))}
                className={itemClass}
              >
                <span>C++ Standard: {std.label}</span>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">{std.flag}</span>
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
                <span className="font-mono text-[10px] text-[var(--text-muted)]">{d.badge}</span>
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
};
