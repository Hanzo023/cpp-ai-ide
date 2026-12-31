import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DiffEditor, Editor, loader, type OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import {
  ArrowRightLeft,
  Check,
  Keyboard,
  Plus,
  Wrench,
  X,
} from 'lucide-react';
import { DEFAULT_GEMINI_FAST_MODEL } from '@shared/geminiModels';
import { getLanguageDefinition, getMonacoLanguageId } from '@shared/languages';
import type {
  CompilerDiagnostic,
  EditorSelectionRange,
  ForeignSyntaxDiagnostic,
  ProposedPatch,
  SupportedLanguageId,
  WorkspaceFile,
} from '@shared/types';
import { ApiHttpError, requestInlinePrediction } from '@/services/apiClient';
import { registerCppIntellisenseProvider } from '@/services/cppIntellisense';
import { PredictionCache, registerHybridPredictionProvider } from '@/services/hybridPrediction';
import { getActiveApiKey } from '@/storage/cryptoVault';
import type { EditorJumpTarget, MonacoThemeName } from '@/types/workbench';

// Configure self-hosted Monaco workers once so CSP blocks zero external CDN fetches
const globalWithMonaco = globalThis as typeof globalThis & {
  MonacoEnvironment?: {
    getWorker: (_workerId: string, label: string) => Worker;
  };
  __cppAiMonacoConfigured?: boolean;
};

if (!globalWithMonaco.__cppAiMonacoConfigured) {
  globalWithMonaco.MonacoEnvironment = {
    getWorker(_workerId: string, label: string): Worker {
      if (label === 'json') return new jsonWorker();
      if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
      if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
      if (label === 'typescript' || label === 'javascript') return new tsWorker();
      return new editorWorker();
    },
  };
  loader.config({ monaco });
  globalWithMonaco.__cppAiMonacoConfigured = true;
}

let themesDefined = false;
function ensureMonacoThemes(monacoApi: typeof monaco) {
  if (themesDefined) return;
  themesDefined = true;

  monacoApi.editor.defineTheme('workbench-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '96A3B5', fontStyle: 'italic' },
      { token: 'keyword', foreground: '4EB6C2' },
      { token: 'string', foreground: '5AC47D' },
      { token: 'number', foreground: 'E8B24B' },
      { token: 'type', foreground: '76B9E8' },
    ],
    colors: {
      'editor.background': '#0F1216',
      'editor.foreground': '#E6EBF2',
      'editor.lineHighlightBackground': '#161B22',
      'editorLineNumber.foreground': '#6B7A8E',
      'editorLineNumber.activeForeground': '#E6EBF2',
      'editor.selectionBackground': '#4EB6C233',
      'editor.inactiveSelectionBackground': '#4EB6C21A',
      'editorCursor.foreground': '#4EB6C2',
      'editorGutter.background': '#0F1216',
      'editorIndentGuide.background1': '#2C3542',
      'editorIndentGuide.activeBackground1': '#6B7A8E',
      'editorRuler.foreground': '#2C3542',
      'editorBracketMatch.background': '#4EB6C224',
      'editorBracketMatch.border': '#4EB6C288',
      'editorWidget.background': '#1F2630',
      'editorWidget.border': '#2C3542',
      'editorSuggestWidget.background': '#1F2630',
      'editorSuggestWidget.border': '#2C3542',
      'editorSuggestWidget.selectedBackground': '#2C3542',
      'scrollbarSlider.background': '#6B7A8E40',
      'scrollbarSlider.hoverBackground': '#96A3B566',
      'diffEditor.insertedTextBackground': '#5AC47D1F',
      'diffEditor.insertedLineBackground': '#5AC47D1F',
      'diffEditor.removedTextBackground': '#F280761F',
      'diffEditor.removedLineBackground': '#F280761F',
      'diffEditorGutter.insertedLineBackground': '#5AC47D33',
      'diffEditorGutter.removedLineBackground': '#F2807633',
    },
  });

  monacoApi.editor.defineTheme('workbench-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '525D6D', fontStyle: 'italic' },
      { token: 'keyword', foreground: '0B5269' },
      { token: 'string', foreground: '1B663E' },
      { token: 'number', foreground: '9E3F13' },
      { token: 'type', foreground: '5A3E85' },
    ],
    colors: {
      'editor.background': '#FFFFFF',
      'editor.foreground': '#14181F',
      'editor.lineHighlightBackground': '#EEF1F4',
      'editorLineNumber.foreground': '#788392',
      'editorLineNumber.activeForeground': '#14181F',
      'editor.selectionBackground': '#0E5A6424',
      'editor.inactiveSelectionBackground': '#0E5A6414',
      'editorCursor.foreground': '#0E5A64',
      'editorGutter.background': '#EEF1F4',
      'editorIndentGuide.background1': '#D1D7E0',
      'editorIndentGuide.activeBackground1': '#788392',
      'editorRuler.foreground': '#D1D7E0',
      'editorBracketMatch.background': '#0E5A641A',
      'editorBracketMatch.border': '#0E5A6466',
      'editorWidget.background': '#FFFFFF',
      'editorWidget.border': '#D1D7E0',
      'editorSuggestWidget.background': '#FFFFFF',
      'editorSuggestWidget.border': '#D1D7E0',
      'editorSuggestWidget.selectedBackground': '#E4E8EE',
      'diffEditor.insertedTextBackground': '#1665341A',
      'diffEditor.insertedLineBackground': '#E8F3EC',
      'diffEditor.removedTextBackground': '#B423181A',
      'diffEditor.removedLineBackground': '#FBEAE8',
    },
  });
}

