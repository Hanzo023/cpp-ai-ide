import React, { useState, useEffect } from 'react';
import { Command } from 'cmdk';
import {
  Search,
  Code2,
  Play,
  Sparkles,
  FolderTree,
  Bot,
  Sun,
  Moon,
  Volume2,
  VolumeX,
  Share2,
  Download,
  Trash2,
  FilePlus,
  FolderOpen,
  Cpu,
  Layers,
  Check,
  Zap,
} from 'lucide-react';
import { SupportedLanguageId, PseudocodeDialectId } from '../../types';
import {
  getBubbleSoundEnabled,
  setBubbleSoundEnabled,
} from '../navbar/LiquidNavbar';
import { toast } from 'sonner';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  activeLanguage: SupportedLanguageId;
  onSelectLanguage: (lang: SupportedLanguageId) => void;
  activeDialect: PseudocodeDialectId;
  onSelectDialect: (dialect: PseudocodeDialectId) => void;
  autoOutput: boolean;
  onToggleAutoOutput: () => void;
  onRun: () => void;
  onStepDebug: () => void;
  engine: 'introspective' | 'native';
  onToggleEngine: (eng: 'introspective' | 'native') => void;
  showFileExplorer: boolean;
  onToggleFileExplorer: () => void;
  showAgentPanel: boolean;
  onToggleAgentPanel: () => void;
  zenMode: boolean;
  onToggleZenMode: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onNewFile: () => void;
  onClearWorkspace?: () => void;
  onOpenFiles: () => void;
  onOpenFolder: () => void;
  onShare: () => void;
  onShareCodeContext?: () => void;
  onExport: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  activeLanguage,
  onSelectLanguage,
  activeDialect,
  onSelectDialect,
  autoOutput,
  onToggleAutoOutput,
  onRun,
  onStepDebug,
  engine,
  onToggleEngine,
  showFileExplorer,
  onToggleFileExplorer,
  showAgentPanel,
  onToggleAgentPanel,
  zenMode,
  onToggleZenMode,
  theme,
  onToggleTheme,
  onNewFile,
  onClearWorkspace,
  onOpenFiles,
  onOpenFolder,
  onShare,
  onShareCodeContext,
  onExport,
}) => {
  const [soundEnabled, setSoundState] = useState<boolean>(getBubbleSoundEnabled);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const handleSfxChange = (e: any) => {
      setSoundState(Boolean(e.detail));
    };
    window.addEventListener('cpp_ide_bubble_sfx_changed', handleSfxChange);
    return () => window.removeEventListener('cpp_ide_bubble_sfx_changed', handleSfxChange);
  }, []);

  // Global Ctrl+K / Ctrl+Shift+P key handler is in App.tsx or this effect
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (isOpen) onClose();
      }
      if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-ide-border bg-ide-surface/98 shadow-2xl backdrop-blur-2xl specular-rim animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Raycast specular top sheen */}
        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent pointer-events-none" />

        <Command
          value={search}
          onValueChange={setSearch}
          className="w-full flex flex-col"
          loop
        >
          {/* Header & Search Bar */}
          <div className="flex items-center gap-2.5 px-4 py-3 border-b border-ide-border">
            <Search size={15} className="text-ide-muted shrink-0" />
            <Command.Input
              autoFocus
              placeholder="Type a command or search actions..."
              className="flex-1 bg-transparent text-[13px] text-ide-text placeholder-ide-muted outline-none border-none font-medium"
            />
            <span className="kbd-badge">ESC</span>
          </div>

          {/* Scrollable Command List */}
          <Command.List className="max-h-[380px] overflow-y-auto p-1.5 space-y-1 custom-scrollbar">
            <Command.Empty className="py-8 text-center text-xs text-ide-muted">
              No matching commands found.
            </Command.Empty>

            {/* Execution Group */}
            <Command.Group
              heading="Execution & Compilers"
              className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-ide-muted"
            >
              <Command.Item
                onSelect={() => {
                  onRun();
                  onClose();
                  toast.success('Compiling and executing workspace...');
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Play size={14} className="text-cyan-400" />
                  <span>Run Program</span>
                </div>
                <span className="kbd-badge">Ctrl+↵</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  onStepDebug();
                  onClose();
                  toast.info('Step-by-step visualizer activated');
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Sparkles size={14} className="text-purple-400" />
                  <span>Visualize: Step-by-Step Execution</span>
                </div>
                <span className="kbd-badge">Ctrl+Shift+D</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  const nextEng = engine === 'introspective' ? 'native' : 'introspective';
                  onToggleEngine(nextEng);
                  onClose();
                  toast.info(`Compiler Engine switched to ${nextEng === 'native' ? 'GCC / Clang Native' : 'Introspective VM'}`);
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Cpu size={14} className="text-emerald-400" />
                  <span>Toggle Engine: {engine === 'introspective' ? 'Introspective VM ➔ Native GCC' : 'Native GCC ➔ Introspective VM'}</span>
                </div>
                <span className="kbd-badge">{engine === 'introspective' ? 'VM' : 'g++'}</span>
              </Command.Item>
            </Command.Group>

            {/* Languages Group */}
            <Command.Group
              heading="Switch Active Language"
              className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-ide-muted"
            >
              {[
                { id: 'cpp', name: 'C++ (C++20 / Introspective VM)', color: 'text-cyan-400' },
                { id: 'pseudocode', name: 'Pseudocode (Omni-Dialect)', color: 'text-amber-400' },
                { id: 'python', name: 'Python 3', color: 'text-blue-400' },
                { id: 'c', name: 'C (C17 Standard)', color: 'text-indigo-400' },
                { id: 'typescript', name: 'TypeScript', color: 'text-sky-400' },
                { id: 'javascript', name: 'JavaScript (Node.js)', color: 'text-yellow-400' },
                { id: 'rust', name: 'Rust', color: 'text-orange-400' },
                { id: 'java', name: 'Java (OpenJDK 21)', color: 'text-red-400' },
              ].map((lang) => (
                <Command.Item
                  key={lang.id}
                  onSelect={() => {
                    onSelectLanguage(lang.id as SupportedLanguageId);
                    onClose();
                    toast.success(`Switched language to ${lang.name}`);
                  }}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <Code2 size={14} className={lang.color} />
                    <span>{lang.name}</span>
                  </div>
                  {activeLanguage === lang.id && (
                    <span className="flex items-center gap-1 text-[11px] text-cyan-400">
                      <Check size={13} /> Active
                    </span>
                  )}
                </Command.Item>
              ))}
            </Command.Group>

            {/* Pseudocode Dialects */}
            {activeLanguage === 'pseudocode' && (
              <Command.Group
                heading="Pseudocode Dialect"
                className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-ide-muted"
              >
                {[
                  { id: 'universal', name: 'Universal Omni-Dialect (All Keywords)' },
                  { id: 'cambridge', name: 'Cambridge / IGCSE (CAPITAL keywords)' },
                  { id: 'ib', name: 'IB Computer Science (Standard)' },
                  { id: 'francais', name: 'Français (LIRE, AFFICHER, FIN)' },
                ].map((d) => (
                  <Command.Item
                    key={d.id}
                    onSelect={() => {
                      onSelectDialect(d.id as PseudocodeDialectId);
                      onClose();
                      toast.info(`Dialect set to ${d.name}`);
                    }}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
                  >
                    <div className="flex items-center gap-2.5">
                      <Zap size={13} className="text-amber-400" />
                      <span>{d.name}</span>
                    </div>
                    {activeDialect === d.id && <Check size={13} className="text-amber-400" />}
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {/* File & Workspace Group */}
            <Command.Group
              heading="Workspace & Files"
              className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-ide-muted"
            >
              <Command.Item
                onSelect={() => {
                  onNewFile();
                  onClose();
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <FilePlus size={14} className="text-ide-muted" />
                  <span>New File</span>
                </div>
                <span className="kbd-badge">Ctrl+N</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  onOpenFiles();
                  onClose();
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <FolderOpen size={14} className="text-ide-muted" />
                  <span>Open Local File(s)</span>
                </div>
                <span className="kbd-badge">Ctrl+O</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  onOpenFolder();
                  onClose();
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <FolderTree size={14} className="text-ide-muted" />
                  <span>Open Local Workspace Folder</span>
                </div>
                <span className="kbd-badge">Ctrl+Shift+O</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  onExport();
                  onClose();
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Download size={14} className="text-ide-muted" />
                  <span>Download Active File</span>
                </div>
                <span className="kbd-badge">Ctrl+S</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  onShare();
                  onClose();
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Share2 size={14} className="text-ide-muted" />
                  <span>Share Workspace URL</span>
                </div>
              </Command.Item>

              {onShareCodeContext && (
                <Command.Item
                  onSelect={() => {
                    onShareCodeContext();
                    onClose();
                  }}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <Code2 size={14} className="text-cyan-400" />
                    <span>Share Code Context with AI (Direct JSON)</span>
                  </div>
                </Command.Item>
              )}

              {onClearWorkspace && (
                <Command.Item
                  onSelect={() => {
                    onClearWorkspace();
                    onClose();
                    toast.info('Workspace reset to clean slate');
                  }}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-red-400 hover:bg-red-500/10 aria-selected:bg-red-500/10 transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <Trash2 size={14} />
                    <span>Reset Workspace to Clean Slate</span>
                  </div>
                </Command.Item>
              )}
            </Command.Group>

            {/* UI Libraries & Component Tools (21st.dev / Aceternity / shadcn) */}
            <Command.Group
              heading="UI Component Registries (21st.dev / Aceternity / shadcn)"
              className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-ide-muted"
            >
              <Command.Item
                onSelect={() => {
                  window.open('https://21st.dev', '_blank');
                  onClose();
                  toast.info('Opening 21st.dev component marketplace...');
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Sparkles size={14} className="text-cyan-400" />
                  <span>21st.dev / 21dev: Browse Magic UI &amp; Tailwind Components</span>
                </div>
                <span className="kbd-badge">21 dev</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  window.open('https://ui.aceternity.com', '_blank');
                  onClose();
                  toast.info('Opening Aceternity UI component library...');
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Layers size={14} className="text-purple-400" />
                  <span>Aceternity UI: Modern Animated Primitives</span>
                </div>
                <span className="kbd-badge">aceternity</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  window.open('https://ui.shadcn.com', '_blank');
                  onClose();
                  toast.info('Opening shadcn/ui documentation...');
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Code2 size={14} className="text-emerald-400" />
                  <span>shadcn/ui: Accessible Component Registry</span>
                </div>
                <span className="kbd-badge">shadcn</span>
              </Command.Item>
            </Command.Group>

            {/* View & Panels Group */}
            <Command.Group
              heading="View & Panels"
              className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-ide-muted"
            >
              <Command.Item
                onSelect={() => {
                  onToggleFileExplorer();
                  onClose();
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <FolderTree size={14} className="text-ide-muted" />
                  <span>{showFileExplorer ? 'Hide File Explorer Sidebar' : 'Show File Explorer Sidebar'}</span>
                </div>
                <span className="kbd-badge">Ctrl+B</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  onToggleAgentPanel();
                  onClose();
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Bot size={14} className="text-ide-muted" />
                  <span>{showAgentPanel ? 'Hide AI Agent Panel' : 'Show AI Agent Panel'}</span>
                </div>
                <span className="kbd-badge">Ctrl+Shift+A</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  onToggleZenMode();
                  onClose();
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Layers size={14} className="text-ide-muted" />
                  <span>{zenMode ? 'Exit Zen Mode' : 'Enter Zen Mode (Maximized Editor)'}</span>
                </div>
                <span className="kbd-badge">Ctrl+\</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  onToggleTheme();
                  onClose();
                  toast.info(`Switched to ${theme === 'dark' ? 'Light' : 'Dark'} mode`);
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  {theme === 'dark' ? <Sun size={14} className="text-amber-400" /> : <Moon size={14} className="text-indigo-400" />}
                  <span>Toggle Theme: {theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
                </div>
                <span className="kbd-badge">{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </Command.Item>

              <Command.Item
                onSelect={() => {
                  const next = !soundEnabled;
                  setSoundState(next);
                  setBubbleSoundEnabled(next);
                  onClose();
                  toast.info(next ? 'Bubble audio effects enabled' : 'Bubble audio effects muted');
                }}
                className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer text-ide-text hover:bg-ide-hover aria-selected:bg-ide-hover transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  {soundEnabled ? <VolumeX size={14} className="text-ide-muted" /> : <Volume2 size={14} className="text-cyan-400" />}
                  <span>{soundEnabled ? 'Mute Bubble Sound Effects' : 'Enable Bubble Sound Effects'}</span>
                </div>
                <span className="kbd-badge">{soundEnabled ? 'Mute' : 'Enable'}</span>
              </Command.Item>
            </Command.Group>
          </Command.List>

          {/* Raycast Bottom Navigation Bar */}
          <div className="flex items-center justify-between px-3 py-2 border-t border-ide-border bg-ide-header/50 text-[11px] text-ide-muted font-medium select-none">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <span className="kbd-badge">↑↓</span> Navigate
              </span>
              <span className="flex items-center gap-1">
                <span className="kbd-badge">↵</span> Select
              </span>
              <span className="flex items-center gap-1">
                <span className="kbd-badge">ESC</span> Close
              </span>
            </div>
            <span className="text-[10px] tracking-wide text-ide-muted">Raycast Mode</span>
          </div>
        </Command>
      </div>
    </div>
  );
};
