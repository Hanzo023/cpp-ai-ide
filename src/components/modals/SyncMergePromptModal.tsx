import type React from 'react';
import { GitMerge, HardDrive, Loader2, ShieldCheck } from 'lucide-react';
import type { DeviceRecord } from '@/services/syncService';

export interface SyncMergePromptModalProps {
  open: boolean;
  currentDeviceLabel: string;
  currentFileCount: number;
  otherDevices: DeviceRecord[];
  busy?: boolean;
  onMerge: () => void;
  onKeepSeparate: () => void;
}

export const SyncMergePromptModal: React.FC<SyncMergePromptModalProps> = ({
  open,
  currentDeviceLabel,
  currentFileCount,
  otherDevices,
  busy = false,
  onMerge,
  onKeepSeparate,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Choose how to sync files on this device"
      data-testid="sync-merge-prompt-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4"
    >
      <div className="v3-modal-backdrop absolute inset-0" />

      <div className="v3-glass-modal v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(480px,calc(100vw-16px))] flex-col overflow-hidden rounded-[10px] border border-[var(--border-strong)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="v3-glass-modal-header shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3.5">
          <h2 className="font-sans text-[18px] font-semibold leading-[1.3] tracking-[-0.02em] text-[var(--text-primary)]">
            Other devices found on your account
          </h2>
          <p className="mt-1 text-xs leading-5 tabular-nums text-[var(--text-secondary)]">
            Choose whether <span className="font-medium text-[var(--text-primary)]">{currentDeviceLabel}</span>{' '}
            ({currentFileCount} {currentFileCount === 1 ? 'file' : 'files'}) should share one
            workspace across devices or stay separate.
          </p>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto bg-[var(--bg-surface)] px-5 py-4 text-xs">
          {/* Detected Devices */}
          {otherDevices.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                Synced devices
              </div>
              <ul className="divide-y divide-[var(--border-subtle)] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                {otherDevices.map((dev) => (
                  <li
                    key={dev.id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 transition-colors duration-150 hover:bg-[var(--bg-hover)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--text-primary)]">
                        {dev.label}
                      </div>
                      <div className="text-[12px] text-[var(--text-muted)]">{dev.platform}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                        {dev.fileCount} {dev.fileCount === 1 ? 'file' : 'files'}
                      </span>
                      <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                        {dev.syncMode === 'merged' ? 'Merged' : 'Separate'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Two Choices */}
          <div className="space-y-2">
            <button
              type="button"
              disabled={busy}
              data-testid="sync-prompt-merge-btn"
              onClick={onMerge}
              className="v3-run-btn v3-glass-primary-btn flex min-h-[44px] w-full items-start gap-3 rounded-[6px] px-3.5 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} />
              ) : (
                <GitMerge className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold">Merge files across devices</div>
                <div className="mt-0.5 text-[12px] leading-4 opacity-90">
                  Keep one shared workspace synced automatically. Conflicts stay safe with a
                  pre-merge backup snapshot.
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              data-testid="sync-prompt-separate-btn"
              onClick={onKeepSeparate}
              className="v3-glass-btn flex min-h-[44px] w-full items-start gap-3 rounded-[6px] px-3.5 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-60"
            >
              <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
              <div className="min-w-0">
                <div className="text-xs font-semibold">Keep this device separate</div>
                <div className="mt-0.5 text-[12px] leading-4 text-[var(--text-secondary)]">
                  Store this device&apos;s files in its own cloud bucket. Pull or merge individual
                  files later if you want.
                </div>
              </div>
            </button>
          </div>

          {/* Safety & Ask-Once Guarantee */}
          <div className="flex items-start gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2.5 text-[12px] leading-4 text-[var(--text-secondary)]">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-success)]" strokeWidth={1.75} />
            <div>
              <span className="font-medium text-[var(--text-primary)]">
                Pre-merge backup snapshots:
              </span>{' '}
              Every merge saves a restore point before modifying files, and API keys are never
              uploaded. You won&apos;t be asked again on this device — manage or unmerge anytime
              in Settings &rarr; Sync &amp; Devices.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
