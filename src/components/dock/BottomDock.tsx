import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Database,
  Eye,
  FlaskConical,
  GitBranch,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AssemblyResult,
  BuildMode,
  CapabilitiesResponse,
  CompilerDiagnostic,
  CppOptimizationLevel,
  CppSanitizerMode,
  CppStandard,
  ForeignSyntaxDiagnostic,
  PseudocodeDialectId,
  SqlResultSet,
  SupportedLanguageId,
  WorkspaceFile,
} from '@shared/types';
import type { TestCase, TestCaseRunResult } from '@/storage/testCasesStore';
import type { CompilerStatus, DockTabId, UseDebuggerResult } from '@/types/workbench';
import { AssemblyTab } from './AssemblyTab';
import { ConsoleTab } from './ConsoleTab';
import { LivePreviewTab } from './LivePreviewTab';
import { ProblemsTab } from './ProblemsTab';
import { SqlResultsTab } from './SqlResultsTab';
import { StepMemoryTab } from './StepMemoryTab';
import { TestCasesTab, type FailingTestCasePayload } from './TestCasesTab';

interface BottomDockProps {
  activeTab: DockTabId;
  onSelectTab: (tab: DockTabId) => void;
  isMinimized: boolean;
  onToggleMinimize: () => void;
  onExpandMax: () => void;
  onHideDock: () => void;
  onHeaderDragDelta?: (deltaY: number) => void;
  onHeaderDragEnd?: () => void;
  activeLanguage: SupportedLanguageId;
  activeCode: string;
  activeFile?: WorkspaceFile | null;
  files?: WorkspaceFile[];
  cppStandard?: CppStandard;
  cppOptimization?: CppOptimizationLevel;
  cppSanitizer?: CppSanitizerMode;
  warningsAsErrors?: boolean;
  buildMode?: BuildMode;
  pseudocodeDialect?: PseudocodeDialectId;
  testCases?: TestCase[];
  testResults?: Record<string, TestCaseRunResult>;
  onChangeTestCases?: (next: TestCase[]) => void;
  onChangeTestResults?: React.Dispatch<React.SetStateAction<Record<string, TestCaseRunResult>>>;
  onGenerateTestsWithAi?: () => void;
  onSendFailingTestsToAutoFix?: (failures: FailingTestCasePayload[]) => void;
  onAskSocraticTutorAboutTests?: (failures: FailingTestCasePayload[]) => void;
  compilerStatus: CompilerStatus;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  executionTimeMs: number | null;
  diagnostics: CompilerDiagnostic[];
  foreignDiagnostics: ForeignSyntaxDiagnostic[];
  sqlResults: SqlResultSet[];
  assembly: AssemblyResult | null;
  waitingForStdin: boolean;
  batchStdin: string;
  onChangeBatchStdin: (stdin: string) => void;
  onSendInteractiveStdin: (data: string) => void;
  onClearOutput: () => void;
  onFetchAssembly: (optimization?: 'O0' | 'O2') => Promise<void>;
  debuggerState: UseDebuggerResult;
  onStartDebug: () => void;
  capabilities?: CapabilitiesResponse | null;
  capabilitiesResolved?: boolean;
  onJumpToLocation: (line: number, column?: number, fileName?: string) => void;
  onSwitchLanguage: (lang: SupportedLanguageId) => void;
  onConvertWithAi: (fromLang: SupportedLanguageId, toLang: SupportedLanguageId) => void;
  onFixWithAi: (diag: CompilerDiagnostic) => void;
  onAskAiExplain: (stderr: string) => void;
  highlightedSourceLine: number | null;
  onHoverSourceLine: (line: number | null) => void;
  isMobile?: boolean;
}

