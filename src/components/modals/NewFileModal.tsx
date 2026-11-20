import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  FilePlus,
  FileCode,
  Check,
  Sparkles,
  Code2,
  Terminal,
  FileText,
  Search,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { SupportedLanguageId } from '../../types';
import {
  SUPPORTED_LANGUAGES,
  POLYGLOT_STARTERS,
  detectLanguageFromFilename,
} from '../../config/languages';

export interface FileFormatOption {
  ext: string;
  name: string;
  langId: SupportedLanguageId | 'other';
  category: 'core' | 'algorithms' | 'scripting' | 'enterprise' | 'data';
  description: string;
  defaultBaseName: string;
  iconColor: string;
  popular?: boolean;
}

export const FILE_FORMAT_OPTIONS: FileFormatOption[] = [
  // Core Systems
  {
    ext: '.cpp',
    name: 'C++ Source',
    langId: 'cpp',
    category: 'core',
    description: 'GCC C++20 standard with native optimizations & VM',
    defaultBaseName: 'main',
    iconColor: 'text-cyan-400',
    popular: true,
  },
  {
    ext: '.h',
    name: 'C/C++ Header',
    langId: 'cpp',
    category: 'core',
    description: 'Function declarations, structs, and header guards',
    defaultBaseName: 'header',
    iconColor: 'text-cyan-300',
    popular: true,
  },
  {
    ext: '.c',
    name: 'C Source',
    langId: 'c',
    category: 'core',
    description: 'GCC C17 multi-file systems code',
    defaultBaseName: 'main',
    iconColor: 'text-blue-400',
    popular: true,
  },
  {
    ext: '.rs',
    name: 'Rust Source',
    langId: 'rust',
    category: 'core',
    description: 'Rust 1.80+ memory safe systems code',
    defaultBaseName: 'main',
    iconColor: 'text-orange-400',
    popular: true,
  },
  {
    ext: '.go',
    name: 'Go Source',
    langId: 'go',
    category: 'core',
    description: 'Go 1.23+ concurrent routines and packages',
    defaultBaseName: 'main',
    iconColor: 'text-sky-400',
  },

  // Algorithms & Education
  {
    ext: '.pseudo',
    name: 'Pseudocode (Omni)',
    langId: 'pseudocode',
    category: 'algorithms',
    description: 'Universal auto-tolerant pseudocode with line-by-line visualizer',
    defaultBaseName: 'algorithm',
    iconColor: 'text-amber-400',
    popular: true,
  },
  {
    ext: '.algo',
    name: 'French Algorithme',
    langId: 'pseudocode',
    category: 'algorithms',
    description: 'European / Cambridge style algorithmic pseudocode',
    defaultBaseName: 'calcul',
    iconColor: 'text-amber-300',
  },

  // Scripting & Data
  {
    ext: '.py',
    name: 'Python 3 Script',
    langId: 'python',
    category: 'scripting',
    description: 'CPython 3.12 data structures, scripts, and algorithms',
    defaultBaseName: 'main',
    iconColor: 'text-emerald-400',
    popular: true,
  },
  {
    ext: '.js',
    name: 'JavaScript (Node.js)',
    langId: 'javascript',
    category: 'scripting',
    description: 'Node.js v20+ LTS JavaScript script',
    defaultBaseName: 'index',
    iconColor: 'text-yellow-400',
    popular: true,
  },
  {
    ext: '.ts',
    name: 'TypeScript',
    langId: 'typescript',
    category: 'scripting',
    description: 'Strongly typed modern JavaScript via TSX',
    defaultBaseName: 'index',
    iconColor: 'text-blue-500',
    popular: true,
  },
  {
    ext: '.sql',
    name: 'SQL (SQLite3)',
    langId: 'sql',
    category: 'scripting',
    description: 'Relational database schema, table queries, and seeds',
    defaultBaseName: 'query',
    iconColor: 'text-indigo-400',
  },
  {
    ext: '.sh',
    name: 'Bash Script',
    langId: 'bash',
    category: 'scripting',
    description: 'Shell commands, pipelines, and automation',
    defaultBaseName: 'script',
    iconColor: 'text-teal-400',
  },

  // Enterprise & Mobile
  {
    ext: '.java',
    name: 'Java Class',
    langId: 'java',
    category: 'enterprise',
    description: 'OpenJDK 21 object-oriented class structure',
    defaultBaseName: 'Main',
    iconColor: 'text-red-400',
  },
  {
    ext: '.cs',
    name: 'C# (.NET 8)',
    langId: 'csharp',
    category: 'enterprise',
    description: 'C# class, console application, and LINQ',
    defaultBaseName: 'Program',
    iconColor: 'text-purple-400',
  },
  {
    ext: '.kt',
    name: 'Kotlin',
    langId: 'kotlin',
    category: 'enterprise',
    description: 'Modern concise multiplatform JVM language',
    defaultBaseName: 'Main',
    iconColor: 'text-violet-400',
  },
  {
    ext: '.swift',
    name: 'Swift',
    langId: 'swift',
    category: 'enterprise',
    description: 'Apple ecosystem modern systems language',
    defaultBaseName: 'main',
    iconColor: 'text-rose-400',
  },

  // Web & Documents
  {
    ext: '.json',
    name: 'JSON Data',
    langId: 'other',
    category: 'data',
    description: 'Structured configuration and test payloads',
    defaultBaseName: 'data',
    iconColor: 'text-slate-400',
  },
  {
    ext: '.txt',
    name: 'Plain Text / Stdin',
    langId: 'other',
    category: 'data',
    description: 'Raw input data or competitive programming test cases',
    defaultBaseName: 'input',
    iconColor: 'text-slate-400',
  },
  {
    ext: '.md',
    name: 'Markdown',
    langId: 'other',
    category: 'data',
    description: 'Project notes, problem statements, and documentation',
    defaultBaseName: 'README',
    iconColor: 'text-cyan-200',
  },
];

