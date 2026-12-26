import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Database,
  Eye,
  GitBranch,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AssemblyResult,
  CapabilitiesResponse,
  CompilerDiagnostic,
  ForeignSyntaxDiagnostic,
  SqlResultSet,
  SupportedLanguageId,
} from '@shared/types';
import type { CompilerStatus, DockTabId, UseDebuggerResult } from '@/types/workbench';
import { AssemblyTab } from './AssemblyTab';
import { ConsoleTab } from './ConsoleTab';
import { LivePreviewTab } from './LivePreviewTab';
import { ProblemsTab } from './ProblemsTab';
import { SqlResultsTab } from './SqlResultsTab';
import { StepMemoryTab } from './StepMemoryTab';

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

  const tabs = useMemo(() => {
    const core: Array<{
      id: DockTabId;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: string | number;
      badgeKind?: 'error' | 'foreign' | 'neutral';
    }> = [
      { id: 'console', label: 'Console', icon: Terminal },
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
  }, [activeLanguage, errorCount, warningCount, foreignCount, sqlResults.length]);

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
      className="flex h-full min-h-0 w-full flex-col rounded-none bg-[var(--bg-surface)] text-[var(--text-primary)]"
    >
      {/* Draggable Dock Header Bar (32px-34px) */}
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
        className={`flex min-h-[44px] md:min-h-0 md:h-[34px] shrink-0 items-center justify-between gap-1 md:gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 md:px-2 ${
          !isMobile && onHeaderDragDelta ? 'cursor-ns-resize' : ''
        }`}
      >
        {/* Scrollable Tab Strip */}
        <div
          ref={tabStripRef}
          className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
        >
          {tabs.map(({ id, label, icon: Icon, badge, badgeKind }) => {
            const active = activeTab === id && !isMinimized;
            return (
              <button
                key={id}
                type="button"
                data-testid={`dock-tab-${id}`}
                onClick={() => onSelectTab(id)}
                className={`relative inline-flex min-h-[44px] md:min-h-0 md:h-[30px] shrink-0 items-center gap-1 md:gap-1.5 whitespace-nowrap rounded px-2 md:px-2.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {active && (
                  <span className="absolute inset-x-1 bottom-0 h-[2px] bg-[var(--accent)]" />
                )}
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{label}</span>
                {badge !== undefined && (
                  <span
                    className={`rounded px-1 font-mono text-[10px] leading-4 tabular-nums ${
                      badgeKind === 'error'
                        ? 'bg-[var(--status-error)] text-[var(--accent-fg)]'
                        : badgeKind === 'foreign'
                          ? 'bg-[var(--diag-foreign-bg)] text-[var(--diag-foreign)]'
                          : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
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
          className={`flex shrink-0 items-center gap-0.5 md:gap-1 ${
            activeTab === 'console' && !isMinimized
              ? 'border-l border-[var(--border-subtle)] pl-1 md:border-l-0 md:pl-0'
              : ''
          }`}
        >
          {exitCode !== null && (
            <span
              className={`hidden sm:inline-block rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                exitCode === 0
                  ? 'text-[var(--status-success)]'
                  : 'text-[var(--status-error)]'
              }`}
            >
              exit {exitCode}
              {executionTimeMs !== null ? ` · ${executionTimeMs}ms` : ''}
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
                className={`inline-flex min-h-[44px] md:min-h-0 md:h-6 shrink-0 items-center whitespace-nowrap rounded border px-2 md:px-1.5 text-[11px] ${
                  showBatchDrawer
                    ? 'border-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="hidden sm:inline">Batch&nbsp;</span>
                <span>stdin</span>
              </button>
              <button
                type="button"
                title={copied ? 'Copied' : 'Copy console output'}
                onClick={() => void handleCopyConsole()}
                className="inline-flex min-h-[44px] min-w-[40px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="Clear console"
                data-testid="clear-console-btn"
                onClick={onClearOutput}
                className="inline-flex min-h-[44px] min-w-[40px] md:min-h-0 md:min-w-0 md:h-6 md:w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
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
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title={isMinimized ? 'Restore Dock' : 'Minimize Dock to Bar'}
                data-testid="dock-minimize-btn"
                onClick={onToggleMinimize}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isMinimized ? 'rotate-180' : ''}`} />
              </button>
              <button
                type="button"
                title="Hide Bottom Dock (Ctrl+J)"
                data-testid="dock-hide-btn"
                onClick={onHideDock}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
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
