import type React from 'react';
import { Globe, Monitor, Smartphone, Tablet } from 'lucide-react';

// =============================================================================
// Settings UI Primitives (21st.dev @aadixc0de/settings-panel & @f0rextasy/session-list)
// Strictly adheres to UI-SPEC.md semantic tokens (Dark & Light parity, zero hex)
// =============================================================================

export interface SettingsSectionProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
}

export const SettingsSection: React.FC<SettingsSectionProps> = ({
  title,
  description,
  action,
  children,
  testId,
}) => (
  <section data-testid={testId} className="space-y-2">
    <div className="flex flex-wrap items-end justify-between gap-2 px-0.5">
      <div className="min-w-0">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
          {title}
        </h3>
        {description && (
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{description}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
    <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85">
      {children}
    </div>
  </section>
);

export interface SettingsRowProps {
  label: string;
  description?: string;
  control: React.ReactNode;
  className?: string;
}

export const SettingsRow: React.FC<SettingsRowProps> = ({
  label,
  description,
  control,
  className = '',
}) => (
  <div
    className={`flex min-h-[52px] flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4 ${className}`}
  >
    <div className="min-w-0 flex-1">
      <div className="text-[13px] font-medium leading-snug text-[var(--text-primary)]">{label}</div>
      {description && (
        <div className="mt-0.5 text-xs leading-4 text-[var(--text-secondary)]">{description}</div>
      )}
    </div>
    <div className="flex shrink-0 items-center gap-2">{control}</div>
  </div>
);

export interface SettingsSwitchRowProps {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  testId?: string;
  onToggle: () => void;
  trailing?: React.ReactNode;
}

export const SettingsSwitchRow: React.FC<SettingsSwitchRowProps> = ({
  label,
  description,
  checked,
  disabled = false,
  testId,
  onToggle,
  trailing,
}) => (
  <SettingsRow
    label={label}
    description={description}
    control={
      <>
        {trailing}
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={label}
          disabled={disabled}
          data-testid={testId}
          onClick={onToggle}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            checked
              ? 'border-[var(--accent)] bg-[var(--accent)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 rounded-full transition-transform ${
              checked
                ? 'translate-x-5 bg-[var(--accent-fg)]'
                : 'translate-x-1 bg-[var(--text-secondary)]'
            }`}
          />
        </button>
      </>
    }
  />
);

export interface SettingsSegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  testId?: string;
}

export interface SettingsSegmentedProps<T extends string> {
  value: T;
  options: Array<SettingsSegmentedOption<T>>;
  disabled?: boolean;
  onChange: (value: T) => void;
}

export function SettingsSegmented<T extends string>({
  value,
  options,
  disabled = false,
  onChange,
}: SettingsSegmentedProps<T>): React.ReactElement {
  return (
    <div className="inline-flex gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            disabled={disabled}
            data-testid={opt.testId}
            onClick={() => onChange(opt.id)}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-all disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[28px] ${
              active
                ? 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export const DevicePlatformTile: React.FC<{ platform: string; active?: boolean }> = ({
  platform,
  active = false,
}) => {
  const lower = platform.toLowerCase();
  const Icon =
    lower.includes('android') || lower.includes('iphone')
      ? Smartphone
      : lower.includes('ipad') || lower.includes('tablet')
        ? Tablet
        : lower.includes('win') || lower.includes('mac') || lower.includes('linux')
          ? Monitor
          : Globe;

  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
        active
          ? 'border-[var(--accent)] bg-[var(--bg-active-row)] text-[var(--accent)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
      }`}
    >
      <Icon className="h-4 w-4" strokeWidth={1.75} />
    </span>
  );
};

export function normalizeMatchPath(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase();
}

export function formatShortDate(ts: number | null): string {
  if (!ts || !Number.isFinite(ts)) return 'On first save';
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return 'Active';
  }
}

export function formatRelativeTime(ts: number | null): string {
  if (!ts || !Number.isFinite(ts)) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d ago`;
  return formatShortDate(ts);
}

export function truncatePreview(content: string, maxLines = 8, maxChars = 420): string {
  const lines = content.split(/\r?\n/);
  const head = lines.slice(0, maxLines).join('\n');
  const clipped = head.length > maxChars ? `${head.slice(0, maxChars)}…` : head;
  return lines.length > maxLines ? `${clipped}\n… (${lines.length - maxLines} more lines)` : clipped;
}
