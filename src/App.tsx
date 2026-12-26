import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Toaster, toast } from 'sonner';
import type { CapabilitiesResponse, SupportedLanguageId, WorkspaceFile } from '@shared/types';
import { BottomDock } from '@/components/dock/BottomDock';
import { CodeEditor } from '@/components/editor/CodeEditor';
import { FileRail } from '@/components/layout/FileRail';
import { MobileNav } from '@/components/layout/MobileNav';
import { ResizableSplitter } from '@/components/layout/ResizableSplitter';
import { TopBar } from '@/components/layout/TopBar';
import { CommandPalette } from '@/components/modals/CommandPalette';
import { ExportModal } from '@/components/modals/ExportModal';
import { SettingsModal } from '@/components/modals/SettingsModal';
import { useCompiler } from '@/hooks/useCompiler';
import { useDebugger } from '@/hooks/useDebugger';
import { useTheme } from '@/hooks/useTheme';
import { useWorkspace } from '@/hooks/useWorkspace';
import { fetchCapabilities } from '@/services/apiClient';
import type { DockTabId, EditorJumpTarget, MobileNavTab, PanelLayoutState } from '@/types/workbench';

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

const LAYOUT_KEY = 'cpp_studio_layout';
const FONT_SIZE_KEY = 'cpp_studio_font_size';
interface StoredLayout extends PanelLayoutState { bottomDockMinimized: boolean; }
function getDefaultLayout(): StoredLayout {
  const desktop = typeof window === 'undefined' || window.innerWidth >= 1024;
  return {
    leftRailOpen: desktop, leftRailWidth: 240, bottomDockOpen: true, bottomDockHeight: 240,
    bottomDockMinimized: false, activeDockTab: 'console', focusMode: false, mobileTab: 'code',
  };
}
function readLayout(): StoredLayout {
  const def = getDefaultLayout();
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return def;
    const parsed = { ...def, ...JSON.parse(raw) } as Record<string, unknown>;
    const mobileTab: MobileNavTab =
      parsed.mobileTab === 'code' || parsed.mobileTab === 'console' || parsed.mobileTab === 'files'
        ? parsed.mobileTab
        : 'code';
    const normalized: StoredLayout = {
      leftRailOpen: typeof parsed.leftRailOpen === 'boolean' ? parsed.leftRailOpen : def.leftRailOpen,
      leftRailWidth: typeof parsed.leftRailWidth === 'number' ? parsed.leftRailWidth : def.leftRailWidth,
      bottomDockOpen: typeof parsed.bottomDockOpen === 'boolean' ? parsed.bottomDockOpen : def.bottomDockOpen,
      bottomDockHeight: typeof parsed.bottomDockHeight === 'number' ? parsed.bottomDockHeight : def.bottomDockHeight,
      bottomDockMinimized: typeof parsed.bottomDockMinimized === 'boolean' ? parsed.bottomDockMinimized : def.bottomDockMinimized,
      activeDockTab: (parsed.activeDockTab as DockTabId) ?? def.activeDockTab,
      focusMode: typeof parsed.focusMode === 'boolean' ? parsed.focusMode : def.focusMode,
      mobileTab,
    };
    return typeof window !== 'undefined' && window.innerWidth < 1024 ? { ...normalized, leftRailOpen: false } : normalized;
  } catch { return def; }
}

