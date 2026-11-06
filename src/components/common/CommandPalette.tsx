import React, { useState, useEffect, useRef } from 'react';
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
} from 'lucide-react';
import { SupportedLanguageId, PseudocodeDialectId } from '../../types';
import {
  getBubbleSoundEnabled,
  setBubbleSoundEnabled,
} from '../navbar/LiquidNavbar';

export interface CommandItem {
  id: string;
  label: string;
  category: 'Language' | 'Dialect' | 'Execution' | 'View' | 'Files' | 'Settings';
  shortcut?: string;
  icon: React.ReactNode;
  action: () => void;
  keywords?: string;
}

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
  onExport,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [soundEnabled, setSoundState] = useState<boolean>(getBubbleSoundEnabled);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Sync SFX state
  useEffect(() => {
    const handleSfxChange = (e: any) => {
      setSoundState(Boolean(e.detail));
    };
    window.addEventListener('cpp_ide_bubble_sfx_changed', handleSfxChange);
    return () => window.removeEventListener('cpp_ide_bubble_sfx_changed', handleSfxChange);
  }, []);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Build command items list
  const commands: CommandItem[] = [
    // Execution
    {
      id: 'exec-run',
      label: 'Run: Compile & Execute Program',
      category: 'Execution',
      shortcut: 'Ctrl+Enter',
      icon: <Play size={14} className="text-cyan-400" />,
      action: () => {
        onRun();
        onClose();
      },
      keywords: 'run execute compile start',
    },
    {
      id: 'exec-visualize',
      label: 'Visualize: Step-by-Step Time Travel Debugger',
      category: 'Execution',
      icon: <Sparkles size={14} className="text-purple-400" />,
      action: () => {
        onStepDebug();
        onClose();
      },
      keywords: 'step debug inspect memory trace',
    },
    {
      id: 'exec-engine-toggle',
      label: `Compiler Engine: Switch to ${engine === 'introspective' ? 'Native GCC' : 'Introspective VM'}`,
      category: 'Execution',
      icon: <Cpu size={14} className="text-emerald-400" />,
      action: () => {
        onToggleEngine(engine === 'introspective' ? 'native' : 'introspective');
        onClose();
      },
      keywords: 'engine gcc vm native introspective',
    },

    // Languages
    {
      id: 'lang-cpp',
      label: 'Switch Language: C++ (GCC C++20 + Introspective VM)',
      category: 'Language',
      icon: <Code2 size={14} className="text-cyan-400" />,
      action: () => {
        onSelectLanguage('cpp');
        onClose();
      },
      keywords: 'cpp c++ gcc standard 20',
    },
    {
      id: 'lang-pseudo',
      label: 'Switch Language: Pseudocode (Omni-Dialect Engine)',
      category: 'Language',
      icon: <Code2 size={14} className="text-amber-400" />,
      action: () => {
        onSelectLanguage('pseudocode');
        onClose();
      },
      keywords: 'pseudocode algo algorithm cambridge igcse display accept',
    },
    {
      id: 'lang-python',
      label: 'Switch Language: Python 3',
      category: 'Language',
      icon: <Code2 size={14} className="text-blue-400" />,
      action: () => {
        onSelectLanguage('python');
        onClose();
      },
      keywords: 'python py3 cpython',
    },
    {
      id: 'lang-c',
      label: 'Switch Language: C (GCC C17 Multi-File)',
      category: 'Language',
      icon: <Code2 size={14} className="text-indigo-400" />,
      action: () => {
        onSelectLanguage('c');
        onClose();
      },
      keywords: 'c c17 gcc native',
    },
    {
      id: 'lang-ts',
      label: 'Switch Language: TypeScript',
      category: 'Language',
      icon: <Code2 size={14} className="text-sky-400" />,
      action: () => {
        onSelectLanguage('typescript');
        onClose();
      },
      keywords: 'typescript ts node tsx',
    },
    {
      id: 'lang-js',
      label: 'Switch Language: JavaScript (Node.js)',
      category: 'Language',
      icon: <Code2 size={14} className="text-yellow-400" />,
      action: () => {
        onSelectLanguage('javascript');
        onClose();
      },
      keywords: 'javascript js node',
    },
    {
      id: 'lang-rust',
      label: 'Switch Language: Rust',
      category: 'Language',
      icon: <Code2 size={14} className="text-orange-400" />,
      action: () => {
        onSelectLanguage('rust');
        onClose();
      },
      keywords: 'rust cargo rustc',
    },
    {
      id: 'lang-go',
      label: 'Switch Language: Go',
      category: 'Language',
      icon: <Code2 size={14} className="text-teal-400" />,
      action: () => {
        onSelectLanguage('go');
        onClose();
      },
      keywords: 'go golang',
    },
    {
      id: 'lang-java',
      label: 'Switch Language: Java (OpenJDK 21)',
      category: 'Language',
      icon: <Code2 size={14} className="text-red-400" />,
      action: () => {
        onSelectLanguage('java');
        onClose();
      },
      keywords: 'java openjdk jvm',
    },
    {
      id: 'lang-sql',
      label: 'Switch Language: SQL (SQLite3)',
      category: 'Language',
      icon: <Code2 size={14} className="text-emerald-400" />,
      action: () => {
        onSelectLanguage('sql');
        onClose();
      },
      keywords: 'sql sqlite database query',
    },

    // Dialect & Pseudocode Options
    {
      id: 'dialect-univ',
      label: 'Pseudocode Dialect: Universal Auto-Tolerant',
      category: 'Dialect',
      icon: <Layers size={14} className="text-amber-400" />,
      action: () => {
        onSelectDialect('universal');
        onClose();
      },
      keywords: 'dialect universal auto tolerant',
    },
    {
      id: 'dialect-textbook',
      label: 'Pseudocode Dialect: Textbook ACCEPT/DISPLAY',
      category: 'Dialect',
      icon: <Layers size={14} className="text-amber-400" />,
      action: () => {
        onSelectDialect('textbook');
        onClose();
      },
      keywords: 'dialect textbook accept display',
    },
    {
      id: 'dialect-camb',
      label: 'Pseudocode Dialect: Cambridge IGCSE / A-Level',
      category: 'Dialect',
      icon: <Layers size={14} className="text-amber-400" />,
      action: () => {
        onSelectDialect('cambridge');
        onClose();
      },
      keywords: 'dialect cambridge igcse a-level cie',
    },
    {
      id: 'dialect-french',
      label: 'Pseudocode Dialect: French Algorithme (Lire/Afficher)',
      category: 'Dialect',
      icon: <Layers size={14} className="text-amber-400" />,
      action: () => {
        onSelectDialect('french');
        onClose();
      },
      keywords: 'dialect french algorithme francais lire afficher',
    },
    {
      id: 'dialect-ap',
      label: 'Pseudocode Dialect: AP CSP / IB',
      category: 'Dialect',
      icon: <Layers size={14} className="text-amber-400" />,
      action: () => {
        onSelectDialect('ib_ap');
        onClose();
      },
      keywords: 'dialect ap csp ib college board',
    },
    {
      id: 'pseudo-auto-output',
      label: `Pseudocode: Auto-Output on Input (${autoOutput ? 'Currently ON' : 'Currently OFF'})`,
      category: 'Dialect',
      icon: <Layers size={14} className="text-amber-400" />,
      action: () => {
        onToggleAutoOutput();
        onClose();
      },
      keywords: 'auto output input echo display print',
    },

    // View & Panels
    {
      id: 'view-files',
      label: `${showFileExplorer ? 'Collapse' : 'Expand'} File Explorer Sidebar`,
      category: 'View',
      icon: <FolderTree size={14} className="text-cyan-400" />,
      action: () => {
        onToggleFileExplorer();
        onClose();
      },
      keywords: 'file explorer sidebar files tree hide show minimize collapse',
    },
    {
      id: 'view-ai',
      label: `${showAgentPanel ? 'Collapse' : 'Expand'} AI Copilot Sidebar`,
      category: 'View',
      icon: <Bot size={14} className="text-purple-400" />,
      action: () => {
        onToggleAgentPanel();
        onClose();
      },
      keywords: 'ai agent copilot sidebar assistant minimize collapse',
    },
    {
      id: 'view-zen',
      label: `${zenMode ? 'Exit' : 'Enter'} Zen Mode`,
      category: 'View',
      shortcut: 'Ctrl+\\',
      icon: <Layers size={14} className="text-indigo-400" />,
      action: () => {
        onToggleZenMode();
        onClose();
      },
      keywords: 'zen mode fullscreen focus clean',
    },
    {
      id: 'view-theme',
      label: `Switch to ${theme === 'light' ? 'Dark Mode (Obsidian)' : 'Light Mode (Daylight)'}`,
      category: 'View',
      icon: theme === 'light' ? <Moon size={14} className="text-indigo-400" /> : <Sun size={14} className="text-amber-400" />,
      action: () => {
        onToggleTheme();
        onClose();
      },
      keywords: 'theme dark light mode daylight obsidian colors',
    },
    {
      id: 'settings-sound',
      label: `${soundEnabled ? 'Mute' : 'Unmute'} Liquid Glass Bubble Sound`,
      category: 'Settings',
      icon: soundEnabled ? <VolumeX size={14} className="text-amber-400" /> : <Volume2 size={14} className="text-cyan-400" />,
      action: () => {
        setBubbleSoundEnabled(!soundEnabled);
        setSoundState(!soundEnabled);
        onClose();
      },
      keywords: 'sound audio mute sfx bubble click effect',
    },

    // Files
    {
      id: 'file-new',
      label: 'New File',
      category: 'Files',
      icon: <FilePlus size={14} className="text-cyan-400" />,
      action: () => {
        onNewFile();
        onClose();
      },
      keywords: 'new file create add',
    },
    {
      id: 'file-open',
      label: 'Open File(s)...',
      category: 'Files',
      shortcut: 'Ctrl+O',
      icon: <FolderOpen size={14} className="text-cyan-400" />,
      action: () => {
        onOpenFiles();
        onClose();
      },
      keywords: 'open file load import',
    },
    {
      id: 'file-folder',
      label: 'Open Local Folder (Universal)...',
      category: 'Files',
      icon: <FolderOpen size={14} className="text-cyan-400" />,
      action: () => {
        onOpenFolder();
        onClose();
      },
      keywords: 'open folder directory local project',
    },
    {
      id: 'file-share',
      label: 'Share Compressed Code Link',
      category: 'Files',
      icon: <Share2 size={14} className="text-emerald-400" />,
      action: () => {
        onShare();
        onClose();
      },
      keywords: 'share link url export',
    },
    {
      id: 'file-export',
      label: 'Download Active File to Disk',
      category: 'Files',
      icon: <Download size={14} className="text-cyan-400" />,
      action: () => {
        onExport();
        onClose();
      },
      keywords: 'download save export disk file',
    },
    ...(onClearWorkspace
      ? [
          {
            id: 'file-clear-workspace',
            label: 'Clear Workspace (Reset to Clean Slate)',
            category: 'Files' as const,
            icon: <Trash2 size={14} className="text-red-400" />,
            action: () => {
              onClearWorkspace();
              onClose();
            },
            keywords: 'clear reset empty delete all workspace clean slate',
          },
        ]
      : []),
  ];

  // Filter commands
  const filtered = commands.filter((c) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      c.label.toLowerCase().includes(q) ||
      c.category.toLowerCase().includes(q) ||
      (c.keywords && c.keywords.toLowerCase().includes(q))
    );
  });

  // Handle keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1 < filtered.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : filtered.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[selectedIndex]) {
        filtered[selectedIndex].action();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  // Scroll active item into view
  useEffect(() => {
    if (listRef.current) {
      const items = listRef.current.querySelectorAll('.cmd-item');
      if (items[selectedIndex]) {
        (items[selectedIndex] as HTMLElement).scrollIntoView({
          block: 'nearest',
        });
      }
    }
  }, [selectedIndex]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 p-3 animate-in fade-in duration-100">
      {/* GPU-Accelerated Backdrop */}
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
        onClick={onClose}
      />

      {/* Palette Modal Container */}
      <div
        className="relative w-full max-w-xl bg-white/95 dark:bg-[#090d16]/95 border border-slate-200 dark:border-white/[0.12] rounded-2xl shadow-2xl overflow-hidden z-10 backdrop-blur-2xl animate-in zoom-in-95 duration-150 flex flex-col max-h-[75vh]"
        style={{ willChange: 'transform, opacity' }}
      >
        {/* Search Input Bar */}
        <div className="flex items-center px-4 py-3 border-b border-ide-border">
          <Search size={16} className="text-ide-muted mr-2.5 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Type a command or search actions (e.g. language, run, pseudocode)..."
            className="w-full bg-transparent text-sm text-ide-text placeholder:text-ide-muted focus:outline-none"
          />
          <kbd className="text-[10px] font-mono bg-ide-surface text-ide-muted px-2 py-0.5 rounded-lg border border-ide-border shrink-0 ml-2">
            ESC
          </kbd>
        </div>

        {/* Command List */}
        <div
          ref={listRef}
          className="overflow-y-auto p-2 space-y-1 custom-scrollbar flex-1"
        >
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-ide-muted">
              No matching commands found for "{query}"
            </div>
          ) : (
            filtered.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <div
                  key={item.id}
                  onClick={item.action}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`cmd-item group flex items-center justify-between px-3 py-2 rounded-xl text-xs cursor-pointer transition-colors duration-100 ${
                    isSelected
                      ? 'bg-cyan-500/15 border border-cyan-500/30 text-cyan-700 dark:text-cyan-200 shadow-sm'
                      : 'text-ide-text hover:bg-ide-hover border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="shrink-0">{item.icon}</span>
                    <span className="truncate font-medium">{item.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-3">
                    <span className="text-[9px] font-mono uppercase px-1.5 py-0.2 rounded bg-ide-surface text-ide-muted border border-ide-border">
                      {item.category}
                    </span>
                    {item.shortcut && (
                      <kbd className="text-[10px] font-mono text-ide-muted bg-ide-surface px-1.5 py-0.2 rounded border border-ide-border">
                        {item.shortcut}
                      </kbd>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer shortcuts hint */}
        <div className="px-4 py-2 border-t border-ide-border flex items-center justify-between text-[11px] font-mono text-ide-muted bg-ide-surface/40">
          <span>Navigate with ↑ ↓ and ↵ Enter</span>
          <span>Ctrl+Shift+P / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
};
