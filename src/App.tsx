import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { applySearchReplacePatch, computeSha256 } from '@shared/searchReplace';
import type { CapabilitiesResponse, CompilerDiagnostic, EditorSelectionRange, ProposedPatch, SupportedLanguageId } from '@shared/types';
import { AiRail } from '@/components/ai/AiRail';
import { BottomDock } from '@/components/dock/BottomDock';
import { CodeEditor, type CodeEditorHandle, type DiffPreviewState } from '@/components/editor/CodeEditor';
import { FileRail } from '@/components/layout/FileRail';
import { MobileNav } from '@/components/layout/MobileNav';
import { ResizableSplitter } from '@/components/layout/ResizableSplitter';
import { TopBar } from '@/components/layout/TopBar';
import { CommandPalette } from '@/components/modals/CommandPalette';
import { ExportModal } from '@/components/modals/ExportModal';
import { SettingsModal } from '@/components/modals/SettingsModal';
import { useAiAssistant } from '@/hooks/useAiAssistant';
import { useCompiler } from '@/hooks/useCompiler';
import { useDebugger } from '@/hooks/useDebugger';
import { useTheme } from '@/hooks/useTheme';
import { useWorkspace } from '@/hooks/useWorkspace';
import { fetchCapabilities } from '@/services/apiClient';
import type { AdminKeyLockState, DockTabId, EditorJumpTarget, MobileNavTab, PanelLayoutState } from '@/types/workbench';

const LAYOUT_KEY = 'cpp_studio_layout';
const FONT_SIZE_KEY = 'cpp_studio_font_size';
interface StoredLayout extends PanelLayoutState { bottomDockMinimized: boolean; }
function getDefaultLayout(): StoredLayout {
  const desktop = typeof window === 'undefined' || window.innerWidth >= 1024;
  return {
    leftRailOpen: desktop, leftRailWidth: 240, bottomDockOpen: true, bottomDockHeight: 240,
    bottomDockMinimized: false, activeDockTab: 'console', rightRailOpen: desktop,
    rightRailWidth: 340, focusMode: false, mobileTab: 'code',
  };
}
function readLayout(): StoredLayout {
  const def = getDefaultLayout();
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return def;
    const parsed = { ...def, ...JSON.parse(raw) } as StoredLayout;
    return typeof window !== 'undefined' && window.innerWidth < 1024 ? { ...parsed, leftRailOpen: false, rightRailOpen: false } : parsed;
  } catch { return def; }
}

