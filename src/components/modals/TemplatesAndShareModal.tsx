import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  FilePlus2,
  Link2,
  RefreshCw,
  Search,
  Share2,
  Terminal,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { getLanguageDefinition } from '@shared/languages';
import {
  MAX_SHARE_DECODED_BYTES,
  buildShareUrl,
  type ShareUrlResult,
} from '@shared/shareCodec';
import {
  CURATED_STARTER_TEMPLATES,
  STARTER_TEMPLATE_CATEGORIES,
  type StarterTemplate,
  type StarterTemplateCategory,
} from '@shared/starterTemplates';
import type { WorkspaceFile } from '@shared/types';

export type TemplatesShareTab = 'templates' | 'share';

export interface TemplatesAndShareModalProps {
  open: boolean;
  initialTab?: TemplatesShareTab;
  onClose: () => void;
  activeFile: WorkspaceFile | null;
  batchStdin: string;
  onCreateFromTemplate: (template: StarterTemplate) => Promise<void>;
  onReplaceActiveWithTemplate: (template: StarterTemplate) => void;
}

function formatByteCount(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const TemplatesAndShareModal: React.FC<TemplatesAndShareModalProps> = ({
  open,
  initialTab = 'templates',
  onClose,
  activeFile,
  batchStdin,
  onCreateFromTemplate,
  onReplaceActiveWithTemplate,
}) => {
  const [activeTab, setActiveTab] = useState<TemplatesShareTab>(initialTab);
  const [category, setCategory] = useState<'all' | StarterTemplateCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    CURATED_STARTER_TEMPLATES[0].id
  );
  const [applyingTemplate, setApplyingTemplate] = useState(false);

  // Share tab state
  const [includeStdin, setIncludeStdin] = useState<boolean>(() => batchStdin.trim().length > 0);
  const [shareResult, setShareResult] = useState<ShareUrlResult | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [encodingShare, setEncodingShare] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const wasOpenRef = useRef(false);
  const copyResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setActiveTab(initialTab);
      setIncludeStdin(batchStdin.trim().length > 0);
      setCopiedLink(false);
      setShareError(null);
    }
    wasOpenRef.current = open;
  }, [open, initialTab, batchStdin]);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CURATED_STARTER_TEMPLATES.filter((tpl) => {
      if (category !== 'all' && tpl.category !== category) return false;
      if (!q) return true;
      return (
        tpl.title.toLowerCase().includes(q) ||
        tpl.subtitle.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.language.toLowerCase().includes(q) ||
        tpl.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [category, searchQuery]);

  const selectedTemplate = useMemo(() => {
    return (
      filteredTemplates.find((t) => t.id === selectedTemplateId) ??
      filteredTemplates[0] ??
      CURATED_STARTER_TEMPLATES[0]
    );
  }, [filteredTemplates, selectedTemplateId]);

  // Generate share permalink whenever Share tab is open and inputs change
  useEffect(() => {
    if (!open || activeTab !== 'share') return;
    if (!activeFile) {
      setShareResult(null);
      setShareError('Open or create a file first to generate a shareable permalink.');
      return;
    }

    let cancelled = false;
    setEncodingShare(true);
    setShareError(null);

    const baseUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}${window.location.search}`
        : 'https://cpp-ai-studio.local/';

    void buildShareUrl(baseUrl, {
      name: activeFile.name,
      language: activeFile.language,
      code: activeFile.content,
      ...(includeStdin && batchStdin.length > 0 ? { stdin: batchStdin } : {}),
    })
      .then((res) => {
        if (!cancelled) {
          setShareResult(res);
          setShareError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setShareResult(null);
          setShareError(
            err instanceof Error ? err.message : 'Unable to encode active file into a share link.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setEncodingShare(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, activeTab, activeFile, includeStdin, batchStdin]);

  const handleCopyShareUrl = useCallback(async () => {
    if (!shareResult) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareResult.url);
      } else {
        throw new Error('Clipboard API unavailable in this browser context.');
      }
      setCopiedLink(true);
      toast.success(`Copied shareable link for ${shareResult.payload.name}`);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setCopiedLink(false);
        copyResetTimerRef.current = null;
      }, 2200);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to copy link to clipboard.'
      );
    }
  }, [shareResult]);

  const handleCreateTemplate = useCallback(async () => {
    if (!selectedTemplate || applyingTemplate) return;
    setApplyingTemplate(true);
    try {
      await onCreateFromTemplate(selectedTemplate);
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Failed to create file from template.'
      );
    } finally {
      setApplyingTemplate(false);
    }
  }, [applyingTemplate, onClose, onCreateFromTemplate, selectedTemplate]);

  const handleReplaceActive = useCallback(() => {
    if (!selectedTemplate || !activeFile) return;
    onReplaceActiveWithTemplate(selectedTemplate);
    onClose();
  }, [activeFile, onClose, onReplaceActiveWithTemplate, selectedTemplate]);

  if (!open) return null;

  const activeLangDef = activeFile ? getLanguageDefinition(activeFile.language) : null;
  const maxBytesKb = Math.round(MAX_SHARE_DECODED_BYTES / 1024);
  const sizeRatio = shareResult
    ? Math.min(100, Math.round((shareResult.rawBytes / MAX_SHARE_DECODED_BYTES) * 100))
    : 0;
  const urlLengthWarning =
    shareResult && shareResult.urlLength > 8000
      ? 'URL exceeds 8,000 characters; some messaging apps may truncate long hashes.'
      : shareResult && shareResult.urlLength > 2000
        ? 'URL is over 2,000 characters; modern browsers handle it cleanly, though legacy proxies may clip.'
        : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Starter Templates and Shareable Links"
      data-testid="templates-share-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <button
        type="button"
        aria-label="Close templates and share dialog"
        tabIndex={-1}
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
        onClick={onClose}
      />

      <div className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(860px,calc(100vw-16px))] flex-col overflow-hidden rounded-[14px] border border-[var(--border-raised)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-overlay">
        {/* Top Modal Header + Mode Switcher */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--accent)]">
              {activeTab === 'templates' ? (
                <BookOpen className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Share2 className="h-4 w-4" strokeWidth={1.75} />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-serif text-[20px] font-medium leading-tight tracking-[-0.015em] text-[var(--text-primary)]">
                {activeTab === 'templates' ? 'Starter Templates' : 'Share Permalink'}
              </h2>
              <p className="truncate text-[12px] text-[var(--text-secondary)]">
                {activeTab === 'templates'
                  ? 'Curated runnable presets for C++23, debugging, SQL, and Cambridge Pseudocode'
                  : 'Zero-backend URL snapshot encoded client-side in #s=...'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div
              role="tablist"
              aria-label="Templates or Share mode"
              className="inline-flex rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-0.5 text-xs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'templates'}
                data-testid="tab-starter-templates"
                onClick={() => setActiveTab('templates')}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[4px] border px-3 font-medium transition-colors md:min-h-[30px] md:px-2.5 ${
                  activeTab === 'templates'
                    ? 'v3-active-pill text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Templates</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'share'}
                data-testid="tab-share-permalink"
                onClick={() => setActiveTab('share')}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[4px] border px-3 font-medium transition-colors md:min-h-[30px] md:px-2.5 ${
                  activeTab === 'share'
                    ? 'v3-active-pill text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Link2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Share Link</span>
              </button>
            </div>

            <button
              type="button"
              aria-label="Close dialog"
              data-testid="templates-share-close-btn"
              onClick={onClose}
              className="vesper-icon-ghost inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] md:min-h-0 md:min-w-0 md:h-8 md:w-8"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Body */}
        {activeTab === 'templates' ? (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {/* Left Column: Search + Category Filter + Template List */}
            <div className="flex shrink-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] md:w-[300px] md:border-b-0 md:border-r">
              <div className="space-y-2 border-b border-[var(--border-subtle)] p-3">
                <div className="flex items-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 focus-within:border-[var(--accent)]">
                  <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.75} />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter templates or language..."
                    data-testid="templates-search-input"
                    className="w-full min-w-0 bg-transparent text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none md:text-xs"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {STARTER_TEMPLATE_CATEGORIES.map((cat) => {
                    const selected = category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        data-testid={`template-cat-${cat.id}`}
                        onClick={() => setCategory(cat.id)}
                        className={`min-h-[34px] rounded-[4px] border px-2 py-1 text-[11.5px] font-medium transition-colors md:min-h-[26px] ${
                          selected
                            ? 'border-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className="max-h-[220px] flex-1 divide-y divide-[var(--border-subtle)] overflow-y-auto md:max-h-none"
                data-testid="starter-templates-list"
              >
                {filteredTemplates.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                    No templates match "{searchQuery}".
                  </div>
                ) : (
                  filteredTemplates.map((tpl) => {
                    const isSelected = tpl.id === selectedTemplate.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        data-testid={`template-item-${tpl.id}`}
                        onClick={() => setSelectedTemplateId(tpl.id)}
                        className={`relative flex min-h-[56px] w-full flex-col gap-1 px-3.5 py-2.5 text-left transition-colors ${
                          isSelected
                            ? 'bg-[var(--bg-active-row)] text-[var(--text-primary)]'
                            : 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {isSelected && (
                          <span
                            aria-hidden="true"
                            className="absolute bottom-1.5 left-0 top-1.5 w-[2px] rounded-full bg-[var(--accent)]"
                          />
                        )}
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                            {tpl.title}
                          </span>
                          <span className="shrink-0 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10.5px] uppercase leading-none text-[var(--text-muted)]">
                            {tpl.language}
                          </span>
                        </div>
                        <span className="line-clamp-1 text-[11.5px] text-[var(--text-secondary)]">
                          {tpl.subtitle}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Column: Selected Template Preview & Actions */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--bg-surface)]">
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                      {selectedTemplate.title}
                    </h3>
                    <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                      {selectedTemplate.description}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span className="rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[var(--text-primary)]">
                      {selectedTemplate.fileName}
                    </span>
                    <span className="rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[var(--text-muted)]">
                      {selectedTemplate.difficulty}
                    </span>
                  </div>
                </div>

                {/* Tags */}
                <div className="flex flex-wrap gap-1.5">
                  {selectedTemplate.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>

                {/* Source Preview */}
                <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                    <span className="truncate">{selectedTemplate.fileName}</span>
                    <span className="shrink-0 tabular-nums text-[var(--text-muted)]">
                      {selectedTemplate.code.split('\n').length} lines
                    </span>
                  </div>
                  <pre className="max-h-[260px] overflow-auto p-3 font-mono text-[12px] leading-[1.55] text-[var(--text-primary)]">
                    <code>{selectedTemplate.code}</code>
                  </pre>
                </div>

                {/* Optional sample stdin / expected output */}
                {(selectedTemplate.stdin || selectedTemplate.expectedStdout) && (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {selectedTemplate.stdin && (
                      <div className="min-w-0 overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                        <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
                          <Terminal className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                          <span>Sample stdin (auto-loaded)</span>
                        </div>
                        <pre className="max-h-24 overflow-auto p-2.5 font-mono text-[11.5px] leading-snug text-[var(--text-primary)]">
                          {selectedTemplate.stdin}
                        </pre>
                      </div>
                    )}
                    {selectedTemplate.expectedStdout && (
                      <div className="min-w-0 overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
                          Expected stdout
                        </div>
                        <pre className="max-h-24 overflow-auto p-2.5 font-mono text-[11.5px] leading-snug text-[var(--text-primary)]">
                          {selectedTemplate.expectedStdout}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Templates Footer Actions */}
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 sm:px-5">
                {activeFile && (
                  <button
                    type="button"
                    data-testid="template-replace-active-btn"
                    onClick={handleReplaceActive}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] md:min-h-[34px]"
                  >
                    <RefreshCw className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Replace {activeFile.name}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={applyingTemplate}
                  data-testid="template-create-file-btn"
                  onClick={() => void handleCreateTemplate()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50 md:min-h-[34px]"
                >
                  <FilePlus2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>{applyingTemplate ? 'Creating...' : 'Create File'}</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* Share Permalink Tab */
          <div className="flex min-h-0 flex-1 flex-col bg-[var(--bg-surface)]">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
              {/* Active Snapshot Summary */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-mono text-[13px] font-medium text-[var(--text-primary)]">
                      {activeFile ? activeFile.name : 'No active file'}
                    </span>
                    {activeLangDef && (
                      <span className="shrink-0 rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                        {activeLangDef.name}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                    Snapshot stays inside the URL hash — never uploaded to any server.
                  </p>
                </div>

                {shareResult && (
                  <div className="flex shrink-0 items-center gap-2 font-mono text-[11.5px] tabular-nums text-[var(--text-secondary)]">
                    <span className="rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5">
                      {shareResult.encoding}
                    </span>
                    <span>
                      {formatByteCount(shareResult.rawBytes)} / {maxBytesKb} KB
                    </span>
                  </div>
                )}
              </div>

              {/* Optional stdin toggle */}
              <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    Include batch standard input (stdin)
                  </div>
                  <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                    {batchStdin.length > 0
                      ? `Attaches ${formatByteCount(new TextEncoder().encode(batchStdin).byteLength)} of stdin so recipients can run immediately.`
                      : 'No stdin currently entered in the Console dock.'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeStdin && batchStdin.length > 0}
                  aria-label="Include batch standard input"
                  disabled={batchStdin.length === 0}
                  data-testid="share-include-stdin-toggle"
                  onClick={() => setIncludeStdin((v) => !v)}
                  className="v3-glass-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-[2px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 before:absolute before:-inset-2.5 before:content-[''] md:before:hidden"
                >
                  <span
                    className={`pointer-events-none inline-block h-[18px] w-[18px] rounded-full shadow-sm transition-transform duration-150 ease-out ${
                      includeStdin && batchStdin.length > 0
                        ? 'translate-x-5 bg-[var(--accent-fg)]'
                        : 'translate-x-0 bg-[var(--text-secondary)]'
                    }`}
                  />
                </button>
              </div>

              {/* Error State */}
              {shareError && (
                <div
                  role="alert"
                  data-testid="share-error-banner"
                  className="flex items-start gap-2 rounded-[8px] border border-[var(--status-error)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs text-[var(--status-error)]"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{shareError}</span>
                </div>
              )}

              {/* Generated URL Output & Size Indicator */}
              {shareResult && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="share-permalink-output"
                      className="text-[12px] font-medium text-[var(--text-secondary)]"
                    >
                      Shareable Permalink
                    </label>
                    <span
                      data-testid="share-url-metrics"
                      className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]"
                    >
                      {shareResult.urlLength.toLocaleString()} chars ·{' '}
                      {formatByteCount(shareResult.encodedBytes)} encoded
                    </span>
                  </div>

                  <textarea
                    id="share-permalink-output"
                    readOnly
                    rows={3}
                    data-testid="share-url-output"
                    value={shareResult.url}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full resize-none rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-2.5 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />

                  {/* Payload Budget Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                      <span>Snapshot budget ({sizeRatio}%)</span>
                      <span>
                        {formatByteCount(shareResult.rawBytes)} / {maxBytesKb} KB max
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                      <div
                        className="h-full rounded-full transition-all duration-150"
                        style={{
                          width: `${Math.max(2, sizeRatio)}%`,
                          backgroundColor:
                            sizeRatio > 85
                              ? 'var(--status-warning)'
                              : 'var(--accent)',
                        }}
                      />
                    </div>
                  </div>

                  {urlLengthWarning && (
                    <div className="flex items-start gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[11.5px] text-[var(--status-warning)]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                      <span>{urlLengthWarning}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Share Footer Actions */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 sm:px-5">
              <span className="text-[11.5px] text-[var(--text-muted)]">
                Opening a shared link creates a new file without overwriting your workspace.
              </span>
              <button
                type="button"
                disabled={!shareResult || encodingShare}
                data-testid="share-copy-link-btn"
                onClick={() => void handleCopyShareUrl()}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[6px] bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-45 md:min-h-[34px]"
              >
                {copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                    <span>Copied Link</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