export interface DiffPreviewState {
  messageId: string;
  patch: ProposedPatch;
  originalContent: string;
  modifiedContent: string;
}

export interface CodeEditorHandle {
  applyPatchContent: (updatedContent: string, startLine?: number, endLine?: number) => boolean;
  insertAtCursor: (text: string) => void;
  focus: () => void;
}

interface CodeEditorProps {
  files: WorkspaceFile[];
  openTabIds: string[];
  activeFile: WorkspaceFile | null;
  monacoTheme: MonacoThemeName;
  fontSize: number;
  diagnostics: CompilerDiagnostic[];
  foreignDiagnostics: ForeignSyntaxDiagnostic[];
  geminiModel?: string;
  serverHasGeminiKey?: boolean;
  useServerEnvKey?: boolean;
  onAdminKeyLocked?: () => void;
  activeDebugLine: number | null;
  highlightedSourceLine: number | null;
  breakpoints: number[];
  jumpTarget: EditorJumpTarget | null;
  diffPreview: DiffPreviewState | null;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onCreateNewTab: () => void;
  onChangeContent: (fileId: string, content: string) => void;
  onCursorChange: (line: number, selection?: EditorSelectionRange) => void;
  onToggleBreakpoint: (line: number) => void;
  onSwitchLanguage: (lang: SupportedLanguageId) => void;
  onConvertWithAi: (fromLang: SupportedLanguageId, toLang: SupportedLanguageId) => void;
  onAcceptDiffPreview: (messageId: string, patchId: string) => void;
  onRejectDiffPreview: (messageId: string, patchId: string) => void;
  onCloseDiffPreview: () => void;
}

function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function findBestMatchingFile(
  rawPath: string,
  allFiles: WorkspaceFile[]
): WorkspaceFile | null {
  const normRaw = normalizeRelPath(rawPath);
  if (!normRaw) return null;

  const exactPath = allFiles.find((f) => normalizeRelPath(f.path || f.name) === normRaw);
  if (exactPath) return exactPath;

  const suffixMatches = allFiles
    .filter((f) => {
      const fp = normalizeRelPath(f.path || f.name);
      return fp.length > 0 && normRaw.endsWith(`/${fp}`);
    })
    .sort(
      (a, b) =>
        normalizeRelPath(b.path || b.name).length - normalizeRelPath(a.path || a.name).length
    );
  if (suffixMatches.length > 0) return suffixMatches[0];

  if (!normRaw.includes('/')) {
    const baseMatches = allFiles.filter((f) => f.name === normRaw);
    if (baseMatches.length === 1) return baseMatches[0];
  }

  return null;
}