export const BottomDock: React.FC<BottomDockProps> = ({
  activeTab,
  onSelectTab,
  isMinimized,
  onToggleMinimize,
  onExpandMax,
  onHideDock,
  onHeaderDragDelta,
  onHeaderDragEnd,
  activeLanguage,
  activeCode,
  activeFile = null,
  files = [],
  cppStandard = 'c++23',
  cppOptimization = 'O0',
  cppSanitizer = 'none',
  warningsAsErrors = false,
  buildMode = 'single',
  pseudocodeDialect = 'universal',
  testCases = [],
  testResults = {},
  onChangeTestCases,
  onChangeTestResults,
  onGenerateTestsWithAi,
  onSendFailingTestsToAutoFix,
  onAskSocraticTutorAboutTests,
  compilerStatus,
  stdout,
  stderr,
  exitCode,
  executionTimeMs,
  diagnostics,
  foreignDiagnostics,
  sqlResults,
  assembly,
  waitingForStdin,
  batchStdin,
  onChangeBatchStdin,
  onSendInteractiveStdin,
  onClearOutput,
  onFetchAssembly,
  debuggerState,
  onStartDebug,
  capabilities = null,
  capabilitiesResolved = true,
  onJumpToLocation,
  onSwitchLanguage,
  onConvertWithAi,
  onFixWithAi,
  onAskAiExplain,
  highlightedSourceLine,
  onHoverSourceLine,
  isMobile = false,
}) => {
  const [showBatchDrawer, setShowBatchDrawer] = useState(false);
  const [copied, setCopied] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const tabStripRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = tabStripRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(`[data-testid="dock-tab-${activeTab}"]`);
    if (!activeEl) return;
    const cRect = container.getBoundingClientRect();
    const tRect = activeEl.getBoundingClientRect();
    if (tRect.left < cRect.left) {
      container.scrollLeft -= cRect.left - tRect.left + 4;
    } else if (tRect.right > cRect.right) {
      container.scrollLeft += tRect.right - cRect.right + 4;
    }
  }, [activeTab]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const errorCount = useMemo(
    () => diagnostics.filter((d) => d.severity === 'error').length,
    [diagnostics]
  );
  const warningCount = useMemo(
    () => diagnostics.filter((d) => d.severity !== 'error').length,
    [diagnostics]
  );
  const foreignCount = foreignDiagnostics.length;

  const testBadge = useMemo<{
    badge?: string | number;
    badgeKind?: 'error' | 'success' | 'foreign' | 'neutral';
  }>(() => {
    if (testCases.length === 0) return {};
    let ran = 0;
    let passed = 0;
    for (const tc of testCases) {
      const res = testResults[tc.id];
      if (!res) continue;
      ran += 1;
      if (res.passed) passed += 1;
    }
    if (ran === 0) {
      return { badge: testCases.length, badgeKind: 'neutral' };
    }
    const hasFail = passed < ran;
    return {
      badge: `${passed}/${testCases.length}`,
      badgeKind: hasFail ? 'error' : 'success',
    };
  }, [testCases, testResults]);

  const tabs = useMemo(() => {
    const core: Array<{
      id: DockTabId;
      label: string;
      tag?: string;
      icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
      badge?: string | number;
      badgeKind?: 'error' | 'success' | 'foreign' | 'neutral';
    }> = [
      { id: 'console', label: 'Console', icon: Terminal },
      {
        id: 'tests',
        label: 'Test Cases',
        tag: 'Beta',
        icon: FlaskConical,
        badge: testBadge.badge,
        badgeKind: testBadge.badgeKind,
      },
      {
        id: 'problems',
        label: 'Problems',
        icon: AlertCircle,
        badge: errorCount + warningCount + foreignCount || undefined,
        badgeKind: errorCount > 0 ? 'error' : foreignCount > 0 ? 'foreign' : 'neutral',
      },
      { id: 'step', label: 'Step & Memory', icon: GitBranch },
      { id: 'assembly', label: 'Assembly', icon: Cpu },
    ];

    if (activeLanguage === 'sql') {
      core.push({ id: 'sql', label: 'SQL Results', icon: Database, badge: sqlResults.length || undefined });
    }
    if (activeLanguage === 'html') {
      core.push({ id: 'preview', label: 'Live Preview', icon: Eye });
    }
    return core;
  }, [
    activeLanguage,
    errorCount,
    warningCount,
    foreignCount,
    sqlResults.length,
    testBadge.badge,
    testBadge.badgeKind,
  ]);

  const handleCopyConsole = async () => {
    const combined = [stdout, stderr].filter(Boolean).join('\n');
    if (!combined) return;
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(combined);
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 1200);
    } catch {
      toast.error('Failed to copy console output to clipboard.');
    }
  };

  return (
    <section
      aria-label="Inspection Dock"
      data-testid="bottom-dock"
      className="v3-panel-enter flex h-full min-h-0 w-full flex-col overflow-hidden rounded-none bg-[var(--bg-surface)] text-[var(--text-primary)] lg:rounded-[10px] lg:border lg:border-[var(--border-subtle)]"
    >
      {/* Draggable Dock Header Bar (44px mobile / 36px desktop) */}
      <div
        data-testid="bottom-dock-header"
        onPointerDown={(e) => {
          if (isMobile || !onHeaderDragDelta) return;
          if ((e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragStartYRef.current = e.clientY;
        }}
        onPointerMove={(e) => {
          if (dragStartYRef.current === null || !onHeaderDragDelta) return;
          const delta = e.clientY - dragStartYRef.current;
          if (delta !== 0) {
            dragStartYRef.current = e.clientY;
            onHeaderDragDelta(delta);
          }
        }}
        onPointerUp={(e) => {
          if (dragStartYRef.current === null) return;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          dragStartYRef.current = null;
          onHeaderDragEnd?.();
        }}
        style={!isMobile && onHeaderDragDelta ? { touchAction: 'none' } : undefined}
        className={`flex min-h-[44px] md:min-h-0 md:h-9 shrink-0 items-center justify-between gap-1.5 md:gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 md:px-2.5 ${
          !isMobile && onHeaderDragDelta ? 'cursor-ns-resize' : ''
        }`}
      >
        {/* Matte Tab Strip */}
        <div
          ref={tabStripRef}
          className="no-scrollbar flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1"
        >
          {tabs.map(({ id, label, tag, icon: Icon, badge, badgeKind }) => {
            const active = activeTab === id && !isMinimized;
            return (
              <button
                key={id}
                type="button"
                data-testid={`dock-tab-${id}`}
                onClick={() => onSelectTab(id)}
                className={`relative inline-flex min-h-[44px] md:min-h-0 md:h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2.5 text-[12px] md:text-[12.5px] font-medium transition-colors duration-150 ${
                  active
                    ? 'bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="v3-tab-indicator pointer-events-none absolute inset-x-1.5 bottom-0 h-[2px] rounded-[4px] bg-[var(--accent)]"
                  />
                )}
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${
                    active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                  }`}
                  strokeWidth={1.75}
                />
                <span>{label}</span>
                {tag && (
                  <span className="rounded-[4px] border border-[color-mix(in_srgb,var(--accent)_35%,var(--border-subtle))] bg-[var(--accent-subtle)] px-1.5 py-0.5 text-[10.5px] font-medium leading-none text-[var(--accent)]">
                    {tag}
                  </span>
                )}
                {badge !== undefined && (
                  <span
                    className={`rounded-[4px] px-1.5 font-mono text-[11px] leading-4 tabular-nums ${
                      badgeKind === 'error'
                        ? 'bg-[var(--status-error)] text-[var(--accent-fg)]'
                        : badgeKind === 'success'
                          ? 'bg-[var(--status-success)] text-[var(--accent-fg)]'
                          : badgeKind === 'foreign'
                            ? 'bg-[var(--diag-foreign-bg)] text-[var(--diag-foreign)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Right Dock Utilities */}
        <div
          className={`flex shrink-0 items-center gap-1 md:gap-1.5 ${
            activeTab === 'console' && !isMinimized
              ? 'border-l border-[var(--border-subtle)] pl-1.5 md:border-l-0 md:pl-0'
              : ''
          }`}
        >
          {exitCode !== null && (
            <span
              data-testid="dock-status-badge"
              className="hidden sm:inline-flex shrink-0 items-center overflow-hidden rounded-[6px] border border-[var(--border-subtle)] font-mono text-[11px] leading-none tabular-nums"
            >
              <span
                className={`inline-flex items-center gap-1 px-2 py-1 font-medium ${
                  exitCode === 0
                    ? 'text-[var(--status-success)]'
                    : 'text-[var(--status-error)]'
                }`}
                style={{
                  backgroundColor:
                    exitCode === 0
                      ? 'color-mix(in srgb, var(--status-success) 12%, transparent)'
                      : 'color-mix(in srgb, var(--status-error) 12%, transparent)',
                }}
              >
                {exitCode === 0 ? (
                  <CheckCircle2 className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                ) : (
                  <XCircle className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                )}
                <span>Exit {exitCode}</span>
              </span>
              {executionTimeMs !== null && (
                <span className="border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-[var(--text-secondary)]">
                  {executionTimeMs}ms
                </span>
              )}
            </span>
          )}

          {activeTab === 'console' && !isMinimized && (
            <>
              <button
                type="button"
                data-testid="toggle-batch-stdin-btn"
                aria-label="Toggle batch stdin"
                aria-pressed={showBatchDrawer}
                title="Pre-filled stdin sent when program starts"
                onClick={() => setShowBatchDrawer((prev) => !prev)}
                className={`inline-flex min-h-[44px] min-w-[44px] sm:min-w-0 md:min-h-0 md:h-7 md:w-7 2xl:w-auto shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[6px] border px-2 md:px-0 2xl:px-2 text-[12px] font-medium transition-colors ${
                  showBatchDrawer
                    ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Terminal className="h-3.5 w-3.5 md:h-3 md:w-3 shrink-0" strokeWidth={1.75} />
                <span className="hidden sm:inline md:hidden">stdin</span>
                <span className="hidden 2xl:inline">Batch&nbsp;stdin</span>
              </button>
              <button
                type="button"
                title={copied ? 'Copied' : 'Copy console output'}
                onClick={() => void handleCopyConsole()}
                className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded-[6px]"
              >
                <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                title="Clear console"
                data-testid="clear-console-btn"
                onClick={onClearOutput}
                className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-7 md:w-7 items-center justify-center rounded-[6px]"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </>
          )}

          {!isMobile && (
            <>
              <button
                type="button"
                title="Pull Up / Expand Dock"
                data-testid="dock-expand-btn"
                onClick={onExpandMax}
                className="vesper-icon-ghost inline-flex h-7 w-7 items-center justify-center rounded-[6px]"
              >
                <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                title={isMinimized ? 'Restore Dock' : 'Minimize Dock to Bar'}
                data-testid="dock-minimize-btn"
                onClick={onToggleMinimize}
                className="vesper-icon-ghost inline-flex h-7 w-7 items-center justify-center rounded-[6px]"
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${isMinimized ? 'rotate-180' : ''}`}
                  strokeWidth={1.75}
                />
              </button>
              <button
                type="button"
                title="Hide Bottom Dock (Ctrl+J)"
                data-testid="dock-hide-btn"
                onClick={onHideDock}
                className="vesper-icon-ghost inline-flex h-7 w-7 items-center justify-center rounded-[6px]"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Active Tab Body */}
      {!isMinimized && (
        <div className="min-h-0 flex-1 overflow-hidden">
          {activeTab === 'console' && (
            <ConsoleTab
              status={compilerStatus}
              stdout={stdout}
              stderr={stderr}
              exitCode={exitCode}
              executionTimeMs={executionTimeMs}
              waitingForStdin={waitingForStdin}
              batchStdin={batchStdin}
              onChangeBatchStdin={onChangeBatchStdin}
              onSendInteractiveStdin={onSendInteractiveStdin}
              onAskAiExplain={onAskAiExplain}
              showBatchDrawer={showBatchDrawer}
              onToggleBatchDrawer={() => setShowBatchDrawer((prev) => !prev)}
            />
          )}

          {activeTab === 'tests' && (
            <TestCasesTab
              activeFile={activeFile}
              files={files}
              testCases={testCases}
              results={testResults}
              onChangeTestCases={onChangeTestCases ?? (() => {})}
              onChangeResults={onChangeTestResults ?? (() => {})}
              cppStandard={cppStandard}
              cppOptimization={cppOptimization}
              cppSanitizer={cppSanitizer}
              warningsAsErrors={warningsAsErrors}
              buildMode={buildMode}
              pseudocodeDialect={pseudocodeDialect}
              capabilities={capabilities}
              onGenerateWithAi={onGenerateTestsWithAi ?? (() => {})}
              onSendFailingToAutoFix={onSendFailingTestsToAutoFix ?? (() => {})}
              onAskSocraticTutor={onAskSocraticTutorAboutTests ?? (() => {})}
            />
          )}

          {activeTab === 'problems' && (
            <ProblemsTab
              diagnostics={diagnostics}
              foreignDiagnostics={foreignDiagnostics}
              onJumpToLocation={onJumpToLocation}
              onSwitchLanguage={onSwitchLanguage}
              onConvertWithAi={onConvertWithAi}
              onFixWithAi={onFixWithAi}
            />
          )}

          {activeTab === 'step' && (
            <StepMemoryTab
              dbg={debuggerState}
              onStartDebug={onStartDebug}
              onJumpToLine={(line, fileName) => onJumpToLocation(line, 1, fileName)}
              activeLanguage={activeLanguage}
              capabilities={capabilities}
              capabilitiesResolved={capabilitiesResolved}
            />
          )}

          {activeTab === 'assembly' && (
            <AssemblyTab
              assembly={assembly}
              onFetchAssembly={onFetchAssembly}
              highlightedSourceLine={highlightedSourceLine}
              onHoverSourceLine={onHoverSourceLine}
              onJumpToSourceLine={(line) => onJumpToLocation(line, 1)}
            />
          )}

          {activeTab === 'sql' && <SqlResultsTab results={sqlResults} stderr={stderr} />}

          {activeTab === 'preview' && <LivePreviewTab htmlCode={activeCode} />}
        </div>
      )}
    </section>
  );
};
