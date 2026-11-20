import React, { useEffect, useRef, useState } from 'react';
import Editor, { Monaco, loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import { Sparkles, Zap, AlertTriangle, FolderDown, Play, Command, Save, FileCode, Download, FileDown, Printer, ChevronDown } from 'lucide-react';
import { CompilerDiagnostic, AIBugReport, VariableChange, ProjectFile } from '../../types';
import { parseDropEvent } from '../../utils/fileSystem';
import {
  registerPseudocodeLanguage,
  registerCrossFileIntelliSense,
} from './intellisense';
import { getLanguageDefinition, resolveTargetFileInfo } from '../../config/languages';
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '../common/DesktopContextMenu';

loader.config({ monaco });

interface CodeEditorProps {
  code: string;
  activeFileName?: string;
  onChange: (value: string) => void;
  onSave?: () => void;
  onDownloadFile?: () => void;
  onSaveAs?: () => void;
  onExportPdf?: () => void;
  onExportDocx?: () => void;
  onExportDoc?: () => void;
  onPrintCode?: () => void;
  onRun?: () => void;
  onFilesDropped?: (files: ProjectFile[]) => void;
  diagnostics: CompilerDiagnostic[];
  activeBugReport?: AIBugReport | null;
  activeLine?: number | null; // For step debugger or AST highlight
  activeVariableChanges?: VariableChange[];
  activeExplanation?: string;
  onExplainWithAI?: (errorText: string, line?: number) => void;
  readOnly?: boolean;
  files?: ProjectFile[];
  language?: string;
  onOpenCommandPalette?: () => void;
  onMount?: (editor: any, monaco: Monaco) => void;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  code,
  activeFileName = 'main.cpp',
  onChange,
  onSave,
  onDownloadFile,
  onSaveAs,
  onExportPdf,
  onExportDocx,
  onExportDoc,
  onPrintCode,
  onRun,
  onFilesDropped,
  diagnostics,
  activeBugReport,
  activeLine,
  activeVariableChanges,
  activeExplanation,
  onExplainWithAI,
  readOnly = false,
  files = [],
  language = 'cpp',
  onOpenCommandPalette,
  onMount,
}) => {
  const monacoRef = useRef<Monaco | null>(null);
  const editorRef = useRef<any>(null);
  const decorationsRef = useRef<string[]>([]);
  const filesRef = useRef<ProjectFile[]>(files);
  filesRef.current = files;

  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isEditorReady, setIsEditorReady] = useState(false);
  const dragCounterRef = useRef(0);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    if (showExportMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showExportMenu]);

  const targetInfo = React.useMemo(() => {
    return resolveTargetFileInfo(activeFileName, code, language);
  }, [activeFileName, code, language]);

  const monacoLanguage = React.useMemo(() => {
    try {
      const def = getLanguageDefinition(language as any);
      return def ? def.monacoLang : (language || 'cpp');
    } catch {
      return language || 'cpp';
    }
  }, [language]);

  const firstError = diagnostics.find((d) => d.severity === 'error');

  const handleEditorDidMount = (editor: any, m: Monaco) => {
    editorRef.current = editor;
    monacoRef.current = m;
    setIsEditorReady(true);
    if (onMount) {
      onMount(editor, m);
    }

    // On mobile / touch devices, prevent Monaco from automatically stealing focus and popping up virtual keyboard on mount
    const isMobile =
      typeof window !== 'undefined' &&
      (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
        window.innerWidth < 768);

    if (isMobile) {
      setTimeout(() => {
        if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }, 50);
      setTimeout(() => {
        if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }, 200);
    }

    // Register Custom Pseudocode Language & Cross-File IntelliSense
    registerPseudocodeLanguage(m);
    registerCrossFileIntelliSense(m, () => filesRef.current);

    // Define NBLMimic-style deep obsidian editor theme
    m.editor.defineTheme('nbl-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'keyword', foreground: 'ff7b72', fontStyle: 'bold' },
        { token: 'type', foreground: '79c0ff' },
        { token: 'identifier', foreground: 'd2a8ff' },
        { token: 'string', foreground: 'a5d6ff' },
        { token: 'number', foreground: '79c0ff' },
        { token: 'comment', foreground: '6e7681', fontStyle: 'italic' },
        { token: 'variable.interpolated', foreground: 'f0883e', fontStyle: 'bold' },
      ],
      colors: {
        'editor.background': '#060910',
        'editor.foreground': '#c9d1d9',
        'editor.lineHighlightBackground': '#0e1526',
        'editorCursor.foreground': '#38bdf8',
        'editorWhitespace.foreground': '#21262d',
        'editorIndentGuide.background': '#131b2e',
        'editorIndentGuide.activeBackground': '#30363d',
        'editorLineNumber.foreground': '#484f58',
        'editorLineNumber.activeForeground': '#c9d1d9',
      },
    });

    // Define crisp daylight light theme for Monaco
    m.editor.defineTheme('nbl-light', {
      base: 'vs',
      inherit: true,
      rules: [
        { token: 'keyword', foreground: 'cf222e', fontStyle: 'bold' },
        { token: 'type', foreground: '0550ae' },
        { token: 'identifier', foreground: '8250df' },
        { token: 'string', foreground: '0a3069' },
        { token: 'number', foreground: '0550ae' },
        { token: 'comment', foreground: '6e7781', fontStyle: 'italic' },
        { token: 'variable.interpolated', foreground: 'd97706', fontStyle: 'bold' },
      ],
      colors: {
        'editor.background': '#ffffff',
        'editor.foreground': '#0f172a',
        'editor.lineHighlightBackground': '#f1f5f9',
        'editorCursor.foreground': '#0284c7',
        'editorWhitespace.foreground': '#cbd5e1',
        'editorIndentGuide.background': '#e2e8f0',
        'editorIndentGuide.activeBackground': '#94a3b8',
        'editorLineNumber.foreground': '#64748b',
        'editorLineNumber.activeForeground': '#0f172a',
      },
    });

    const isLight =
      typeof document !== 'undefined' &&
      (document.documentElement.getAttribute('data-theme') === 'light' ||
        !document.documentElement.classList.contains('dark'));
    m.editor.setTheme(isLight ? 'nbl-light' : 'nbl-dark');

    // Hotkeys: Ctrl+S to save, Ctrl+Enter to run, Ctrl+Shift+P for Command Palette
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => {
      if (onSave) onSave();
    });

    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => {
      if (onRun) onRun();
    });

    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyMod.Shift | m.KeyCode.KeyP, () => {
      if (onOpenCommandPalette) onOpenCommandPalette();
    });

    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyK, () => {
      if (onOpenCommandPalette) onOpenCommandPalette();
    });

    // Escape clears any active debugger/diagnostic decorations
    editor.addCommand(m.KeyCode.Escape, () => {
      if (editorRef.current && decorationsRef.current.length > 0) {
        decorationsRef.current = editorRef.current.deltaDecorations(decorationsRef.current, []);
      }
    });

    // Quote handling: step over closing quote if cursor is directly in front of one, avoiding duplicate quotes
    editor.onKeyDown((e: any) => {
      const browserEvent = e.browserEvent;
      if (browserEvent && (browserEvent.key === '"' || browserEvent.key === "'")) {
        const quoteChar = browserEvent.key;
        const model = editor.getModel();
        const pos = editor.getPosition();
        if (model && pos) {
          const lineContent = model.getLineContent(pos.lineNumber);
          const nextChar = lineContent.charAt(pos.column - 1);
          if (nextChar === quoteChar) {
            e.preventDefault();
            e.stopPropagation();
            editor.setPosition({ lineNumber: pos.lineNumber, column: pos.column + 1 });
          }
        }
      }
    });
  };

  // Re-register cross-file symbols whenever workspace files change
  useEffect(() => {
    if (monacoRef.current) {
      registerCrossFileIntelliSense(monacoRef.current, () => filesRef.current);
    }
  }, [files]);

  // Sync Monaco Theme with App Theme (Light / Dark)
  useEffect(() => {
    const handleThemeChange = (e: any) => {
      if (monacoRef.current) {
        const themeName = e.detail === 'light' ? 'nbl-light' : 'nbl-dark';
        monacoRef.current.editor.setTheme(themeName);
      }
    };
    window.addEventListener('cpp_studio_theme_changed', handleThemeChange);
    return () => window.removeEventListener('cpp_studio_theme_changed', handleThemeChange);
  }, []);

  // Responsive Monaco layout and dynamic font size for mobile/tablet/desktop
  useEffect(() => {
    const handleResize = () => {
      if (editorRef.current) {
        editorRef.current.layout();
        const isMobile = window.innerWidth < 768;
        editorRef.current.updateOptions({
          fontSize: isMobile ? 15 : 14,
        });
      }
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  // Sync Diagnostics and Squiggly Lines
  useEffect(() => {
    if (!monacoRef.current || !editorRef.current) return;

    const m = monacoRef.current;
    const model = editorRef.current.getModel();
    if (!model) return;

    const markers = diagnostics.map((d) => ({
      startLineNumber: d.line || 1,
      startColumn: d.column || 1,
      endLineNumber: d.endLine || d.line || 1,
      endColumn: d.endColumn || (d.column ? d.column + 5 : 100),
      message: d.message,
      severity:
        d.severity === 'error'
          ? m.MarkerSeverity.Error
          : d.severity === 'warning'
          ? m.MarkerSeverity.Warning
          : m.MarkerSeverity.Info,
    }));

    m.editor.setModelMarkers(model, 'compiler', markers);
  }, [diagnostics]);

  // Sync Step Debugger Active Line & Bug Highlights
  useEffect(() => {
    if (!editorRef.current || !monacoRef.current) return;

    const editor = editorRef.current;
    const m = monacoRef.current;
    const newDecorations = [];

    // Debugger / AST step highlight
    if (activeLine && activeLine > 0) {
      newDecorations.push({
        range: new m.Range(activeLine, 1, activeLine, 1),
        options: {
          isWholeLine: true,
          className: 'bg-cyan-500/25 border-l-4 border-cyan-400',
          stickiness: m.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      });
      editor.revealLineInCenter(activeLine);
    }

    // AI Bug Report highlight
    if (activeBugReport) {
      newDecorations.push({
        range: new m.Range(
          activeBugReport.lineStart,
          1,
          activeBugReport.lineEnd || activeBugReport.lineStart,
          1
        ),
        options: {
          isWholeLine: true,
          className: 'bg-red-500/15 border-l-4 border-red-500',
          stickiness: m.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          hoverMessage: {
            value: `**AI Doctor**: ${activeBugReport.title}\n\n${activeBugReport.explanation}`,
          },
        },
      });
      editor.revealLineInCenter(activeBugReport.lineStart);
    }

    decorationsRef.current = editor.deltaDecorations(decorationsRef.current, newDecorations);
  }, [activeLine, activeBugReport, activeFileName]);

  // Clean up decorations immediately when active file changes
  useEffect(() => {
    if (editorRef.current && decorationsRef.current.length > 0) {
      decorationsRef.current = editorRef.current.deltaDecorations(decorationsRef.current, []);
    }
  }, [activeFileName]);

  // Drag and drop handlers for code editor
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      setIsDraggingOver(false);
      dragCounterRef.current = 0;
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingOver) {
      setIsDraggingOver(true);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    dragCounterRef.current = 0;

    if (onFilesDropped) {
      const droppedFiles = await parseDropEvent(e.dataTransfer);
      if (droppedFiles.length > 0) {
        onFilesDropped(droppedFiles);
      }
    }
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          className="relative w-full h-full overflow-hidden bg-ide-bg flex flex-col"
        >
      {/* Top File Tab & Direct Save / Download Action Bar */}
      <div className="flex items-center justify-between px-2.5 sm:px-3 py-1.5 bg-ide-header/80 border-b border-ide-border shrink-0 select-none z-10 min-h-[36px] gap-2 overflow-hidden">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <div className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-xs font-mono text-cyan-200 min-w-0 max-w-[120px] xs:max-w-[160px] sm:max-w-none">
            <FileCode size={13} className="text-cyan-400 shrink-0" />
            <span className="font-semibold truncate">{activeFileName}</span>
          </div>
          <span className="text-[10px] font-mono text-ide-muted hidden sm:inline">
            UTF-8
          </span>
        </div>

        {/* Clear 1-Click Save / Download Button for Assignments */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onDownloadFile || onSave}
            className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition shadow-sm active:scale-95 cursor-pointer min-h-[32px]"
            title={`Save ${targetInfo.fileName} to your computer so you can upload it and finish your assignment`}
          >
            <Download size={13} className="shrink-0" />
            <span className="hidden xs:inline">Save</span>
            <span className="font-mono text-[11px]">{targetInfo.extension}</span>
          </button>

          {onSaveAs && (
            <button
              type="button"
              onClick={onSaveAs}
              className="hidden sm:flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-ide-text text-xs transition border border-white/[0.08] min-h-[32px]"
              title="Save with a different name or format"
            >
              <span>Save As...</span>
            </button>
          )}

          {/* Export As Dropdown (PDF, Word docx/doc, Print for School Assignments) */}
          {(onExportPdf || onExportDocx || onExportDoc || onPrintCode) && (
            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => setShowExportMenu((prev) => !prev)}
                className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-md bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 hover:text-blue-100 text-xs font-semibold transition border border-blue-500/30 shadow-sm active:scale-95 cursor-pointer min-h-[32px]"
                title="Export code as PDF or Word document (.docx/.doc) for school assignments"
              >
                <FileDown size={13} className="text-blue-400 shrink-0" />
                <span className="hidden xs:inline">Export</span>
                <ChevronDown size={11} className={`transition-transform duration-200 ${showExportMenu ? 'rotate-180' : ''}`} />
              </button>

              {showExportMenu && (
                <div className="absolute right-0 top-full mt-1.5 w-60 max-w-[calc(100vw-16px)] rounded-xl bg-[#0b111e]/95 backdrop-blur-2xl border border-white/10 shadow-2xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-100 font-sans">
                  <div className="px-2.5 py-1.5 text-[10px] uppercase font-bold text-ide-muted tracking-wider border-b border-white/5 flex items-center justify-between">
                    <span>School Assignment Export</span>
                    <span className="text-[9px] text-cyan-400 font-mono lowercase">{targetInfo.languageName}</span>
                  </div>

                  {onExportPdf && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        onExportPdf();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-white/[0.08] text-xs text-ide-text transition text-left cursor-pointer group"
                    >
                      <span className="w-7 h-7 rounded-md bg-red-500/10 text-red-400 font-bold text-[10px] flex items-center justify-center shrink-0 border border-red-500/20 group-hover:bg-red-500/20">
                        PDF
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">Export as PDF (.pdf)</div>
                        <div className="text-[10px] text-ide-muted truncate">A4 formatted with line numbers</div>
                      </div>
                    </button>
                  )}

                  {onExportDocx && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        onExportDocx();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-white/[0.08] text-xs text-ide-text transition text-left cursor-pointer group"
                    >
                      <span className="w-7 h-7 rounded-md bg-blue-500/10 text-blue-400 font-bold text-[10px] flex items-center justify-center shrink-0 border border-blue-500/20 group-hover:bg-blue-500/20">
                        DOCX
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">Export as Word (.docx)</div>
                        <div className="text-[10px] text-ide-muted truncate">Microsoft Word & Google Docs</div>
                      </div>
                    </button>
                  )}

                  {onExportDoc && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        onExportDoc();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-white/[0.08] text-xs text-ide-text transition text-left cursor-pointer group"
                    >
                      <span className="w-7 h-7 rounded-md bg-cyan-500/10 text-cyan-400 font-bold text-[10px] flex items-center justify-center shrink-0 border border-cyan-500/20 group-hover:bg-cyan-500/20">
                        DOC
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">Export as Word (.doc)</div>
                        <div className="text-[10px] text-ide-muted truncate">Classic Word format</div>
                      </div>
                    </button>
                  )}

                  {onPrintCode && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        onPrintCode();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-white/[0.08] text-xs text-ide-text transition text-left cursor-pointer group border-t border-white/5 mt-0.5"
                    >
                      <span className="w-7 h-7 rounded-md bg-amber-500/10 text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/20 group-hover:bg-amber-500/20">
                        <Printer size={13} />
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">Print Code / PDF</div>
                        <div className="text-[10px] text-ide-muted truncate">Browser print preview</div>
                      </div>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Zero-Flash Loading Skeleton */}
      {!isEditorReady && (
        <div className="absolute inset-0 bg-[#060910] flex flex-col p-4 animate-pulse z-10">
          <div className="flex items-center gap-2 mb-4 border-b border-white/[0.06] pb-2">
            <div className="w-16 h-3 rounded bg-white/[0.08]" />
            <div className="w-24 h-3 rounded bg-white/[0.05]" />
          </div>
          <div className="space-y-2.5 font-mono text-xs text-white/[0.2]">
            <div className="flex gap-4">
              <span className="w-6 text-right">1</span>
              <div className="w-48 h-3 rounded bg-cyan-500/20" />
            </div>
            <div className="flex gap-4">
              <span className="w-6 text-right">2</span>
              <div className="w-64 h-3 rounded bg-white/[0.08]" />
            </div>
            <div className="flex gap-4">
              <span className="w-6 text-right">3</span>
              <div className="w-32 h-3 rounded bg-purple-500/20" />
            </div>
            <div className="flex gap-4">
              <span className="w-6 text-right">4</span>
              <div className="w-80 h-3 rounded bg-white/[0.05]" />
            </div>
          </div>
        </div>
      )}

      {/* Drag & Drop Glowing Glass Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-3 z-50 rounded-2xl border border-dashed border-cyan-500/40 bg-[#060910]/95 backdrop-blur-md flex flex-col items-center justify-center gap-3 text-cyan-200 pointer-events-none shadow-xl animate-in fade-in zoom-in-95 duration-150">
          <div className="w-14 h-14 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shadow-sm animate-bounce">
            <FolderDown size={28} />
          </div>
          <div className="text-center px-4">
            <span className="text-sm font-bold text-white block">Drop Files or Folder to Open</span>
            <span className="text-xs text-cyan-300/80 font-mono mt-1 block">
              Supports C/C++, Pseudocode, Python, Java, Rust, Go, TypeScript &amp; more
            </span>
          </div>
        </div>
      )}

      {/* Live Variable Change Floating Badge during Step Debugging */}
      {activeLine && activeVariableChanges && activeVariableChanges.length > 0 && (
        <div className="absolute top-3 right-5 z-20 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#090d16]/90 border border-cyan-400/50 backdrop-blur-xl shadow-2xl animate-in fade-in">
          <Zap size={13} className="text-cyan-400 animate-pulse" />
          <span className="text-xs font-mono font-bold text-cyan-200">
            L{activeLine}:{' '}
            {activeVariableChanges
              .map((c) => `${c.name}: ${String(c.oldValue ?? 'init')} → ${String(c.newValue)}`)
              .join(' | ')}
          </span>
          {activeExplanation && (
            <span className="text-[11px] font-sans text-[#94a3b8] border-l border-white/[0.1] pl-2 ml-1 hidden md:inline">
              {activeExplanation}
            </span>
          )}
        </div>
      )}

      {/* Inline 1-Click "Explain & Fix with AI" on Compiler Diagnostic Error */}
      {firstError && onExplainWithAI && !activeLine && (
        <div className="absolute bottom-3 right-3 left-3 sm:left-auto sm:right-5 z-20 flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-start gap-2 sm:gap-3 px-3.5 py-2 rounded-2xl bg-red-950/90 border border-red-500/50 backdrop-blur-xl shadow-2xl animate-in slide-in-from-bottom-2 max-w-[calc(100vw-24px)] sm:max-w-md">
          <div className="flex items-center gap-1.5 text-xs text-red-200 font-mono truncate min-w-0 max-w-full sm:max-w-sm">
            <AlertTriangle size={13} className="text-red-400 flex-shrink-0" />
            <span className="truncate">
              {firstError.fileName ? `${firstError.fileName}:` : ''}Line {firstError.line}: {firstError.message}
            </span>
          </div>
          <button
            onClick={() => onExplainWithAI(firstError.message, firstError.line)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border border-white/10 dark:border-zinc-200 hover:opacity-90 shadow-sm active:scale-95 flex-shrink-0 min-h-[36px]"
          >
            <Sparkles size={12} className="text-cyan-400 dark:text-cyan-600" />
            <span>Explain &amp; Fix with AI</span>
          </button>
        </div>
      )}

      {/* Monaco Container Wrapper: Strictly bounded to prevent horizontal flex layout crushing */}
      <div className="relative flex-1 w-full h-full min-w-0 min-h-0 overflow-hidden">
        <Editor
          height="100%"
          language={monacoLanguage}
          value={code}
          onChange={(val) => {
            if (editorRef.current && decorationsRef.current.length > 0) {
              decorationsRef.current = editorRef.current.deltaDecorations(decorationsRef.current, []);
            }
            onChange(val || '');
          }}
          onMount={handleEditorDidMount}
          options={{
            readOnly,
            minimap: { enabled: false },
            fontSize: typeof window !== 'undefined' && window.innerWidth < 768 ? 15 : 14,
            fontFamily: "'Fira Code', 'JetBrains Mono', 'Cascadia Code', monospace",
            fontLigatures: true,
            lineNumbers: 'on',
            roundedSelection: true,
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 4,
            insertSpaces: true,
            wordWrap: 'on',
            cursorBlinking: 'smooth',
            cursorSmoothCaretAnimation: 'on',
            smoothScrolling: true,
            renderWhitespace: 'selection',
            bracketPairColorization: { enabled: true },
            guides: { bracketPairs: true, indentation: true },
            parameterHints: { enabled: true },
            acceptSuggestionOnEnter: 'off',
            tabCompletion: 'on',
            acceptSuggestionOnCommitCharacter: false,
            autoClosingQuotes: 'never',
            autoClosingOvertype: 'always',
            autoSurround: 'never',
            quickSuggestions: { other: true, comments: false, strings: false },
            suggest: {
              showWords: true,
              showSnippets: true,
              showClasses: true,
              showFunctions: true,
              showVariables: true,
            },
            multiCursorModifier: 'alt',
            folding: true,
            formatOnPaste: true,
            padding: { top: 12, bottom: 12 },
          }}
        />
      </div>
    </div>
  </ContextMenuTrigger>

  <ContextMenuContent>
    <ContextMenuItem
      onClick={() => {
        if (onExplainWithAI) {
          const selection = editorRef.current?.getModel()?.getValueInRange(editorRef.current?.getSelection());
          onExplainWithAI(selection || code);
        }
      }}
      shortcut="Ctrl+Shift+E"
    >
      <Sparkles size={13} className="text-cyan-400" />
      <span>Explain Selection with AI</span>
    </ContextMenuItem>
    <ContextMenuItem
      onClick={() => {
        if (onExplainWithAI) {
          onExplainWithAI(`Please scan my code with Grammar Checker 💀: ${code}`);
        }
      }}
    >
      <span>💀</span>
      <span>Run Grammar Checker 💀</span>
    </ContextMenuItem>
    {onRun && (
      <ContextMenuItem onClick={onRun} shortcut="Ctrl+↵">
        <Play size={13} className="text-cyan-400" />
        <span>Run Program</span>
      </ContextMenuItem>
    )}
    <ContextMenuSeparator />
    {onOpenCommandPalette && (
      <ContextMenuItem onClick={onOpenCommandPalette} shortcut="Ctrl+K">
        <Command size={13} className="text-ide-muted" />
        <span>Command Palette...</span>
      </ContextMenuItem>
    )}
    {onSave && (
      <ContextMenuItem onClick={onSave} shortcut="Ctrl+S">
        <Save size={13} className="text-ide-muted" />
        <span>Save File</span>
      </ContextMenuItem>
    )}
  </ContextMenuContent>
</ContextMenu>
);
};
