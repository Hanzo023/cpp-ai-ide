import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Globe, Monitor, Smartphone, Tablet } from 'lucide-react';

// =============================================================================
// Settings UI Primitives — 21st.dev Layered Concentric Workbench Controls
// L1 modal shell -> L2 rounded-xl card / inset track -> L3 raised active thumb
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
  <section data-testid={testId} className="space-y-2.5">
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div className="min-w-0">
        <h3 className="font-sans text-[14px] font-semibold leading-snug tracking-[-0.01em] text-[var(--text-primary)]">
          {title}
        </h3>
        {description && (
          <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
            {description}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
    <div className="overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 divide-y divide-[var(--border-subtle)]">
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
    className={`flex min-h-[58px] flex-col gap-2.5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 ${className}`}
  >
    <div className="min-w-0 flex-1">
      <div className="font-sans text-[14px] font-medium leading-snug text-[var(--text-primary)]">
        {label}
      </div>
      {description && (
        <div className="mt-0.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {description}
        </div>
      )}
    </div>
    <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
      {control}
    </div>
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
          className="v3-glass-switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-[2px] transition-colors duration-150 before:absolute before:-inset-2.5 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/45 disabled:cursor-not-allowed disabled:opacity-50 md:before:hidden"
        >
          <span
            className={`inline-block h-[18px] w-[18px] rounded-full shadow-sm transition-transform duration-150 ease-out ${
              checked
                ? 'translate-x-5 bg-[var(--accent-fg)]'
                : 'translate-x-0 bg-[var(--text-secondary)]'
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
  disabled?: boolean;
  title?: string;
}

export interface SettingsSegmentedProps<T extends string> {
  value: T;
  options: Array<SettingsSegmentedOption<T>>;
  disabled?: boolean;
  ariaLabel?: string;
  onChange: (value: T) => void;
}

export function SettingsSegmented<T extends string>({
  value,
  options,
  disabled = false,
  ariaLabel,
  onChange,
}: SettingsSegmentedProps<T>): React.ReactElement {
  return (
    <fieldset
      aria-label={ariaLabel}
      className="no-scrollbar m-0 inline-flex min-w-0 max-w-full gap-1 overflow-x-auto rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[12.5px]"
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            disabled={disabled || Boolean(opt.disabled)}
            title={opt.title}
            data-testid={opt.testId}
            onClick={() => onChange(opt.id)}
            className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[5px] border px-2.5 py-1 font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[28px] ${
              active
                ? 'border-[var(--border-strong)]/40 bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

export interface SettingsSelectOption<T extends string> {
  value: T;
  label: string;
}

export interface SettingsSelectProps<T extends string> {
  id?: string;
  value: T;
  options: Array<SettingsSelectOption<T>>;
  onChange: (value: T) => void;
  ariaLabel: string;
  disabled?: boolean;
  fullWidth?: boolean;
  minWidthClass?: string;
  tabularNums?: boolean;
  testId?: string;
}

export function SettingsSelect<T extends string>({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  fullWidth = false,
  minWidthClass = 'min-w-[120px]',
  tabularNums = false,
  testId,
}: SettingsSelectProps<T>): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const estimatedHeight = Math.min(options.length * 34 + 12, 260);
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
      setMenuPos({
        top: openUp ? rect.top - 6 : rect.bottom + 6,
        left: rect.left,
        width: Math.max(rect.width, 128),
        openUp,
      });
    };
    updatePosition();
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, options.length]);

  return (
    <div className={fullWidth ? 'relative w-full' : 'relative inline-block'}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid={testId}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        className={`inline-flex min-h-[44px] items-center justify-between gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 font-sans text-[13.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 md:min-h-[36px] ${
          fullWidth ? 'w-full' : minWidthClass
        } ${tabularNums ? 'tabular-nums' : ''}`}
      >
        <span className="truncate">{selectedOption?.label ?? value}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </button>

      {open &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={`${ariaLabel} options`}
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              minWidth: menuPos.width,
              maxWidth: 'calc(100vw - 24px)',
              transform: menuPos.openUp ? 'translateY(-100%)' : undefined,
              zIndex: 9999,
            }}
            className="v3-glass-popover v3-panel-enter max-h-64 overflow-y-auto rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 shadow-xl"
          >
            {options.map((opt) => {
              const selected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex min-h-[36px] w-full items-center justify-between gap-2 rounded-[5px] px-2.5 py-1 text-left font-sans text-[13px] transition-colors md:min-h-[30px] ${
                    tabularNums ? 'tabular-nums' : ''
                  } ${
                    selected
                      ? 'bg-[var(--accent-subtle)] font-medium text-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {selected && (
                    <Check
                      className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}

export interface SettingsCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
  ariaLabel?: string;
}

export const SettingsCheckbox: React.FC<SettingsCheckboxProps> = ({
  checked,
  onChange,
  testId,
  ariaLabel,
}) => (
  <span className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center">
    <input
      type="checkbox"
      checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      onChange={(e) => onChange(e.target.checked)}
      className="peer sr-only"
    />
    <span
      aria-hidden="true"
      className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] border transition-colors duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]/50 ${
        checked
          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
          : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-transparent hover:border-[var(--accent)]/60'
      }`}
    >
      <Check className="h-3 w-3" strokeWidth={2.5} />
    </span>
  </span>
);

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
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-[6px] border transition-colors duration-150 ${
        active
          ? 'border-[color-mix(in_srgb,var(--accent)_40%,var(--border-subtle))] bg-[var(--bg-active-row)] text-[var(--accent)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
      }`}
    >
      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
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