const MOBILE_SYMBOL_KEYS: Array<{ label: string; insert: string }> = [
  { label: 'Tab', insert: '    ' },
  { label: '{', insert: '{' },
  { label: '}', insert: '}' },
  { label: '(', insert: '(' },
  { label: ')', insert: ')' },
  { label: ';', insert: ';' },
  { label: '<', insert: '<' },
  { label: '>', insert: '>' },
  { label: '*', insert: '*' },
  { label: '&', insert: '&' },
  { label: '//', insert: '// ' },
];

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  {
    files,
    openTabIds,
    activeFile,
    monacoTheme,
    fontSize,
    diagnostics,
    foreignDiagnostics,
    geminiModel = DEFAULT_GEMINI_FAST_MODEL,
    serverHasGeminiKey = false,
    useServerEnvKey = false,
    onAdminKeyLocked,
    activeDebugLine,
    highlightedSourceLine,
    breakpoints,
    jumpTarget,
    diffPreview,
    onSelectTab,
    onCloseTab,
    onCreateNewTab,
    onChangeContent,
    onCursorChange,
    onToggleBreakpoint,
    onSwitchLanguage,
    onConvertWithAi,
    onAcceptDiffPreview,
    onRejectDiffPreview,
    onCloseDiffPreview,
  },
  ref
) {
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monaco | null>(null);
  const providerDisposablesRef = useRef<monaco.IDisposable[]>([]);
  const editorDisposablesRef = useRef<monaco.IDisposable[]>([]);
  const predictionCacheRef = useRef<PredictionCache>(new PredictionCache());
  const predictionCtxRef = useRef({
    files,
    activeFile,
    diagnostics,
    geminiModel,
    serverHasGeminiKey,
    useServerEnvKey,
    onAdminKeyLocked,
  });
  predictionCtxRef.current = {
    files,
    activeFile,
    diagnostics,
    geminiModel,
    serverHasGeminiKey,
    useServerEnvKey,
    onAdminKeyLocked,
  };
  const filesRef = useRef(files);
  filesRef.current = files;
  const activeFileRef = useRef(activeFile);
  activeFileRef.current = activeFile;
  const onCursorChangeRef = useRef(onCursorChange);
  onCursorChangeRef.current = onCursorChange;
  const onToggleBreakpointRef = useRef(onToggleBreakpoint);
  onToggleBreakpointRef.current = onToggleBreakpoint;
  const pendingJumpRef = useRef<EditorJumpTarget | null>(null);
  const lastAppliedJumpNonceRef = useRef<number | null>(null);

  const tryApplyPendingJump = useCallback(() => {
    const pending = pendingJumpRef.current;
    const editor = editorRef.current;
    const monacoApi = monacoRef.current;
    const active = activeFileRef.current;
    if (!pending || !editor || !monacoApi || !active) return;

    const model = editor.getModel();
    if (!model) return;

    if (pending.fileName) {
      const target = findBestMatchingFile(pending.fileName, filesRef.current);
      if (target && target.id !== active.id) {
        return;
      }
      if (!target) {
        const normTarget = normalizeRelPath(pending.fileName);
        const normActive = normalizeRelPath(active.path || active.name);
        if (normTarget !== normActive && !normTarget.endsWith(`/${normActive}`)) {
          return;
        }
      }
    }

    const expectedUri = monacoApi.Uri.parse(active.path || active.name).toString();
    if (model.uri.toString() !== expectedUri) {
      return;
    }

    const line = Math.max(1, pending.line);
    const col = Math.max(1, pending.column ?? 1);
    pendingJumpRef.current = null;
    lastAppliedJumpNonceRef.current = pending.nonce;
    editor.revealLineInCenter(line);
    editor.setPosition({ lineNumber: line, column: col });
    editor.focus();
  }, []);

  const filePathsKey = useMemo(
    () => files.map((f) => `${f.id}:${f.path || f.name}`).join('\n'),
    [files]
  );
  const foreignDecoIdsRef = useRef<string[]>([]);
  const errorDecoIdsRef = useRef<string[]>([]);
  const debugDecoIdsRef = useRef<string[]>([]);
  const breakpointDecoIdsRef = useRef<string[]>([]);
  const asmDecoIdsRef = useRef<string[]>([]);
  const tabBarRef = useRef<HTMLDivElement | null>(null);
  const activeTabRef = useRef<HTMLDivElement | null>(null);
  const [showSymbolBar, setShowSymbolBar] = useState<boolean>(() => {
    try {
      const saved =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem('cpp_studio_mobile_symbol_bar')
          : null;
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1280 : false
  );

  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('cpp_studio_mobile_symbol_bar', showSymbolBar ? '1' : '0');
      }
    } catch {
      // Ignore storage restrictions
    }
  }, [showSymbolBar]);

  useEffect(() => {
    const onResize = () => {
      setIsMobileViewport(window.innerWidth < 768);
      setIsCompactViewport(window.innerWidth < 1280);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    return () => {
      for (const disp of editorDisposablesRef.current) {
        disp.dispose();
      }
      editorDisposablesRef.current = [];
      for (const disp of providerDisposablesRef.current) {
        disp.dispose();
      }
      providerDisposablesRef.current = [];
    };
  }, []);

  // Dispose temporary DiffEditor models after the DiffEditor unmounts
  useEffect(() => {
    if (!diffPreview) return;
    const origPath = `diff-orig://${diffPreview.patch.id}`;
    const modPath = `diff-mod://${diffPreview.patch.id}`;
    return () => {
      const monacoApi = monacoRef.current;
      if (!monacoApi) return;
      queueMicrotask(() => {
        monacoApi.editor.getModel(monacoApi.Uri.parse(origPath))?.dispose();
        monacoApi.editor.getModel(monacoApi.Uri.parse(modPath))?.dispose();
      });
    };
  }, [diffPreview?.patch.id]);

  // Dispose stale cached file models when files are deleted or renamed
  useEffect(() => {
    const monacoApi = monacoRef.current;
    if (!monacoApi) return;
    const activeUri = editorRef.current?.getModel()?.uri.toString();
    const validUris = new Set(
      files.map((f) => monacoApi.Uri.parse(f.path || f.name).toString())
    );
    for (const model of monacoApi.editor.getModels()) {
      const uriStr = model.uri.toString();
      if (model.uri.scheme === 'diff-orig' || model.uri.scheme === 'diff-mod') continue;
      if (uriStr !== activeUri && !validUris.has(uriStr)) {
        model.dispose();
      }
    }
  }, [files]);

  const openTabs = useMemo(() => {
    const map = new Map(files.map((f) => [f.id, f]));
    return openTabIds.map((id) => map.get(id)).filter((f): f is WorkspaceFile => Boolean(f));
  }, [files, openTabIds]);

  // Reveal the active tab inside the horizontal tab bar without scrolling outer containers
  useEffect(() => {
    const container = tabBarRef.current;
    const tabEl = activeTabRef.current;
    if (!container || !tabEl) return;

    const containerRect = container.getBoundingClientRect();
    const tabRect = tabEl.getBoundingClientRect();
    if (tabRect.left < containerRect.left) {
      container.scrollLeft -= containerRect.left - tabRect.left;
    } else if (tabRect.right > containerRect.right) {
      container.scrollLeft += tabRect.right - containerRect.right;
    }
  }, [activeFile?.id, activeFile?.path, openTabs.length]);

  // Translate vertical mouse wheel scrolling into horizontal scrolling on the tab bar
  useEffect(() => {
    const el = tabBarRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (el.scrollWidth <= el.clientWidth) return;
      if (e.deltaY === 0 || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;

      let deltaY = e.deltaY;
      if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) {
        deltaY *= 16;
      } else if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
        deltaY *= el.clientWidth;
      }

      el.scrollLeft += deltaY;
      e.preventDefault();
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const monacoLang = activeFile ? getMonacoLanguageId(activeFile.language) : 'plaintext';

  useImperativeHandle(
    ref,
    () => ({
      applyPatchContent(updatedContent: string, startLine?: number): boolean {
        const editor = editorRef.current;
        const model = editor?.getModel();
        if (!editor || !model) return false;
        const fullRange = model.getFullModelRange();
        editor.pushUndoStop();
        editor.executeEdits('ai-patch', [
          {
            range: fullRange,
            text: updatedContent,
            forceMoveMarkers: true,
          },
        ]);
        editor.pushUndoStop();
        if (startLine && startLine > 0) {
          editor.revealLineInCenter(startLine);
          editor.setPosition({ lineNumber: startLine, column: 1 });
        }
        return true;
      },
      insertAtCursor(text: string) {
        const editor = editorRef.current;
        if (!editor) return;
        const selection = editor.getSelection();
        if (!selection) return;
        editor.executeEdits('workbench-insert', [
          {
            range: selection,
            text,
            forceMoveMarkers: true,
          },
        ]);
        editor.focus();
      },
      focus() {
        editorRef.current?.focus();
      },
    }),
    []
  );

  const handleMount: OnMount = (editor, monacoInstance) => {
    editorRef.current = editor;
    monacoRef.current = monacoInstance;
    ensureMonacoThemes(monacoInstance);
    monacoInstance.editor.setTheme(monacoTheme);

    // Dispose any previously registered providers before re-registering
    for (const disp of providerDisposablesRef.current) {
      disp.dispose();
    }
    providerDisposablesRef.current = [
      registerCppIntellisenseProvider(monacoInstance, () => ({
        files: predictionCtxRef.current.files,
        activeFile: predictionCtxRef.current.activeFile,
        diagnostics: predictionCtxRef.current.diagnostics,
      })),
      registerHybridPredictionProvider(
        monacoInstance,
        () => ({
          files: predictionCtxRef.current.files,
          activeFile: predictionCtxRef.current.activeFile,
          diagnostics: predictionCtxRef.current.diagnostics,
          model: predictionCtxRef.current.geminiModel,
          serverHasGeminiKey: predictionCtxRef.current.serverHasGeminiKey,
          getApiKey: async () =>
            predictionCtxRef.current.useServerEnvKey ? null : getActiveApiKey('gemini'),
          requestPrediction: async (payload, apiKey, signal) => {
            try {
              return await requestInlinePrediction(payload, apiKey, signal);
            } catch (err) {
              if (err instanceof ApiHttpError && err.code === 'ADMIN_KEY_LOCKED') {
                predictionCtxRef.current.onAdminKeyLocked?.();
              }
              throw err;
            }
          },
        }),
        predictionCacheRef.current
      ),
    ];

    // Ensure Tab accepts ghost text cleanly (even for indented/multi-line suggestions) while preserving normal Tab indentation
    editor.addCommand(
      monacoInstance.KeyCode.Tab,
      () => {
        editor.trigger('inline-suggest', 'editor.action.inlineSuggest.commit', undefined);
      },
      'inlineSuggestionVisible && !editorTabMovesFocus && !suggestWidgetVisible && !inSnippetMode'
    );

    editor.addCommand(
      monacoInstance.KeyCode.Escape,
      () => {
        editor.trigger('inline-suggest', 'editor.action.inlineSuggest.hide', undefined);
      },
      'inlineSuggestionVisible'
    );

    for (const disp of editorDisposablesRef.current) {
      disp.dispose();
    }
    editorDisposablesRef.current = [
      editor.onDidChangeCursorSelection((e) => {
        const sel = e.selection;
        const hasRange =
          sel.startLineNumber !== sel.endLineNumber || sel.startColumn !== sel.endColumn;
        onCursorChangeRef.current(
          sel.positionLineNumber,
          hasRange
            ? {
                startLine: sel.startLineNumber,
                startColumn: sel.startColumn,
                endLine: sel.endLineNumber,
                endColumn: sel.endColumn,
              }
            : undefined
        );
      }),
      editor.onMouseDown((e) => {
        const targetType = e.target.type;
        if (
          targetType === monacoInstance.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
          targetType === monacoInstance.editor.MouseTargetType.GUTTER_LINE_NUMBERS
        ) {
          const line = e.target.position?.lineNumber;
          if (line) onToggleBreakpointRef.current(line);
        }
      }),
      editor.onDidChangeModel(() => {
        // Run after @monaco-editor/react completes restoreViewState() for the new model
        queueMicrotask(() => {
          tryApplyPendingJump();
        });
      }),
    ];

    // Re-measure glyph advances once self-hosted webfonts finish loading so cursors/selections align.
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        monacoInstance.editor.remeasureFonts();
        editor.layout();
      });
    }

    tryApplyPendingJump();
  };

  // Sync theme live
  useEffect(() => {
    if (monacoRef.current) {
      ensureMonacoThemes(monacoRef.current);
      monacoRef.current.editor.setTheme(monacoTheme);
    }
  }, [monacoTheme]);

  // Sync SARIF / CompilerDiagnostic markers
  useEffect(() => {
    const monacoApi = monacoRef.current;
    const model = editorRef.current?.getModel();
    if (!monacoApi || !model) return;

    const activeId = activeFile?.id;
    const activePath = activeFile?.path || activeFile?.name;
    const relevant = diagnostics.filter((d) => {
      if (!d.fileName || !activeId) return true;
      const matched = findBestMatchingFile(d.fileName, filesRef.current);
      if (matched) return matched.id === activeId;
      return normalizeRelPath(d.fileName) === normalizeRelPath(activePath || '');
    });

    const markers: monaco.editor.IMarkerData[] = relevant.map((d) => ({
      severity:
        d.severity === 'error'
          ? monacoApi.MarkerSeverity.Error
          : d.severity === 'warning'
            ? monacoApi.MarkerSeverity.Warning
            : d.severity === 'info'
              ? monacoApi.MarkerSeverity.Info
              : monacoApi.MarkerSeverity.Hint,
      message: d.ruleId ? `[${d.ruleId}] ${d.message}` : d.message,
      startLineNumber: Math.max(1, d.line),
      startColumn: Math.max(1, d.column || 1),
      endLineNumber: Math.max(1, d.endLine ?? d.line),
      endColumn: Math.max(2, d.endColumn ?? (d.column || 1) + 4),
      source: d.source ?? 'compiler',
    }));

    monacoApi.editor.setModelMarkers(model, 'workbench-compiler', markers);

    const editor = editorRef.current;
    if (!editor) return;

    const errorsByLine = new Map<number, string[]>();
    for (const d of relevant) {
      if (d.severity !== 'error') continue;
      const lineNum = Math.max(1, d.line);
      const list = errorsByLine.get(lineNum) ?? [];
      list.push(d.ruleId ? `[${d.ruleId}] ${d.message}` : d.message);
      errorsByLine.set(lineNum, list);
    }

    const errorDecos: monaco.editor.IModelDeltaDecoration[] = Array.from(
      errorsByLine.entries()
    ).map(([lineNum, messages]) => ({
      range: new monacoApi.Range(lineNum, 1, lineNum, 1),
      options: {
        isWholeLine: true,
        className: 'diag-error-line',
        glyphMarginClassName: 'diag-error-glyph',
        glyphMarginHoverMessage: {
          value: `**Error (Line ${lineNum})**\n\n${messages.map((m) => `- ${m}`).join('\n')}`,
        },
        overviewRuler: {
          color: '#ef4444',
          position: monacoApi.editor.OverviewRulerLane.Right,
        },
      },
    }));

    errorDecoIdsRef.current = editor.deltaDecorations(errorDecoIdsRef.current, errorDecos);
  }, [diagnostics, activeFile?.id, activeFile?.name, activeFile?.path, filePathsKey]);

  // Sync Violet Foreign Syntax decorations
  useEffect(() => {
    const editor = editorRef.current;
    const monacoApi = monacoRef.current;
    if (!editor || !monacoApi) return;

    const rulerColor = monacoTheme === 'workbench-dark' ? '#a855f7' : '#9333ea';
    const nextDecorations: monaco.editor.IModelDeltaDecoration[] = foreignDiagnostics.map(
      (diag) => {
        const targetLang = getLanguageDefinition(diag.detectedLanguage);
        return {
          range: new monacoApi.Range(
            Math.max(1, diag.line),
            Math.max(1, diag.column),
            Math.max(1, diag.line),
            Math.max(diag.column + 1, diag.endColumn)
          ),
          options: {
            inlineClassName: 'diag-foreign-wavy',
            className: 'diag-foreign-line',
            overviewRuler: {
              color: rulerColor,
              position: monacoApi.editor.OverviewRulerLane.Right,
            },
            hoverMessage: {
              value: `**Foreign Syntax (${targetLang.name})**: ${diag.message}\n\nConstruct: \`${diag.matchedConstruct}\``,
            },
          },
        };
      }
    );

    foreignDecoIdsRef.current = editor.deltaDecorations(
      foreignDecoIdsRef.current,
      nextDecorations
    );
  }, [foreignDiagnostics, monacoTheme, activeFile?.id]);

  // Sync Active Debug Line decoration
  useEffect(() => {
    const editor = editorRef.current;
    const monacoApi = monacoRef.current;
    if (!editor || !monacoApi) return;

    const decos: monaco.editor.IModelDeltaDecoration[] =
      activeDebugLine && activeDebugLine > 0
        ? [
            {
              range: new monacoApi.Range(activeDebugLine, 1, activeDebugLine, 1),
              options: {
                isWholeLine: true,
                className: 'debug-active-line',
                linesDecorationsClassName: 'debug-active-gutter',
              },
            },
          ]
        : [];

    debugDecoIdsRef.current = editor.deltaDecorations(debugDecoIdsRef.current, decos);
    if (activeDebugLine && activeDebugLine > 0) {
      editor.revealLineInCenterIfOutsideViewport(activeDebugLine);
    }
  }, [activeDebugLine]);

  // Sync Assembly Source Hover Line decoration
  useEffect(() => {
    const editor = editorRef.current;
    const monacoApi = monacoRef.current;
    if (!editor || !monacoApi) return;

    const decos: monaco.editor.IModelDeltaDecoration[] =
      highlightedSourceLine && highlightedSourceLine > 0
        ? [
            {
              range: new monacoApi.Range(highlightedSourceLine, 1, highlightedSourceLine, 1),
              options: {
                isWholeLine: true,
                className: 'asm-highlight-line',
              },
            },
          ]
        : [];

    asmDecoIdsRef.current = editor.deltaDecorations(asmDecoIdsRef.current, decos);
  }, [highlightedSourceLine]);

  // Sync Breakpoints
  useEffect(() => {
    const editor = editorRef.current;
    const monacoApi = monacoRef.current;
    if (!editor || !monacoApi) return;

    const decos: monaco.editor.IModelDeltaDecoration[] = breakpoints.map((line) => ({
      range: new monacoApi.Range(line, 1, line, 1),
      options: {
        isWholeLine: false,
        glyphMarginClassName: 'debug-breakpoint-glyph',
        glyphMarginHoverMessage: {
          value: '**Breakpoint** — click gutter to remove',
        },
      },
    }));

    breakpointDecoIdsRef.current = editor.deltaDecorations(breakpointDecoIdsRef.current, decos);
  }, [breakpoints, activeFile?.id]);

  // Handle Jump Targets (Problems row / ASM click / cross-file debug jumps)
  useEffect(() => {
    if (!jumpTarget) return;
    if (jumpTarget.nonce !== lastAppliedJumpNonceRef.current) {
      pendingJumpRef.current = jumpTarget;
    }
    tryApplyPendingJump();
  }, [jumpTarget, activeFile?.id, activeFile?.path, tryApplyPendingJump]);

  const hasErrorDiagnostics = useMemo(() => {
    const activeId = activeFile?.id;
    const activePath = activeFile?.path || activeFile?.name;
    return diagnostics.some((d) => {
      if (d.severity !== 'error') return false;
      if (!d.fileName || !activeId) return true;
      const matched = findBestMatchingFile(d.fileName, files);
      if (matched) return matched.id === activeId;
      return normalizeRelPath(d.fileName) === normalizeRelPath(activePath || '');
    });
  }, [diagnostics, activeFile?.id, activeFile?.name, activeFile?.path, files]);

  const primaryForeign = foreignDiagnostics[0] ?? null;
  const primaryForeignTarget = primaryForeign
    ? getLanguageDefinition(primaryForeign.detectedLanguage)
    : null;

  return (
    <div
      data-testid="code-editor-pane"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col rounded-none border border-[rgba(15,23,42,0.10)] bg-[#e3e8f0] shadow-[inset_0_1px_0_rgba(255,255,255,0.40)] dark:border-[rgba(210,232,255,0.14)] dark:bg-[#0b1220] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
    >
      {/* Recessed Translucent Tab Strip (44px mobile / 34px desktop) */}
      <div className="flex h-11 md:h-[34px] shrink-0 items-center justify-between border-b border-[rgba(15,23,42,0.10)] bg-[rgba(214,222,234,0.82)] shadow-[inset_0_1px_0_rgba(255,255,255,0.36)] dark:border-[rgba(210,232,255,0.12)] dark:bg-[rgba(16,23,34,0.72)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
        <div
          ref={tabBarRef}
          data-testid="editor-tabs"
          className="no-scrollbar flex h-full min-w-0 flex-1 items-center gap-0 md:gap-1 overflow-x-auto md:px-1.5"
        >
          {openTabs.map((tab) => {
            const active = activeFile?.id === tab.id;
            return (
              <div
                key={tab.id}
                ref={active ? activeTabRef : undefined}
                data-testid={`editor-tab-${tab.name}`}
                className={`group relative flex h-11 md:h-[26px] max-w-[220px] md:max-w-[188px] shrink-0 items-center gap-1 md:rounded-[6px] pl-2.5 pr-1 md:pr-1.5 text-xs transition-colors ${
                  active
                    ? 'border-r border-[rgba(15,23,42,0.10)] bg-[rgba(235,240,247,0.88)] text-[#1e293b] shadow-[0_1px_2px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.45)] md:border md:border-[rgba(15,23,42,0.12)] dark:border-r-[rgba(210,232,255,0.14)] dark:bg-[#132038] dark:text-[#eef4fb] dark:shadow-[0_1px_4px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(226,240,255,0.18)] md:dark:border-[#38bdf8]/30'
                    : 'bg-transparent text-[#475569] hover:bg-[#c8d2e0]/65 hover:text-[#1e293b] md:border md:border-transparent dark:text-[#7e95b5] dark:hover:bg-[#1a2942]/65 dark:hover:text-[#dce8f4]'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-1.5 bottom-0 h-[2px] rounded-t-full bg-[#0369a1] dark:bg-[#38bdf8] dark:shadow-[0_0_8px_rgba(56,189,248,0.55)]"
                  />
                )}
                <button
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className="flex min-h-[44px] md:min-h-0 min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span className="truncate font-mono text-xs">{tab.name}</span>
                  {tab.isDirty && (
                    <span
                      title="Unsaved changes"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-warning)]"
                    />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Close ${tab.name}`}
                  data-testid={`close-tab-${tab.name}`}
                  onClick={() => onCloseTab(tab.id)}
                  className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-4 md:w-4 shrink-0 items-center justify-center rounded text-[#5c6b80] transition-colors hover:bg-[#c3cddc]/80 hover:text-[#1e293b] dark:text-[#6f86a8] dark:hover:bg-[#233657] dark:hover:text-[#eef4fb]"
                >
                  <X className="h-3 w-3" strokeWidth={1.75} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            title="New File"
            aria-label="New tab file"
            onClick={onCreateNewTab}
            className="inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 shrink-0 items-center justify-center md:rounded-[6px] border border-transparent text-[#5c6b80] transition-colors hover:border-[rgba(15,23,42,0.12)] hover:bg-[#c8d2e0]/65 hover:text-[#1e293b] dark:text-[#6f86a8] dark:hover:border-[#d2e8ff]/15 dark:hover:bg-[#1a2942]/80 dark:hover:text-[#dce8f4]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </div>

        <button
          type="button"
          title="Toggle Symbol Quick-Keys Bar"
          aria-label="Toggle Symbol Quick-Keys"
          onClick={() => setShowSymbolBar((prev) => !prev)}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center border-l border-[rgba(15,23,42,0.10)] text-[#475569] hover:bg-[#c8d2e0]/65 dark:border-[rgba(210,232,255,0.12)] dark:text-[#9cb1ce] dark:hover:bg-[#1a2942]/65 md:hidden"
        >
          <Keyboard className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {/* Non-Occluding Foreign Syntax Inline Strip */}
      {primaryForeign && primaryForeignTarget && !diffPreview && (
        <div
          data-testid="foreign-syntax-banner"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--diag-foreign-bg)] px-3 py-1.5 text-xs"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 rounded border border-[var(--diag-foreign)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--diag-foreign)]">
              Foreign Syntax
            </span>
            <span className="truncate text-[var(--text-primary)]">
              {primaryForeign.message} (L{primaryForeign.line})
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="banner-switch-language-btn"
              onClick={() => onSwitchLanguage(primaryForeign.detectedLanguage)}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded bg-[var(--diag-foreign)] px-2 text-[12px] font-medium text-[var(--accent-fg)] hover:opacity-90"
            >
              <ArrowRightLeft className="h-3 w-3" />
              <span>Switch to {primaryForeignTarget.name}</span>
            </button>
            <button
              type="button"
              data-testid="banner-convert-ai-btn"
              onClick={() =>
                onConvertWithAi(primaryForeign.detectedLanguage, primaryForeign.selectedLanguage)
              }
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Wrench className="h-3 w-3 text-[var(--accent)]" />
              <span>Convert with AI</span>
            </button>
          </div>
        </div>
      )}

      {/* Diff Preview Top Bar */}
      {diffPreview && (
        <div
          data-testid="diff-editor-banner"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[rgba(15,23,42,0.10)] bg-[#d9e0ea] px-3 py-1.5 text-xs dark:border-[rgba(210,232,255,0.12)] dark:bg-[#0e1726]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="rounded bg-[var(--bg-active-row)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent)]">
              Diff Preview
            </span>
            <span className="truncate font-mono text-[var(--text-primary)]">
              {diffPreview.patch.fileName}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="diff-banner-accept-btn"
              onClick={() => onAcceptDiffPreview(diffPreview.messageId, diffPreview.patch.id)}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded bg-[var(--status-success)] px-2 text-[12px] font-medium text-[var(--accent-fg)] hover:opacity-90"
            >
              <Check className="h-3 w-3" />
              <span>Accept</span>
            </button>
            <button
              type="button"
              data-testid="diff-banner-reject-btn"
              onClick={() => onRejectDiffPreview(diffPreview.messageId, diffPreview.patch.id)}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[12px] font-medium text-[var(--status-error)] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-3 w-3" />
              <span>Reject</span>
            </button>
            <button
              type="button"
              onClick={onCloseDiffPreview}
              className="inline-flex min-h-[44px] md:min-h-0 md:h-6 items-center rounded px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Main Monaco Editor or DiffEditor (keep Editor mounted when DiffEditor opens so Ctrl+Z undo history stays intact) */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {!activeFile ? (
          <div className="flex h-full items-center justify-center p-4 text-xs text-[var(--text-muted)]">
            Select or create a file from the File Rail to start coding.
          </div>
        ) : (
          <>
            {diffPreview && (
              <div className="h-full w-full">
                <DiffEditor
                  original={diffPreview.originalContent}
                  modified={diffPreview.modifiedContent}
                  originalModelPath={`diff-orig://${diffPreview.patch.id}`}
                  modifiedModelPath={`diff-mod://${diffPreview.patch.id}`}
                  keepCurrentOriginalModel={true}
                  keepCurrentModifiedModel={true}
                  language={monacoLang}
                  theme={monacoTheme}
                  beforeMount={ensureMonacoThemes}
                  options={{
                    readOnly: true,
                    renderSideBySide: !isMobileViewport,
                    fontSize: isMobileViewport ? Math.max(15, fontSize) : fontSize,
                    fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                    minimap: { enabled: false },
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                  }}
                />
              </div>
            )}
            <div className={diffPreview ? 'hidden' : 'h-full w-full'}>
              <Editor
                path={activeFile.path || activeFile.name}
                value={activeFile.content}
                language={monacoLang}
                theme={monacoTheme}
                beforeMount={ensureMonacoThemes}
                onMount={handleMount}
                onChange={(val) => {
                  if (val !== undefined && val !== activeFile.content) {
                    onChangeContent(activeFile.id, val);
                  }
                }}
                loading={
                  <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
                    Initializing editor...
                  </div>
                }
                options={{
                  fontSize: isMobileViewport ? Math.max(15, fontSize) : fontSize,
                  lineHeight: isMobileViewport ? 24 : Math.round(fontSize * 1.6),
                  fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                  fontLigatures: false,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  tabSize: 4,
                  insertSpaces: true,
                  glyphMargin: !isMobileViewport || hasErrorDiagnostics,
                  folding: !isMobileViewport,
                  lineNumbersMinChars: isCompactViewport ? 3 : 4,
                  wordWrap: isCompactViewport ? 'on' : 'off',
                  padding: { top: 8, bottom: 12 },
                  smoothScrolling: true,
                  renderWhitespace: 'selection',
                  fixedOverflowWidgets: true,
                  hover: {
                    above: false,
                  },
                  inlineSuggest: {
                    enabled: true,
                    mode: 'subwordSmart',
                    showToolbar: 'onHover',
                  },
                  quickSuggestions: {
                    other: true,
                    comments: false,
                    strings: false,
                  },
                  suggestOnTriggerCharacters: true,
                  acceptSuggestionOnEnter: 'off',
                  acceptSuggestionOnCommitCharacter: false,
                  tabCompletion: 'on',
                  suggest: {
                    snippetsPreventQuickSuggestions: false,
                    showIcons: true,
                  },
                }}
              />
            </div>
          </>
        )}
      </div>

      {/* Mobile Symbol Quick-Keys Bar */}
      {isMobileViewport && showSymbolBar && activeFile && !diffPreview && (
        <div
          data-testid="mobile-symbol-bar"
          className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto border-t border-[rgba(15,23,42,0.10)] bg-[rgba(214,222,234,0.92)] px-2 py-0.5 dark:border-[rgba(210,232,255,0.12)] dark:bg-[rgba(9,16,28,0.94)] md:hidden"
        >
          {MOBILE_SYMBOL_KEYS.map((key) => (
            <button
              key={key.label}
              type="button"
              style={{ touchAction: 'manipulation' }}
              onClick={() => {
                const editor = editorRef.current;
                const selection = editor?.getSelection();
                if (!editor || !selection) return;
                editor.executeEdits('mobile-symbol', [
                  { range: selection, text: key.insert, forceMoveMarkers: true },
                ]);
                editor.focus();
              }}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-[rgba(15,23,42,0.12)] bg-[rgba(235,240,247,0.90)] px-2 font-mono text-xs font-medium text-[#1e293b] shadow-[inset_0_1px_0_rgba(255,255,255,0.42)] active:bg-[#c3cddc] dark:border-[#d2e8ff]/15 dark:bg-[#132038] dark:text-[#dce8f4] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.10)] dark:active:bg-[#1d3050]"
            >
              {key.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
