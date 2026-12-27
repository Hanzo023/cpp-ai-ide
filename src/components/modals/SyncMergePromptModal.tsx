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
      <div
        className="absolute inset-0 backdrop-blur-[2px]"
        style={{ backgroundColor: 'color-mix(in srgb, var(--ambient-base) 68%, transparent)' }}
      />

      <div className="v3-glass-chrome v3-panel-enter relative z-10 flex max-h-[90dvh] w-full max-w-[min(480px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-[var(--glass-border)] text-[var(--text-primary)] shadow-overlay">
        {/* Header */}
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[rgba(214,222,234,0.56)] px-4 py-3 dark:bg-[rgba(16,23,34,0.42)]">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Other devices found on your account
          </h2>
          <p className="mt-1 text-xs leading-4 text-[var(--text-secondary)]">
            Choose whether <span className="font-medium text-[var(--text-primary)]">{currentDeviceLabel}</span>{' '}
            ({currentFileCount} {currentFileCount === 1 ? 'file' : 'files'}) should share one
            workspace across devices or stay separate.
          </p>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-xs">
          {/* Detected Devices */}
          {otherDevices.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                Synced devices
              </div>
              <ul className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[rgba(222,230,240,0.58)] dark:bg-[rgba(16,23,34,0.44)]">
                {otherDevices.map((dev) => (
                  <li
                    key={dev.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-[var(--glass-hover-bg)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--text-primary)]">
                        {dev.label}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">{dev.platform}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[rgba(226,232,241,0.58)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)] dark:bg-[rgba(9,16,28,0.45)]">
                        {dev.fileCount} {dev.fileCount === 1 ? 'file' : 'files'}
                      </span>
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[rgba(220,228,239,0.46)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] dark:bg-[rgba(9,16,28,0.32)]">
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
              className="v3-run-btn flex min-h-[44px] w-full items-start gap-3 rounded-lg border border-[color-mix(in_srgb,white_26%,var(--accent))] bg-[var(--accent)] px-3 py-2.5 text-left text-[var(--accent-fg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.24)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" strokeWidth={1.75} />
              ) : (
                <GitMerge className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold">Merge files across devices</div>
                <div className="mt-0.5 text-[11px] leading-4 opacity-90">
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
              className="v3-interactive flex min-h-[44px] w-full items-start gap-3 rounded-lg border bg-[rgba(222,230,240,0.62)] px-3 py-2.5 text-left text-[var(--text-primary)] hover:bg-[var(--glass-hover-bg)] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[rgba(210,232,255,0.06)]"
            >
              <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-secondary)]" strokeWidth={1.75} />
              <div className="min-w-0">
                <div className="text-xs font-semibold">Keep this device separate</div>
                <div className="mt-0.5 text-[11px] leading-4 text-[var(--text-secondary)]">
                  Store this device&apos;s files in its own cloud bucket. Pull or merge individual
                  files later if you want.
                </div>
              </div>
            </button>
          </div>

          {/* Safety & Ask-Once Guarantee */}
          <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[rgba(222,230,240,0.58)] px-3 py-2 text-[11px] leading-4 text-[var(--text-secondary)] dark:bg-[rgba(16,23,34,0.44)]">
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
