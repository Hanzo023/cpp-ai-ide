import React, { useEffect, useRef } from 'react';
import Editor, { Monaco, loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import { CompilerDiagnostic, AIBugReport } from '../../types';

loader.config({ monaco });

interface CodeEditorProps {
  code: string;
  onChange: (value: string) => void;
  onSave?: () => void;
  onRun?: () => void;
  diagnostics: CompilerDiagnostic[];
  activeBugReport?: AIBugReport | null;
  activeLine?: number | null; // For step debugger or AST highlight
  readOnly?: boolean;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  code,
  onChange,
  onSave,
  onRun,
  diagnostics,
  activeBugReport,
  activeLine,
  readOnly = false,
}) => {
  const monacoRef = useRef<Monaco | null>(null);
  const editorRef = useRef<any>(null);
  const decorationsRef = useRef<string[]>([]);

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

    m.editor.setTheme('nbl-dark');

    // Hotkeys: Ctrl+S to save, Ctrl+Enter to run
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => {
      if (onSave) onSave();
    });

    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => {
      if (onRun) onRun();
    });
  };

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
          className: 'bg-ide-accent/20 border-l-4 border-ide-accent',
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

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#090d16] flex flex-col">
      <Editor
        height="100%"
        defaultLanguage="cpp"
        language="cpp"
        value={code}
        onChange={(val) => onChange(val || '')}
        onMount={handleEditorDidMount}
        options={{
          readOnly,
          minimap: { enabled: true, maxColumn: 80, scale: 0.75 },
          fontSize: 14,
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
