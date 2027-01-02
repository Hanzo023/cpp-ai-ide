import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, ExternalLink, Lock, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { getLanguageDefinition } from '@shared/languages';
import { buildShareUrl, type ShareUrlResult } from '@shared/shareCodec';
import type { StarterTemplate } from '@shared/starterTemplates';
import type { WorkspaceFile } from '@shared/types';
import { SettingsCheckbox } from '@/components/modals/settings/SettingsPrimitives';

export type TemplatesShareTab = 'templates' | 'share';

export interface TemplatesAndShareModalProps {
  open: boolean;
  initialTab?: TemplatesShareTab;
  onClose: () => void;
  activeFile: WorkspaceFile | null;
  batchStdin: string;
  onCreateFromTemplate?: (template: StarterTemplate) => Promise<void>;
  onReplaceActiveWithTemplate?: (template: StarterTemplate) => void;
}

export const TemplatesAndShareModal: React.FC<TemplatesAndShareModalProps> = ({
  open,
  onClose,
  activeFile,
  batchStdin,
}) => {
  const hasStdin = batchStdin.trim().length > 0;
  const [includeStdin, setIncludeStdin] = useState<boolean>(() => hasStdin);
  const [shareResult, setShareResult] = useState<ShareUrlResult | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [encodingShare, setEncodingShare] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const wasOpenRef = useRef(false);
  const copyResetTimerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setIncludeStdin(batchStdin.trim().length > 0);
      setCopiedLink(false);
      setShareError(null);
    }
    wasOpenRef.current = open;
  }, [open, batchStdin]);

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

  useEffect(() => {
    if (!open) return;
    if (!activeFile) {
      setShareResult(null);
      setShareError('Open or create a file first to create a share link.');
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
            err instanceof Error ? err.message : 'Unable to create a share link for this file.'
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
  }, [open, activeFile, includeStdin, batchStdin]);

  const handleCopyShareUrl = useCallback(async () => {
    if (!shareResult) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareResult.url);
      } else if (inputRef.current) {
        inputRef.current.select();
        document.execCommand('copy');
      } else {
        throw new Error('Clipboard is unavailable in this browser.');
      }
      setCopiedLink(true);
      toast.success(`Link copied for ${shareResult.payload.name}`);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setCopiedLink(false);
        copyResetTimerRef.current = null;
      }, 2200);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to copy link.');
    }
  }, [shareResult]);

  if (!open) return null;

  const activeLangDef = activeFile ? getLanguageDefinition(activeFile.language) : null;
  const isVeryLongUrl = Boolean(shareResult && shareResult.urlLength > 8000);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeFile ? `Share ${activeFile.name}` : 'Share link'}
      data-testid="templates-share-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
    >
      <button
        type="button"
        aria-label="Close share dialog"
        tabIndex={-1}
        className="v3-modal-backdrop absolute inset-0 cursor-default border-0 p-0"
        onClick={onClose}
      />

      <div className="v3-glass-modal v3-panel-enter relative z-10 flex w-full max-w-[468px] flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
              {activeFile ? `Share ${activeFile.name}` : 'Share file'}
            </h2>
            {activeLangDef && (
              <span className="shrink-0 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--text-secondary)]">
                {activeLangDef.name}
              </span>
            )}
          </div>

          <button
            type="button"
            aria-label="Close share dialog"
            data-testid="close-templates-share-btn"
            onClick={onClose}
            className="vesper-icon-ghost inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 bg-[var(--bg-surface)] px-5 py-4">
          <p className="text-[13px] leading-[1.45] text-[var(--text-secondary)]">
            Anyone with this link can open a copy of your code without overwriting their own
            workspace.
          </p>

          {/* Inline link + copy bar */}
          {shareError ? (
            <div className="flex items-start gap-2.5 rounded-[8px] border border-[color-mix(in_srgb,var(--status-error)_40%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-error)_10%,var(--bg-elevated))] px-3.5 py-3 text-[13px] leading-relaxed text-[var(--status-error)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{shareError}</span>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <input
                  ref={inputRef}
                  type="text"
                  readOnly
                  aria-label="Share link"
                  data-testid="share-url-output"
                  value={
                    encodingShare ? 'Generating link...' : (shareResult?.url ?? '')
                  }
                  onFocus={(e) => e.currentTarget.select()}
                  className="h-10 w-full truncate rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 font-mono text-[12.5px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <button
                type="button"
                data-testid="copy-share-url-btn"
                disabled={!shareResult || encodingShare}
                onClick={() => void handleCopyShareUrl()}
                className="v3-glass-primary-btn inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[6px] px-3.5 text-[13px] font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {encodingShare ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                ) : copiedLink ? (
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                ) : (
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                <span>{copiedLink ? 'Copied' : 'Copy link'}</span>
              </button>

              {shareResult && !encodingShare && (
                <a
                  href={shareResult.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open link in new tab"
                  aria-label="Open link in new tab"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  <ExternalLink className="h-4 w-4" strokeWidth={1.75} />
                </a>
              )}
            </div>
          )}

          {/* Optional program input toggle */}
          <label
            className={`flex items-center justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5 ${
              hasStdin ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'
            }`}
          >
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--text-primary)]">
                Include program input
              </div>
              <div className="text-[12px] text-[var(--text-muted)]">
                {hasStdin
                  ? 'Attaches your current Console input to the link'
                  : 'No input entered in Console'}
              </div>
            </div>
            <SettingsCheckbox
              checked={includeStdin && hasStdin}
              ariaLabel="Include program input"
              onChange={(checked) => {
                if (hasStdin) setIncludeStdin(checked);
              }}
            />
          </label>

          {/* Show warning only when URL is genuinely long */}
          {isVeryLongUrl && (
            <div className="flex items-start gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--status-warning)_35%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--status-warning)_10%,var(--bg-elevated))] px-3 py-2 text-[12px] text-[var(--status-warning)]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>This link is very long and may be trimmed by some chat apps.</span>
            </div>
          )}
        </div>

        {/* Quiet Footer */}
        <div className="flex items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 px-5 py-3 text-[12px] text-[var(--text-muted)]">
          <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          <span>Code is stored in the link itself and never uploaded to a server.</span>
        </div>
      </div>
    </div>
  );
};