export const App: React.FC = () => {
  const { theme, setTheme, toggleTheme, monacoTheme } = useTheme();
  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(null);
  const [capabilitiesResolved, setCapabilitiesResolved] = useState(false);
  const [layout, setLayout] = useState<StoredLayout>(readLayout);
  const [fontSize, setFontSize] = useState<number>(() => { const n = Number(localStorage.getItem(FONT_SIZE_KEY)); return Number.isFinite(n) && n >= 12 && n <= 20 ? n : 14; });
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1440));
  const [cursorLine, setCursorLine] = useState(1);
  const [selection, setSelection] = useState<EditorSelectionRange>();
  const [activeFileHash, setActiveFileHash] = useState<string | null>(null);
  const [jumpTarget, setJumpTarget] = useState<EditorJumpTarget | null>(null);
  const [highlightedSourceLine, setHighlightedSourceLine] = useState<number | null>(null);
  const [diffPreview, setDiffPreview] = useState<DiffPreviewState | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState<string | null>(null);
  const editorRef = useRef<CodeEditorHandle>(null);
  const centerColumnRef = useRef<HTMLDivElement>(null);
  const diagStepIdxRef = useRef(0);
  const prevWidthRef = useRef(viewportWidth);
  const lastCapSyncRef = useRef(0);

  const refreshCapabilities = useCallback(async (force = true, signal?: AbortSignal) => {
    try {
      const fresh = await fetchCapabilities(force, signal);
      if (signal?.aborted) return;
      lastCapSyncRef.current = Date.now();
      setCapabilities(fresh);
    } catch {
      if (signal?.aborted) return;
      if (!capabilitiesResolved) setCapabilities(null);
    } finally {
      if (!signal?.aborted) {
        setCapabilitiesResolved(true);
      }
    }
  }, [capabilitiesResolved]);

  useEffect(() => {
    const controller = new AbortController();
    void refreshCapabilities(false, controller.signal);
    const syncOnReturn = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastCapSyncRef.current < 2500) return;
      void refreshCapabilities(true, controller.signal);
    };
    const onResize = () => {
      const w = window.innerWidth;
      if (prevWidthRef.current >= 1024 && w < 1024) setLayout((p) => ({ ...p, leftRailOpen: false, rightRailOpen: false }));
      prevWidthRef.current = w;
      setViewportWidth(w);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('focus', syncOnReturn);
    document.addEventListener('visibilitychange', syncOnReturn);
    return () => {
      controller.abort();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('focus', syncOnReturn);
      document.removeEventListener('visibilitychange', syncOnReturn);
    };
  }, []);
  useEffect(() => {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); localStorage.setItem(FONT_SIZE_KEY, String(fontSize)); } catch { /* ignore */ }
  }, [layout, fontSize]);

  const workspace = useWorkspace(
    Boolean(capabilities?.diskWorkspaceAvailable),
    capabilitiesResolved
  );
  const compiler = useCompiler({ activeFile: workspace.activeFile, files: workspace.files, capabilities });
  const dbg = useDebugger({ activeFile: workspace.activeFile, files: workspace.files, cppStandard: compiler.cppStandard, buildMode: compiler.buildMode, pseudocodeDialect: compiler.pseudocodeDialect, capabilities, capabilitiesResolved });
  const applyEditorPatch = useCallback(
    (fileName: string, updatedContent: string, startLine?: number, endLine?: number) =>
      workspace.activeFile?.name === fileName ? editorRef.current?.applyPatchContent(updatedContent, startLine, endLine) ?? false : false,
    [workspace.activeFile?.name]
  );
  const handleAdminKeyLockChange = useCallback((nextLock: AdminKeyLockState) => {
    setCapabilities((prev) => (prev ? { ...prev, adminKeyLock: nextLock } : prev));
  }, []);

  const terminalOutput = useMemo(() => [compiler.stdout, compiler.stderr].filter(Boolean).join('\n'), [compiler.stdout, compiler.stderr]);
  const ai = useAiAssistant({
    activeFile: workspace.activeFile, files: workspace.files, diagnostics: compiler.diagnostics,
    foreignDiagnostics: compiler.foreignDiagnostics, cursorLine, selection, terminalOutput,
    capabilities, onAdminKeyLockChange: handleAdminKeyLockChange,
    updateFileContent: workspace.updateFileContent, applyEditorPatch,
  });

  useEffect(() => {
    let active = true;
    if (!workspace.activeFile) { setActiveFileHash(null); return; }
    void computeSha256(workspace.activeFile.content).then((h) => { if (active) setActiveFileHash(h); });
    return () => { active = false; };
  }, [workspace.activeFile?.id, workspace.activeFile?.content]);

  const isMobile = viewportWidth < 768;
  const isTablet = viewportWidth >= 768 && viewportWidth < 1024;
  const cppFileCount = useMemo(() => workspace.files.filter((f) => f.language === 'cpp' || f.language === 'c').length, [workspace.files]);
  const openDockTab = useCallback((tab: DockTabId) => setLayout((p) => ({ ...p, focusMode: false, bottomDockOpen: true, bottomDockMinimized: false, bottomDockHeight: Math.max(240, p.bottomDockHeight), activeDockTab: tab, mobileTab: 'console' })), []);
  const toggleLeftRail = useCallback(() => setLayout((p) => ({ ...p, focusMode: false, leftRailOpen: !p.leftRailOpen, rightRailOpen: isTablet && !p.leftRailOpen ? false : p.rightRailOpen })), [isTablet]);
  const toggleBottomDock = useCallback(() => setLayout((p) => ({ ...p, focusMode: false, bottomDockOpen: !p.bottomDockOpen, bottomDockMinimized: false, bottomDockHeight: Math.max(240, p.bottomDockHeight) })), []);
  const toggleRightRail = useCallback(() => setLayout((p) => ({ ...p, focusMode: false, rightRailOpen: !p.rightRailOpen, leftRailOpen: isTablet && !p.rightRailOpen ? false : p.leftRailOpen })), [isTablet]);
  const toggleFocusMode = useCallback(() => setLayout((p) => ({ ...p, focusMode: !p.focusMode })), []);
  const switchActiveLanguage = useCallback((lang: SupportedLanguageId) => { if (workspace.activeFile) workspace.updateFileLanguage(workspace.activeFile.id, lang); }, [workspace]);
  const openAiAction = useCallback((fn: () => Promise<void>) => { setLayout((p) => ({ ...p, focusMode: false, rightRailOpen: true, leftRailOpen: isTablet ? false : p.leftRailOpen, mobileTab: 'ai' })); void fn(); }, [isTablet]);

  const handleRun = useCallback(() => {
    const lang = workspace.activeFile?.language;
    openDockTab(lang === 'sql' ? 'sql' : lang === 'html' ? 'preview' : 'console');
    void workspace
      .saveAllDirty()
      .catch(() => {
        // Run with in-memory content even if disk auto-save fails transiently
      })
      .finally(() => {
        void compiler.runActiveFile();
      });
  }, [compiler, openDockTab, workspace]);
  const handleStepDebug = useCallback(() => { openDockTab('step'); void dbg.startDebug(compiler.batchStdin || undefined); }, [compiler.batchStdin, dbg, openDockTab]);

  const handleJumpToLocation = useCallback((line: number, column = 1, fileName?: string) => {
    if (fileName) {
      const target = workspace.files.find((f) => f.name === fileName || f.path === fileName);
      if (target && target.id !== workspace.activeFileId) workspace.selectFile(target.id);
    }
    setJumpTarget({ fileName, line, column, nonce: Date.now() });
    if (isMobile) setLayout((p) => ({ ...p, mobileTab: 'code' }));
  }, [isMobile, workspace]);

  const handlePreviewPatch = useCallback(async (messageId: string, patch: ProposedPatch) => {
    const target = workspace.files.find((f) => f.name === patch.fileName || f.path === patch.fileName) ?? workspace.activeFile;
    if (!target) return;
    if (target.id !== workspace.activeFileId) workspace.selectFile(target.id);
    const res = await applySearchReplacePatch(target.content, { baseHash: patch.baseHash, searchBlock: patch.searchBlock, replaceBlock: patch.replaceBlock });
    if (!res.success || res.updatedContent === undefined) { toast.error(res.error || 'Patch no longer applies cleanly to current file.'); return; }
    setDiffPreview({ messageId, patch, originalContent: target.content, modifiedContent: res.updatedContent });
    if (isMobile) setLayout((p) => ({ ...p, mobileTab: 'code' }));
  }, [isMobile, workspace]);

  const handleResizeDock = useCallback((deltaY: number) => {
    const maxH = Math.max(220, Math.round((centerColumnRef.current?.clientHeight ?? 700) * 0.75));
    setLayout((prev) => {
      const next = Math.min(maxH, Math.max(34, (prev.bottomDockMinimized ? 34 : prev.bottomDockHeight) - deltaY));
      if (next < 72) return { ...prev, bottomDockOpen: true, bottomDockMinimized: true, bottomDockHeight: 34 };
      return { ...prev, bottomDockOpen: true, bottomDockMinimized: false, bottomDockHeight: next };
    });
  }, []);
  const handleResizeDockEnd = useCallback(() => setLayout((prev) => !prev.bottomDockMinimized && prev.bottomDockHeight < 120 ? { ...prev, bottomDockHeight: 120 } : prev), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const consume = () => { e.preventDefault(); e.stopPropagation(); };
      if ((mod && key === 'k') || e.key === 'F1') { consume(); setPaletteQuery((q) => (q === null ? '' : null)); }
      else if (mod && e.shiftKey && key === 'l') { consume(); setPaletteQuery('language '); }
      else if (mod && e.key === 'Enter') { consume(); handleRun(); }
      else if (mod && e.shiftKey && key === 'd') { consume(); handleStepDebug(); }
      else if (mod && key === 'b') { consume(); toggleLeftRail(); }
      else if (mod && key === 'j') { consume(); toggleBottomDock(); }
      else if (mod && e.shiftKey && key === 'a') { consume(); toggleRightRail(); }
      else if (mod && e.key === '\\') { consume(); toggleFocusMode(); }
      else if (mod && key === 's') { consume(); if (workspace.activeFileId) void workspace.saveFile(workspace.activeFileId).then(() => toast.success('Saved')); }
      else if (mod && e.key === ',') { consume(); setSettingsOpen(true); }
      else if (e.key === 'F8') {
        const allDiags = [...compiler.diagnostics, ...compiler.foreignDiagnostics.map((f) => ({ line: f.line, column: f.column }))];
        if (allDiags.length > 0) { consume(); diagStepIdxRef.current = (diagStepIdxRef.current + (e.shiftKey ? allDiags.length - 1 : 1)) % allDiags.length; handleJumpToLocation(allDiags[diagStepIdxRef.current].line, allDiags[diagStepIdxRef.current].column); }
      } else if (e.key === 'Escape' && paletteQuery === null && !settingsOpen && !exportOpen) {
        if (ai.isStreaming) ai.stopStream();
        else if (layout.focusMode) setLayout((p) => ({ ...p, focusMode: false }));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [ai, compiler.diagnostics, compiler.foreignDiagnostics, exportOpen, handleJumpToLocation, handleRun, handleStepDebug, layout.focusMode, paletteQuery, settingsOpen, toggleBottomDock, toggleFocusMode, toggleLeftRail, toggleRightRail, workspace]);

  const activeDebugLine = dbg.status === 'paused' || dbg.status === 'running' || dbg.status === 'waiting_stdin' ? dbg.currentSnapshot?.line ?? null : null;
  const errorCount = compiler.diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = compiler.diagnostics.filter((d) => d.severity !== 'error').length;

  const fileRailNode = (
    <FileRail files={workspace.files} activeFileId={workspace.activeFileId} storageMode={workspace.storageMode} diskAvailable={workspace.diskAvailable}
      onChangeStorageMode={workspace.setStorageMode} onCreateFile={async (n) => { await workspace.createFile(n); }} onRenameFile={workspace.renameFile}
      onDeleteFile={workspace.deleteFile} onImportFiles={workspace.importFiles} onOpenExport={() => setExportOpen(true)}
      onSelectFile={(id) => { workspace.selectFile(id); if (isTablet) setLayout((p) => ({ ...p, leftRailOpen: false })); }}
      onCloseMobile={() => setLayout((p) => ({ ...p, mobileTab: 'code' }))} />
  );
  const aiRailNode = (
    <AiRail ai={ai} activeFile={workspace.activeFile} activeFileHash={activeFileHash} selection={selection}
      diagnosticCount={compiler.diagnostics.length + compiler.foreignDiagnostics.length} terminalOutput={terminalOutput}
      capabilities={capabilities} onRefreshCapabilities={() => void refreshCapabilities(true)}
      onOpenAiSettings={() => setSettingsOpen(true)}
      onJumpToLine={(line) => handleJumpToLocation(line, 1)} onPreviewPatch={handlePreviewPatch}
      onInsertSnippet={(code) => { editorRef.current?.insertAtCursor(code); if (isMobile) setLayout((p) => ({ ...p, mobileTab: 'code' })); }}
      onCollapseRail={() => setLayout((p) => ({ ...p, rightRailOpen: false }))} isMobile={isMobile} />
  );
  const dockNode = (
    <BottomDock activeTab={layout.activeDockTab} onSelectTab={openDockTab} isMinimized={!isMobile && layout.bottomDockMinimized}
      onToggleMinimize={() => setLayout((p) => ({ ...p, bottomDockMinimized: !p.bottomDockMinimized, bottomDockHeight: Math.max(240, p.bottomDockHeight) }))}
      onExpandMax={() => setLayout((p) => ({ ...p, bottomDockOpen: true, bottomDockMinimized: false, bottomDockHeight: Math.round((centerColumnRef.current?.clientHeight ?? 700) * 0.68) }))}
      onHideDock={() => setLayout((p) => ({ ...p, bottomDockOpen: false }))} onHeaderDragDelta={handleResizeDock} onHeaderDragEnd={handleResizeDockEnd}
      activeLanguage={workspace.activeFile?.language ?? 'cpp'} activeCode={workspace.activeFile?.content ?? ''} compilerStatus={compiler.status}
      stdout={compiler.stdout} stderr={compiler.stderr} exitCode={compiler.exitCode} executionTimeMs={compiler.executionTimeMs}
      diagnostics={compiler.diagnostics} foreignDiagnostics={compiler.foreignDiagnostics} sqlResults={compiler.sqlResults} assembly={compiler.assembly}
      waitingForStdin={compiler.waitingForStdin} batchStdin={compiler.batchStdin} onChangeBatchStdin={compiler.setBatchStdin}
      onSendInteractiveStdin={compiler.sendInteractiveStdin} onClearOutput={compiler.clearOutput} onFetchAssembly={compiler.fetchAssembly}
      debuggerState={dbg} onStartDebug={handleStepDebug} capabilities={capabilities} capabilitiesResolved={capabilitiesResolved} onJumpToLocation={handleJumpToLocation} onSwitchLanguage={switchActiveLanguage}
      onConvertWithAi={(from, to) => openAiAction(() => ai.triggerConvertWithAi(from, to))}
      onFixWithAi={(diag: CompilerDiagnostic) => openAiAction(() => ai.triggerFixWithAi(diag))}
      onAskAiExplain={(errText: string) => openAiAction(() => ai.triggerExplainError(errText))}
      highlightedSourceLine={highlightedSourceLine} onHoverSourceLine={setHighlightedSourceLine} isMobile={isMobile} />
  );
  const serverGeminiUnlocked =
    Boolean(capabilities?.aiServerKeysConfigured?.gemini) &&
    !(capabilities?.adminKeyLock?.required && !capabilities?.adminKeyLock?.unlocked);
  const editorNode = (
    <CodeEditor ref={editorRef} files={workspace.files} openTabIds={workspace.openTabIds} activeFile={workspace.activeFile}
      monacoTheme={monacoTheme} fontSize={fontSize} diagnostics={compiler.diagnostics} foreignDiagnostics={compiler.foreignDiagnostics}
      geminiModel={capabilities?.aiDefaults?.geminiWatchdogModel ?? 'gemini-3.5-flash-lite'}
      serverHasGeminiKey={serverGeminiUnlocked}
      useServerEnvKey={serverGeminiUnlocked && ai.settings.keySource !== 'vault'}
      onAdminKeyLocked={() => handleAdminKeyLockChange({ required: true, unlocked: false })}
      activeDebugLine={activeDebugLine} highlightedSourceLine={highlightedSourceLine} breakpoints={dbg.breakpoints}
      jumpTarget={jumpTarget} diffPreview={diffPreview} onSelectTab={workspace.selectFile} onCloseTab={workspace.closeTab}
      onCreateNewTab={() => void workspace.createFile(`untitled_${workspace.files.length + 1}.cpp`)}
      onChangeContent={workspace.updateFileContent} onCursorChange={(line, sel) => { setCursorLine(line); setSelection(sel); }}
      onToggleBreakpoint={dbg.toggleBreakpoint} onSwitchLanguage={switchActiveLanguage}
      onConvertWithAi={(from, to) => openAiAction(() => ai.triggerConvertWithAi(from, to))}
      onAcceptDiffPreview={(mId, pId) => { void ai.acceptPatch(mId, pId); setDiffPreview(null); }}
      onRejectDiffPreview={(mId, pId) => { ai.rejectPatch(mId, pId); setDiffPreview(null); }} onCloseDiffPreview={() => setDiffPreview(null)} />
  );

  return (
    <div data-testid="workbench-shell" className="flex h-dvh-screen w-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Toaster theme={theme} position="bottom-right" />
      <TopBar activeFileName={workspace.activeFile?.name ?? 'untitled'} activeLanguage={workspace.activeFile?.language ?? 'cpp'}
        onChangeLanguage={switchActiveLanguage} cppStandard={compiler.cppStandard} onChangeCppStandard={compiler.setCppStandard}
        pseudocodeDialect={compiler.pseudocodeDialect} onChangePseudocodeDialect={compiler.setPseudocodeDialect}
        buildMode={compiler.buildMode} onChangeBuildMode={compiler.setBuildMode} showBuildModeToggle={cppFileCount >= 2}
        compilerStatus={compiler.status} onRun={handleRun} onStop={compiler.stopExecution} onStepDebug={handleStepDebug}
        capabilities={capabilities} capabilitiesResolved={capabilitiesResolved} storageMode={workspace.storageMode} errorCount={errorCount} warningCount={warningCount}
        foreignCount={compiler.foreignDiagnostics.length} onClickProblems={() => openDockTab('problems')}
        leftRailOpen={layout.leftRailOpen} onToggleLeftRail={toggleLeftRail} rightRailOpen={layout.rightRailOpen}
        onToggleRightRail={toggleRightRail} focusMode={layout.focusMode} onToggleFocusMode={toggleFocusMode}
        theme={theme} onToggleTheme={toggleTheme} onOpenExport={() => setExportOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)} onOpenCommandPalette={() => setPaletteQuery('')} />
      {isMobile ? (
        <main className="min-h-0 flex-1 overflow-hidden">
          {layout.mobileTab === 'code' && editorNode}{layout.mobileTab === 'console' && dockNode}
          {layout.mobileTab === 'ai' && aiRailNode}{layout.mobileTab === 'files' && fileRailNode}
        </main>
      ) : (
        <main className="relative flex min-h-0 flex-1 overflow-hidden">
          {!isTablet && layout.leftRailOpen && !layout.focusMode && (
            <>
              <div style={{ width: layout.leftRailWidth }} className="h-full shrink-0 overflow-hidden">{fileRailNode}</div>
              <ResizableSplitter direction="horizontal" ariaLabel="Resize File Rail" testId="left-rail-splitter"
                onResizeDelta={(dx) => setLayout((p) => p.leftRailWidth + dx < 90 ? { ...p, leftRailOpen: false } : { ...p, leftRailWidth: Math.min(380, Math.max(180, p.leftRailWidth + dx)) })}
                onReset={() => setLayout((p) => ({ ...p, leftRailWidth: 240 }))} />
            </>
          )}
          <div ref={centerColumnRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1 overflow-hidden">{editorNode}</div>
            {layout.bottomDockOpen && !layout.focusMode && (
              <>
                {!layout.bottomDockMinimized && <ResizableSplitter direction="vertical" ariaLabel="Resize Inspection Dock" testId="bottom-dock-splitter" onResizeDelta={handleResizeDock} onResizeEnd={handleResizeDockEnd} onReset={() => setLayout((p) => ({ ...p, bottomDockMinimized: false, bottomDockHeight: 240 }))} />}
                <div style={{ height: layout.bottomDockMinimized ? 34 : layout.bottomDockHeight }} className="shrink-0 overflow-hidden border-t border-[var(--border-subtle)]">{dockNode}</div>
              </>
            )}
          </div>
          {!isTablet && layout.rightRailOpen && !layout.focusMode && (
            <>
              <ResizableSplitter direction="horizontal" ariaLabel="Resize AI Rail" testId="right-rail-splitter"
                onResizeDelta={(dx) => setLayout((p) => p.rightRailWidth - dx < 120 ? { ...p, rightRailOpen: false } : { ...p, rightRailWidth: Math.min(520, Math.max(280, p.rightRailWidth - dx)) })}
                onReset={() => setLayout((p) => ({ ...p, rightRailWidth: 340 }))} />
              <div style={{ width: layout.rightRailWidth }} className="h-full shrink-0 overflow-hidden">{aiRailNode}</div>
            </>
          )}
          {isTablet && !layout.focusMode && (layout.leftRailOpen || layout.rightRailOpen) && (
            <div className="absolute inset-0 z-40 flex">
              <div className="absolute inset-0" style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 65%, transparent)' }} onClick={() => setLayout((p) => ({ ...p, leftRailOpen: false, rightRailOpen: false }))} />
              {layout.leftRailOpen && <div className="relative z-10 h-full w-[300px] max-w-[85vw] border-r border-[var(--border-strong)] shadow-overlay">{fileRailNode}</div>}
              {layout.rightRailOpen && <div className="relative z-10 ml-auto h-full w-[320px] max-w-[85vw] border-l border-[var(--border-strong)] shadow-overlay">{aiRailNode}</div>}
            </div>
          )}
        </main>
      )}
      <MobileNav activeTab={layout.mobileTab} onSelectTab={(tab: MobileNavTab) => setLayout((p) => ({ ...p, mobileTab: tab }))}
        problemCount={errorCount + warningCount} foreignCount={compiler.foreignDiagnostics.length}
        isRunning={compiler.status === 'compiling' || compiler.status === 'running' || compiler.status === 'waiting_stdin'} isAiStreaming={ai.isStreaming} />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} theme={theme} onSetTheme={setTheme} fontSize={fontSize} onSetFontSize={setFontSize}
        storageMode={workspace.storageMode} diskAvailable={workspace.diskAvailable} onSetStorageMode={workspace.setStorageMode}
        aiSettings={ai.settings} onUpdateAiSettings={ai.updateSettings} cppStandard={compiler.cppStandard} onSetCppStandard={compiler.setCppStandard}
        buildMode={compiler.buildMode} onSetBuildMode={compiler.setBuildMode} pseudocodeDialect={compiler.pseudocodeDialect} onSetPseudocodeDialect={compiler.setPseudocodeDialect}
        capabilities={capabilities} onRefreshCapabilities={() => void refreshCapabilities(true)}
        adminKeyLock={ai.adminKeyLock} onUnlockAdminKey={ai.unlockAdminKey} onLockAdminKey={ai.lockAdminKey} />
      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} activeFile={workspace.activeFile} allFiles={workspace.files}
        compilerOutput={{ stdout: compiler.stdout, stderr: compiler.stderr, exitCode: compiler.exitCode }} />
      <CommandPalette open={paletteQuery !== null} initialQuery={paletteQuery ?? ''} onClose={() => setPaletteQuery(null)}
        files={workspace.files} onSelectFile={workspace.selectFile} onSelectLanguage={switchActiveLanguage}
        onSelectCppStandard={compiler.setCppStandard} onSelectDialect={compiler.setPseudocodeDialect} onRun={handleRun}
        onStepDebug={handleStepDebug} onFetchAssembly={() => { openDockTab('assembly'); void compiler.fetchAssembly('O0'); }}
        onToggleLeftRail={toggleLeftRail} onToggleBottomDock={toggleBottomDock} onToggleRightRail={toggleRightRail}
        onToggleFocusMode={toggleFocusMode} theme={theme} onToggleTheme={toggleTheme} onOpenExport={() => setExportOpen(true)} onOpenSettings={() => setSettingsOpen(true)} />
    </div>
  );
};