interface NewFileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreateFile: (fileName: string, starterTemplate?: string) => void;
  activeLanguage?: SupportedLanguageId;
  existingFileNames?: string[];
}

export const NewFileModal: React.FC<NewFileModalProps> = ({
  isOpen,
  onClose,
  onCreateFile,
  activeLanguage = 'cpp',
  existingFileNames = [],
}) => {
  const [baseName, setBaseName] = useState('main');
  const [selectedExt, setSelectedExt] = useState('.cpp');
  const [useStarterTemplate, setUseStarterTemplate] = useState(true);
  const [searchFilter, setSearchFilter] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | 'core' | 'algorithms' | 'scripting' | 'enterprise'>('all');
  const inputRef = useRef<HTMLInputElement>(null);

  // Sync default format with active language when modal opens
  useEffect(() => {
    if (isOpen) {
      const match = FILE_FORMAT_OPTIONS.find((f) => f.langId === activeLanguage);
      if (match) {
        setSelectedExt(match.ext);
        setBaseName(match.defaultBaseName);
      } else {
        setSelectedExt('.cpp');
        setBaseName('main');
      }
      setSearchFilter('');
      const isMobile =
        typeof window !== 'undefined' &&
        (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
          (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
          window.innerWidth < 768);

      if (!isMobile) {
        setTimeout(() => {
          if (inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
          }
        }, 60);
      }
    }
  }, [isOpen, activeLanguage]);

  // Compute final file name
  const finalFileName = useMemo(() => {
    const trimmed = baseName.trim();
    if (!trimmed) return `untitled${selectedExt}`;

    // If user explicitly typed a supported extension
    const hasKnownExt = FILE_FORMAT_OPTIONS.some((f) => trimmed.toLowerCase().endsWith(f.ext));
    if (hasKnownExt) {
      return trimmed;
    }

    // Otherwise append selected extension
    return `${trimmed}${selectedExt}`;
  }, [baseName, selectedExt]);

  // Check if file already exists
  const isDuplicate = useMemo(() => {
    return existingFileNames.includes(finalFileName);
  }, [existingFileNames, finalFileName]);

  // When user types in baseName, detect if they typed an extension like 'test.py'
  const handleBaseNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setBaseName(val);

    const matchExt = FILE_FORMAT_OPTIONS.find((f) => val.toLowerCase().endsWith(f.ext));
    if (matchExt) {
      setSelectedExt(matchExt.ext);
    }
  };

  // Filter format options
  const filteredFormats = useMemo(() => {
    return FILE_FORMAT_OPTIONS.filter((f) => {
      const matchesSearch =
        searchFilter === '' ||
        f.name.toLowerCase().includes(searchFilter.toLowerCase()) ||
        f.ext.toLowerCase().includes(searchFilter.toLowerCase()) ||
        f.description.toLowerCase().includes(searchFilter.toLowerCase());

      const matchesCategory =
        selectedCategory === 'all' ||
        (selectedCategory === 'core' && f.category === 'core') ||
        (selectedCategory === 'algorithms' && f.category === 'algorithms') ||
        (selectedCategory === 'scripting' && (f.category === 'scripting' || f.category === 'data')) ||
        (selectedCategory === 'enterprise' && f.category === 'enterprise');

      return matchesSearch && matchesCategory;
    });
  }, [searchFilter, selectedCategory]);

  const handleSelectFormat = (format: FileFormatOption) => {
    setSelectedExt(format.ext);
    // If baseName still has another extension, strip it
    const existing = FILE_FORMAT_OPTIONS.find((f) => baseName.toLowerCase().endsWith(f.ext));
    if (existing) {
      setBaseName(baseName.slice(0, -existing.ext.length));
    }
    const isMobile =
      typeof window !== 'undefined' &&
      (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
        window.innerWidth < 768);
    if (!isMobile) {
      inputRef.current?.focus();
    }
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!finalFileName.trim()) return;

    let starterCode = '';
    if (useStarterTemplate) {
      const detectedLang = detectLanguageFromFilename(finalFileName);
      starterCode = POLYGLOT_STARTERS[detectedLang] || '';
      if (!starterCode) {
        if (finalFileName.endsWith('.h') || finalFileName.endsWith('.hpp')) {
          const guard = finalFileName.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase();
          starterCode = `#ifndef ${guard}\n#define ${guard}\n\n// Declarations\n\n#endif // ${guard}\n`;
        } else if (finalFileName.endsWith('.json')) {
          starterCode = '{\n  "name": "project",\n  "version": "1.0.0"\n}\n';
        } else if (finalFileName.endsWith('.md')) {
          starterCode = `# ${finalFileName.replace('.md', '')}\n\nDocumentation and notes.\n`;
        } else {
          starterCode = '';
        }
      }
    } else {
      starterCode = '';
    }

    onCreateFile(finalFileName, useStarterTemplate ? starterCode : '');
    onClose();
  };

  // Keyboard shortcut: Escape to close, Enter to submit
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-xl rounded-3xl bg-white/95 dark:bg-[#090d16]/95 border border-slate-200 dark:border-white/[0.12] backdrop-blur-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-150"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-file-dialog-title"
      >
        {/* Glow corner accent */}
        <div className="absolute top-0 right-0 w-48 h-48 bg-gradient-to-br from-cyan-500/10 to-transparent rounded-full blur-2xl pointer-events-none" />

        {/* Modal Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-ide-border">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-500 dark:text-cyan-300 shadow-sm">
              <FilePlus size={18} />
            </div>
            <div>
              <h2 id="new-file-dialog-title" className="text-sm font-bold text-ide-text">
                Create New File
              </h2>
              <p className="text-[11px] text-ide-muted">
                Choose a file name and language format
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-ide-hover text-ide-muted hover:text-ide-text transition"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 custom-scrollbar">
          {/* File Name Input Field */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-ide-text flex items-center justify-between">
              <span>File Name &amp; Extension</span>
              <span className="font-mono text-[11px] text-cyan-600 dark:text-cyan-300 font-bold flex items-center gap-1">
                <FileCode size={12} />
                {finalFileName}
              </span>
            </label>

            <div className="relative flex items-center">
              <input
                ref={inputRef}
                type="text"
                value={baseName}
                onChange={handleBaseNameChange}
                placeholder="e.g. main, algorithm, solution, test"
                className="w-full pl-3.5 pr-20 py-2.5 rounded-xl bg-ide-surface/80 border border-ide-border text-xs font-mono text-ide-text placeholder:text-ide-muted focus:outline-none focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/30 transition shadow-inner"
              />
              <span className="absolute right-3 px-2 py-0.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-[11px] font-mono font-bold text-cyan-600 dark:text-cyan-300 pointer-events-none">
                {selectedExt}
              </span>
            </div>

            {/* Duplicate File Warning */}
            {isDuplicate && (
              <div className="flex items-center gap-1.5 text-[11px] text-amber-500 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-lg">
                <AlertTriangle size={12} className="shrink-0" />
                <span>A file named &quot;{finalFileName}&quot; already exists and will be overwritten.</span>
              </div>
            )}
          </div>

          {/* Format / Extension Selector */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ide-text">
                Target Format / Language
              </span>
              <span className="text-[10px] font-mono text-ide-muted">
                {filteredFormats.length} formats available
              </span>
            </div>

            {/* Quick Search & Filter Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="relative flex-1">
                <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ide-muted" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Filter formats (.cpp, .py, .pseudo, .rs)..."
                  className="w-full pl-7 pr-2.5 py-1.5 rounded-xl bg-ide-surface/60 border border-ide-border text-[11px] text-ide-text placeholder:text-ide-muted focus:outline-none focus:border-cyan-500/40"
                />
              </div>

              {/* Category Pills */}
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0 pb-0.5">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'core', label: 'Native' },
                    { id: 'algorithms', label: 'Pseudocode' },
                    { id: 'scripting', label: 'Scripts' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-mono transition shrink-0 ${
                      selectedCategory === cat.id
                        ? 'bg-cyan-500/20 text-cyan-600 dark:text-cyan-300 font-bold border border-cyan-500/40'
                        : 'bg-ide-surface/40 hover:bg-ide-hover text-ide-muted border border-ide-border'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Format Tiles Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto pr-1 custom-scrollbar">
              {filteredFormats.map((format) => {
                const isSelected = selectedExt === format.ext;
                return (
                  <button
                    key={format.ext}
                    type="button"
                    onClick={() => handleSelectFormat(format)}
                    className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition group ${
                      isSelected
                        ? 'bg-cyan-500/15 border-cyan-500/50 shadow-sm shadow-cyan-500/10'
                        : 'bg-ide-surface/50 hover:bg-ide-hover/70 border-ide-border hover:border-slate-300 dark:hover:border-white/20'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-lg border flex items-center justify-center font-mono font-bold text-xs shrink-0 ${
                        isSelected
                          ? 'bg-cyan-500/25 border-cyan-500/60 text-cyan-600 dark:text-cyan-300'
                          : 'bg-ide-surface border-ide-border text-ide-muted group-hover:text-ide-text'
                      }`}
                    >
                      {format.ext}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-ide-text truncate">
                          {format.name}
                        </span>
                        {isSelected && (
                          <CheckCircle2 size={13} className="text-cyan-500 dark:text-cyan-400 shrink-0 ml-1" />
                        )}
                      </div>
                      <p className="text-[10px] text-ide-muted line-clamp-1 leading-tight mt-0.5">
                        {format.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Starter Template Toggle */}
          <div className="p-3 rounded-2xl bg-ide-surface/60 border border-ide-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles size={14} className="text-purple-400" />
              <div>
                <div className="text-xs font-semibold text-ide-text">
                  Generate Starter Code
                </div>
                <div className="text-[10px] text-ide-muted">
                  Pre-fills canonical boilerplate &amp; fast I/O for {selectedExt}
                </div>
              </div>
            </div>

            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={useStarterTemplate}
                onChange={(e) => setUseStarterTemplate(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-ide-surface border border-ide-border peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-cyan-500"></div>
            </label>
          </div>
        </form>

        {/* Modal Footer Actions */}
        <div className="flex items-center justify-end gap-2 p-4 sm:p-5 border-t border-ide-border bg-ide-surface/30">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl hover:bg-ide-hover text-xs font-medium text-ide-muted hover:text-ide-text border border-ide-border transition"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={() => handleSubmit()}
            disabled={!finalFileName.trim()}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white shadow-sm border border-cyan-500/30 transition active:scale-95 disabled:opacity-50"
          >
            <FilePlus size={13} />
            <span>Create {finalFileName}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default NewFileModal;
