import React, { useEffect, useRef, useState } from 'react';
import Editor, { Monaco, loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import { Sparkles, Zap, AlertTriangle, FolderDown } from 'lucide-react';
import { CompilerDiagnostic, AIBugReport, VariableChange, ProjectFile } from '../../types';
import { parseDropEvent } from '../../utils/fileSystem';

loader.config({ monaco });

interface CodeEditorProps {
  code: string;
  onChange: (value: string) => void;
  onSave?: () => void;
  onRun?: () => void;
  onFilesDropped?: (files: ProjectFile[]) => void;
  diagnostics: CompilerDiagnostic[];
  activeBugReport?: AIBugReport | null;
  activeLine?: number | null; // For step debugger or AST highlight
  activeVariableChanges?: VariableChange[];
  activeExplanation?: string;
  onExplainWithAI?: (errorText: string, line?: number) => void;
  readOnly?: boolean;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  code,
  onChange,
  onSave,
  onRun,
  onFilesDropped,
  diagnostics,
  activeBugReport,
  activeLine,
  activeVariableChanges,
  activeExplanation,
  onExplainWithAI,
  readOnly = false,
}) => {
  const monacoRef = useRef<Monaco | null>(null);
  const editorRef = useRef<any>(null);
  const decorationsRef = useRef<string[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounterRef = useRef(0);

  const firstError = diagnostics.find((d) => d.severity === 'error');

  const handleEditorDidMount = (editor: any, m: Monaco) => {
    editorRef.current = editor;
    monacoRef.current = m;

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
      ],
      colors: {
        'editor.background': '#090d16',
        'editor.foreground': '#c9d1d9',
        'editor.lineHighlightBackground': '#111726',
        'editorCursor.foreground': '#58a6ff',
        'editorWhitespace.foreground': '#21262d',
        'editorIndentGuide.background': '#161e31',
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

    // Hotkeys: Ctrl+S to save, Ctrl+Enter to run
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => {
      if (onSave) onSave();
    });

    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => {
      if (onRun) onRun();
    });
  };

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
          fontSize: isMobile ? 16 : 14,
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
      startLineNumber: d.line,
      startColumn: d.column || 1,
      endLineNumber: d.endLine || d.line,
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
          hoverMessage: {
            value: `**AI Doctor**: ${activeBugReport.title}\n\n${activeBugReport.explanation}`,
          },
        },
      });
      editor.revealLineInCenter(activeBugReport.lineStart);
    }

    decorationsRef.current = editor.deltaDecorations(decorationsRef.current, newDecorations);
  }, [activeLine, activeBugReport]);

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
    <div
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className="relative w-full h-full overflow-hidden bg-ide-bg flex flex-col"
    >
      {/* Drag & Drop Glowing Glass Overlay */}
      {isDraggingOver && (
        <div className="absolute inset-3 z-50 rounded-2xl border-2 border-dashed border-cyan-400 bg-[#090d16]/95 backdrop-blur-md flex flex-col items-center justify-center gap-3 text-cyan-200 pointer-events-none shadow-[0_0_50px_rgba(6,182,212,0.4)] animate-in fade-in zoom-in-95 duration-150">
          <div className="w-14 h-14 rounded-2xl bg-cyan-500/20 border border-cyan-400/50 flex items-center justify-center text-cyan-300 shadow-[0_0_20px_rgba(6,182,212,0.4)] animate-bounce">
            <FolderDown size={28} />
          </div>
          <div className="text-center px-4">
            <span className="text-sm font-bold text-white block">Drop C/C++ Files or Folder to Open</span>
            <span className="text-xs text-cyan-300/80 font-mono mt-1 block">
              Supports .cpp, .h, .hpp, .c, .txt, .json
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
              Line {firstError.line}: {firstError.message}
            </span>
          </div>
          <button
            onClick={() => onExplainWithAI(firstError.message, firstError.line)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-cyan-600 hover:from-purple-500 hover:to-cyan-500 text-white font-semibold text-xs transition shadow-md shadow-purple-950/40 active:scale-95 flex-shrink-0 min-h-[36px]"
          >
            <Sparkles size={12} className="text-cyan-300" />
            <span>Explain &amp; Fix with AI</span>
          </button>
        </div>
      )}

      <Editor
        height="100%"
        defaultLanguage="cpp"
        language="cpp"
        value={code}
        onChange={(val) => onChange(val || '')}
        onMount={handleEditorDidMount}
        options={{
          readOnly,
          minimap: { enabled: false },
          fontSize: typeof window !== 'undefined' && window.innerWidth < 768 ? 16 : 14,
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
          renderWhitespace: 'selection',
          padding: { top: 12, bottom: 12 },
        }}
      />
    </div>
  );
};
