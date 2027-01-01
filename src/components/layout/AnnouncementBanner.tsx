import type React from 'react';
import { useEffect, useState } from 'react';
import { AlertTriangle, Info, Megaphone, Wrench, X } from 'lucide-react';
import type { AnnouncementPayload, AnnouncementSeverity } from '@shared/announcements';

export interface AnnouncementBannerProps {
  announcement: AnnouncementPayload;
  onDismiss?: () => void;
  compact?: boolean;
}

const SEVERITY_CONFIG: Record<
  AnnouncementSeverity,
  {
    label: string;
    tokenVar: string;
    icon: React.FC<{ className?: string; strokeWidth?: number }>;
  }
> = {
  info: {
    label: 'Info',
    tokenVar: 'var(--accent)',
    icon: Info,
  },
  update: {
    label: 'Update Notice',
    tokenVar: 'var(--accent)',
    icon: Megaphone,
  },
  maintenance: {
    label: 'Maintenance',
    tokenVar: 'var(--status-warning)',
    icon: Wrench,
  },
  urgent: {
    label: 'Urgent',
    tokenVar: 'var(--status-error)',
    icon: AlertTriangle,
  },
};

export function formatRemainingTime(expiresAt: number | null, now: number = Date.now()): string | null {
  if (expiresAt === null) return null;
  const diffMs = expiresAt - now;
  if (diffMs <= 0) return 'Ending now';
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) {
    return `${totalMinutes}m left`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours}h ${minutes}m left` : `${hours}h left`;
}

export const AnnouncementBanner: React.FC<AnnouncementBannerProps> = ({
  announcement,
  onDismiss,
  compact = false,
}) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    if (announcement.expiresAt === null) return;
    const interval = window.setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [announcement.expiresAt]);

  const config = SEVERITY_CONFIG[announcement.severity] ?? SEVERITY_CONFIG.info;
  const Icon = config.icon;
  const isUrgent = announcement.severity === 'urgent';
  const remaining = formatRemainingTime(announcement.expiresAt, now);
  const canDismiss = announcement.dismissible && Boolean(onDismiss);

  return (
    <div
      role={isUrgent ? 'alert' : 'status'}
      aria-live={isUrgent ? 'assertive' : 'polite'}
      data-testid={compact ? 'auth-announcement-banner' : 'announcement-banner'}
      data-severity={announcement.severity}
      style={{
        backgroundColor: `color-mix(in srgb, ${config.tokenVar} 7%, var(--bg-surface))`,
        borderColor: `color-mix(in srgb, ${config.tokenVar} 34%, var(--border-subtle))`,
        borderLeftWidth: '2px',
        borderLeftColor: config.tokenVar,
      }}
      className={`relative z-30 flex w-full shrink-0 items-start gap-2.5 border text-[var(--text-primary)] ${
        compact
          ? 'rounded-[8px] px-3 py-2 text-xs'
          : 'border-r-0 border-t-0 px-3 py-2 text-xs lg:rounded-[10px] lg:border lg:px-3.5 md:items-center md:py-1.5'
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span
          style={{
            color: config.tokenVar,
            backgroundColor: `color-mix(in srgb, ${config.tokenVar} 12%, var(--bg-surface))`,
            borderColor: `color-mix(in srgb, ${config.tokenVar} 45%, var(--border-subtle))`,
          }}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider leading-none"
        >
          <Icon className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span>{config.label}</span>
        </span>

        <span
          data-testid="announcement-banner-message"
          className="min-w-0 flex-1 break-words whitespace-pre-wrap text-xs font-medium leading-4 text-[var(--text-primary)]"
        >
          {announcement.message}
        </span>

        {remaining && (
          <span
            data-testid="announcement-banner-countdown"
            className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-[var(--text-secondary)]"
          >
            {remaining}
          </span>
        )}
      </div>

      {canDismiss && (
        <button
          type="button"
          aria-label="Dismiss announcement"
          data-testid="announcement-dismiss-btn"
          onClick={onDismiss}
          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded border border-transparent text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)] md:h-7 md:min-h-0 md:w-7 md:min-w-0"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

export interface AnnouncementBannerStackProps {
  announcements: AnnouncementPayload[];
  onDismiss?: (id: string) => void;
  compact?: boolean;
}

export const AnnouncementBannerStack: React.FC<AnnouncementBannerStackProps> = ({
  announcements,
  onDismiss,
  compact = false,
}) => {
  if (announcements.length === 0) return null;
  return (
    <div
      data-testid={compact ? 'auth-announcement-stack' : 'announcement-stack'}
      className={`flex w-full shrink-0 flex-col ${compact ? 'gap-1.5' : 'gap-0 lg:gap-1'}`}
    >
      {announcements.map((item) => (
        <AnnouncementBanner
          key={item.id}
          announcement={item}
          compact={compact}
          onDismiss={onDismiss ? () => onDismiss(item.id) : undefined}
        />
      ))}
    </div>
  );
};