export const App: React.FC = () => {
  const { theme, setTheme, toggleTheme, monacoTheme } = useTheme();
  const [capabilities, setCapabilities] = useState<CapabilitiesResponse | null>(null);
  const [capabilitiesResolved, setCapabilitiesResolved] = useState(false);
  const [layout, setLayout] = useState<StoredLayout>(readLayout);
  const [fontSize, setFontSize] = useState<number>(() => { const n = Number(localStorage.getItem(FONT_SIZE_KEY)); return Number.isFinite(n) && n >= 12 && n <= 20 ? n : 14; });
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1440));
  const [jumpTarget, setJumpTarget] = useState<EditorJumpTarget | null>(null);
  const [highlightedSourceLine, setHighlightedSourceLine] = useState<number | null>(null);
  const [debugEntryFileId, setDebugEntryFileId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState<string | null>(null);
  const centerColumnRef = useRef<HTMLDivElement>(null);
  const diagStepIdxRef = useRef(0);
  const jumpNonceRef = useRef(0);
  const prevWidthRef = useRef(viewportWidth);
  const lastCapSyncRef = useRef(0);
  const capabilitiesResolvedRef = useRef(false);

  const refreshCapabilities = useCallback(async (force = true, signal?: AbortSignal) => {
    try {
      const fresh = await fetchCapabilities(force, signal);
      if (signal?.aborted) return;
      lastCapSyncRef.current = Date.now();
      setCapabilities(fresh);
    } catch {
      if (signal?.aborted) return;
      if (!capabilitiesResolvedRef.current) setCapabilities(null);
    } finally {
      if (!signal?.aborted) {
        capabilitiesResolvedRef.current = true;
        setCapabilitiesResolved(true);
      }
    }
  }, []);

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
      if (prevWidthRef.current >= 1024 && w < 1024) setLayout((p) => ({ ...p, leftRailOpen: false }));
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
  }, [refreshCapabilities]);
  useEffect(() => {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout)); localStorage.setItem(FONT_SIZE_KEY, String(fontSize)); } catch { /* ignore */ }
  }, [layout, fontSize]);

  const workspace = useWorkspace(
    Boolean(capabilities?.diskWorkspaceAvailable),
    capabilitiesResolved
  );
  const compiler = useCompiler({ activeFile: workspace.activeFile, files: workspace.files, capabilities });
  const dbg = useDebugger({ activeFile: workspace.activeFile, files: workspace.files, cppStandard: compiler.cppStandard, buildMode: compiler.buildMode, pseudocodeDialect: compiler.pseudocodeDialect, capabilities, capabilitiesResolved });

  const isMobile = viewportWidth < 768;
  const isTablet = viewportWidth >= 768 && viewportWidth < 1024;
  const cppFileCount = useMemo(() => workspace.files.filter((f) => f.language === 'cpp' || f.language === 'c').length, [workspace.files]);
  const openDockTab = useCallback((tab: DockTabId) => setLayout((p) => ({ ...p, focusMode: false, bottomDockOpen: true, bottomDockMinimized: false, bottomDockHeight: Math.max(240, p.bottomDockHeight), activeDockTab: tab, mobileTab: 'console' })), []);
  const toggleLeftRail = useCallback(() => setLayout((p) => ({ ...p, focusMode: false, leftRailOpen: !p.leftRailOpen })), []);
  const toggleBottomDock = useCallback(() => setLayout((p) => ({ ...p, focusMode: false, bottomDockOpen: !p.bottomDockOpen, bottomDockMinimized: false, bottomDockHeight: Math.max(240, p.bottomDockHeight) })), []);
  const toggleFocusMode = useCallback(() => setLayout((p) => ({ ...p, focusMode: !p.focusMode })), []);
  const switchActiveLanguage = useCallback((lang: SupportedLanguageId) => { if (workspace.activeFile) workspace.updateFileLanguage(workspace.activeFile.id, lang); }, [workspace]);
  const handleCursorChange = useCallback(() => {}, []);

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
  const handleStepDebug = useCallback(() => {
    setDebugEntryFileId(workspace.activeFile?.id ?? null);
    openDockTab('step');
    void dbg.startDebug(compiler.batchStdin || undefined);
  }, [compiler.batchStdin, dbg, openDockTab, workspace.activeFile?.id]);

  const handleCreateNewTab = useCallback(() => {
    const used = new Set(
      workspace.files.flatMap((f) => [f.name.toLowerCase(), normalizeRelPath(f.path).toLowerCase()])
    );
    let idx = 1;
    while (used.has(`untitled_${idx}.cpp`)) {
      idx += 1;
    }
    void workspace.createFile(`untitled_${idx}.cpp`);
  }, [workspace]);

  const handleJumpToLocation = useCallback((line: number, column = 1, fileName?: string) => {
    if (fileName) {
      const target = findBestMatchingFile(fileName, workspace.files);
      if (target && target.id !== workspace.activeFileId) workspace.selectFile(target.id);
    }
    const nextNonce = Math.max(Date.now(), jumpNonceRef.current + 1);
    jumpNonceRef.current = nextNonce;
    setJumpTarget({ fileName, line, column, nonce: nextNonce });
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
      else if (mod && key === '\\') { consume(); toggleFocusMode(); }
      else if (mod && key === 's') { consume(); if (workspace.activeFileId) void workspace.saveFile(workspace.activeFileId).then(() => toast.success('Saved')); }
      else if (mod && e.key === ',') { consume(); setSettingsOpen(true); }
      else if (e.key === 'F8' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const allDiags: Array<{ line: number; column: number; fileName?: string }> = [
          ...compiler.diagnostics.map((d) => ({
            line: d.line,
            column: d.column,
            fileName: d.fileName,
          })),
          ...compiler.foreignDiagnostics.map((f) => ({
            line: f.line,
            column: f.column,
            fileName: workspace.activeFile?.path || workspace.activeFile?.name,
          })),
        ];
        if (allDiags.length > 0) {
          consume();
          diagStepIdxRef.current = (diagStepIdxRef.current + (e.shiftKey ? allDiags.length - 1 : 1)) % allDiags.length;
          const targetDiag = allDiags[diagStepIdxRef.current];
          handleJumpToLocation(targetDiag.line, targetDiag.column, targetDiag.fileName);
        }
      } else if (e.key === 'Escape' && paletteQuery === null && !settingsOpen && !exportOpen) {
        if (layout.focusMode) setLayout((p) => ({ ...p, focusMode: false }));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [compiler.diagnostics, compiler.foreignDiagnostics, exportOpen, handleJumpToLocation, handleRun, handleStepDebug, layout.focusMode, paletteQuery, settingsOpen, toggleBottomDock, toggleFocusMode, toggleLeftRail, workspace]);

  const isDebugActive = dbg.status === 'paused' || dbg.status === 'running' || dbg.status === 'waiting_stdin';
  const activeDebugLine = useMemo(() => {
    if (!isDebugActive || !dbg.currentSnapshot || !workspace.activeFile) return null;
    const snapFile = dbg.currentSnapshot.fileName;
    if (snapFile) {
      const matched = findBestMatchingFile(snapFile, workspace.files);
      if (matched) return matched.id === workspace.activeFile.id ? dbg.currentSnapshot.line : null;
      return normalizeRelPath(snapFile) === normalizeRelPath(workspace.activeFile.path || workspace.activeFile.name)
        ? dbg.currentSnapshot.line
        : null;
    }
    if (debugEntryFileId) {
      return workspace.activeFile.id === debugEntryFileId ? dbg.currentSnapshot.line : null;
    }
    return dbg.currentSnapshot.line;
  }, [dbg.currentSnapshot, debugEntryFileId, isDebugActive, workspace.activeFile, workspace.files]);
  const errorCount = compiler.diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = compiler.diagnostics.filter((d) => d.severity !== 'error').length;

  const fileRailNode = (
    <FileRail files={workspace.files} activeFileId={workspace.activeFileId} storageMode={workspace.storageMode} diskAvailable={workspace.diskAvailable}
      onChangeStorageMode={workspace.setStorageMode} onCreateFile={async (n) => { await workspace.createFile(n); }} onRenameFile={workspace.renameFile}
      onDeleteFile={workspace.deleteFile} onImportFiles={workspace.importFiles} onOpenExport={() => setExportOpen(true)}
      onSelectFile={(id) => { workspace.selectFile(id); if (isTablet) setLayout((p) => ({ ...p, leftRailOpen: false })); }}
      onCloseMobile={() => setLayout((p) => ({ ...p, mobileTab: 'code' }))} />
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
      highlightedSourceLine={highlightedSourceLine} onHoverSourceLine={setHighlightedSourceLine} isMobile={isMobile} />
  );
  const editorNode = (
    <CodeEditor files={workspace.files} openTabIds={workspace.openTabIds} activeFile={workspace.activeFile}
      monacoTheme={monacoTheme} fontSize={fontSize} diagnostics={compiler.diagnostics} foreignDiagnostics={compiler.foreignDiagnostics}
      activeDebugLine={activeDebugLine} highlightedSourceLine={highlightedSourceLine} breakpoints={dbg.breakpoints}
      jumpTarget={jumpTarget} onSelectTab={workspace.selectFile} onCloseTab={workspace.closeTab}
      onCreateNewTab={handleCreateNewTab}
      onChangeContent={workspace.updateFileContent} onCursorChange={handleCursorChange}
      onToggleBreakpoint={dbg.toggleBreakpoint} onSwitchLanguage={switchActiveLanguage} />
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
        leftRailOpen={layout.leftRailOpen} onToggleLeftRail={toggleLeftRail}
        focusMode={layout.focusMode} onToggleFocusMode={toggleFocusMode}
        theme={theme} onToggleTheme={toggleTheme} onOpenExport={() => setExportOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)} onOpenCommandPalette={() => setPaletteQuery('')} />
      {isMobile ? (
        <main className="min-h-0 flex-1 overflow-hidden">
          {layout.mobileTab === 'code' && editorNode}{layout.mobileTab === 'console' && dockNode}
          {layout.mobileTab === 'files' && fileRailNode}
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
                <div
                  style={
                    layout.bottomDockMinimized
                      ? { height: 34 }
                      : { height: layout.bottomDockHeight, maxHeight: isTablet ? '65%' : '75%' }
                  }
                  className="shrink-0 overflow-hidden border-t border-[var(--border-subtle)]"
                >
                  {dockNode}
                </div>
              </>
            )}
          </div>
          {isTablet && !layout.focusMode && layout.leftRailOpen && (
            <div className="absolute inset-0 z-40 flex">
              <div className="absolute inset-0" style={{ backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 65%, transparent)' }} onClick={() => setLayout((p) => ({ ...p, leftRailOpen: false }))} />
              <div className="relative z-10 h-full w-[300px] max-w-[85vw] border-r border-[var(--border-strong)] shadow-overlay">{fileRailNode}</div>
            </div>
          )}
        </main>
      )}
      <MobileNav
        activeTab={layout.mobileTab}
        onSelectTab={(tab: MobileNavTab) =>
          setLayout((p) =>
            tab === 'console'
              ? {
                  ...p,
                  mobileTab: tab,
                  activeDockTab: 'console',
                  bottomDockOpen: true,
                  bottomDockMinimized: false,
                }
              : { ...p, mobileTab: tab }
          )
        }
        problemCount={errorCount + warningCount} foreignCount={compiler.foreignDiagnostics.length}
        isRunning={compiler.status === 'compiling' || compiler.status === 'running' || compiler.status === 'waiting_stdin'} />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} theme={theme} onSetTheme={setTheme} fontSize={fontSize} onSetFontSize={setFontSize}
        storageMode={workspace.storageMode} diskAvailable={workspace.diskAvailable} onSetStorageMode={workspace.setStorageMode}
        cppStandard={compiler.cppStandard} onSetCppStandard={compiler.setCppStandard}
        buildMode={compiler.buildMode} onSetBuildMode={compiler.setBuildMode} pseudocodeDialect={compiler.pseudocodeDialect} onSetPseudocodeDialect={compiler.setPseudocodeDialect}
        capabilities={capabilities} onRefreshCapabilities={() => void refreshCapabilities(true)} />
      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} activeFile={workspace.activeFile} allFiles={workspace.files}
        compilerOutput={{ stdout: compiler.stdout, stderr: compiler.stderr, exitCode: compiler.exitCode }} />
      <CommandPalette open={paletteQuery !== null} initialQuery={paletteQuery ?? ''} onClose={() => setPaletteQuery(null)}
        files={workspace.files} onSelectFile={workspace.selectFile} onSelectLanguage={switchActiveLanguage}
        onSelectCppStandard={compiler.setCppStandard} onSelectDialect={compiler.setPseudocodeDialect} onRun={handleRun}
        onStepDebug={handleStepDebug} onFetchAssembly={() => { openDockTab('assembly'); void compiler.fetchAssembly('O0'); }}
        onToggleLeftRail={toggleLeftRail} onToggleBottomDock={toggleBottomDock}
        onToggleFocusMode={toggleFocusMode} theme={theme} onToggleTheme={toggleTheme} onOpenExport={() => setExportOpen(true)} onOpenSettings={() => setSettingsOpen(true)} />
    </div>
  );
};
