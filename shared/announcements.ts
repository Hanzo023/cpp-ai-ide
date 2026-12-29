// =============================================================================
// Render-Only Live Announcements — Shared Contracts & Validation
// =============================================================================
// Strictly excludes author identity (email, UID, photo URL) from all wire
// payloads so zero personal information is ever broadcast to clients.

export type AnnouncementSeverity = 'info' | 'update' | 'maintenance' | 'urgent';

export interface AnnouncementPayload {
  id: string;
  message: string;
  severity: AnnouncementSeverity;
  dismissible: boolean;
  createdAt: number;
  expiresAt: number | null;
}

export interface AnnouncementDraft {
  message: string;
  severity: AnnouncementSeverity;
  dismissible: boolean;
  ttlMinutes: number | null;
}

export const ANNOUNCEMENT_MAX_LENGTH = 400;
export const ANNOUNCEMENT_MAX_TTL_MINUTES = 1440;
export const ANNOUNCEMENT_DEFAULT_TTL_MINUTES = 60;
export const ANNOUNCEMENT_MAX_ACTIVE = 3;

export const ANNOUNCEMENT_SEVERITIES: readonly AnnouncementSeverity[] = [
  'info',
  'update',
  'maintenance',
  'urgent',
];

const SEVERITY_SET: ReadonlySet<string> = new Set<string>(ANNOUNCEMENT_SEVERITIES);

/**
 * Normalizes line endings (`\r\n`/`\r` -> `\n`), strips ASCII control characters
 * except `\n`, and trims surrounding whitespace.
 */
export function sanitizeAnnouncementMessage(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    .trim();
}

export function isAnnouncementExpired(
  announcement: AnnouncementPayload,
  now: number = Date.now()
): boolean {
  if (announcement.expiresAt === null) {
    return false;
  }
  return (
    typeof announcement.expiresAt !== 'number' ||
    !Number.isFinite(announcement.expiresAt) ||
    now >= announcement.expiresAt
  );
}

export function isValidAnnouncementPayload(value: unknown): value is AnnouncementPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;

  if (typeof candidate.id !== 'string' || candidate.id.trim().length === 0 || candidate.id.length > 128) {
    return false;
  }
  if (
    typeof candidate.message !== 'string' ||
    candidate.message.length === 0 ||
    candidate.message.length > ANNOUNCEMENT_MAX_LENGTH
  ) {
    return false;
  }
  if (typeof candidate.severity !== 'string' || !SEVERITY_SET.has(candidate.severity)) {
    return false;
  }
  if (typeof candidate.dismissible !== 'boolean') {
    return false;
  }
  if (
    typeof candidate.createdAt !== 'number' ||
    !Number.isFinite(candidate.createdAt) ||
    candidate.createdAt <= 0
  ) {
    return false;
  }
  if (candidate.expiresAt !== null) {
    if (
      typeof candidate.expiresAt !== 'number' ||
      !Number.isFinite(candidate.expiresAt) ||
      candidate.expiresAt < candidate.createdAt
    ) {
      return false;
    }
  }

  return true;
}

export function validateAnnouncementDraft(
  value: unknown
): { ok: true; draft: AnnouncementDraft } | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'Announcement payload must be a JSON object.' };
  }

  const candidate = value as Record<string, unknown>;
  if (typeof candidate.message !== 'string') {
    return { ok: false, error: 'Announcement message must be a string.' };
  }

  const sanitized = sanitizeAnnouncementMessage(candidate.message);
  if (sanitized.length === 0) {
    return { ok: false, error: 'Announcement message cannot be empty.' };
  }
  if (sanitized.length > ANNOUNCEMENT_MAX_LENGTH) {
    return {
      ok: false,
      error: `Announcement message must be ${ANNOUNCEMENT_MAX_LENGTH} characters or fewer.`,
    };
  }

  if (typeof candidate.severity !== 'string' || !SEVERITY_SET.has(candidate.severity)) {
    return {
      ok: false,
      error: `Announcement severity must be one of: ${ANNOUNCEMENT_SEVERITIES.join(', ')}.`,
    };
  }

  let dismissible = true;
  if (candidate.dismissible !== undefined) {
    if (typeof candidate.dismissible !== 'boolean') {
      return { ok: false, error: 'Announcement dismissible flag must be a boolean.' };
    }
    dismissible = candidate.dismissible;
  }

  let ttlMinutes: number | null = ANNOUNCEMENT_DEFAULT_TTL_MINUTES;
  if (candidate.ttlMinutes !== undefined) {
    if (candidate.ttlMinutes === null) {
      ttlMinutes = null;
    } else if (
      typeof candidate.ttlMinutes !== 'number' ||
      !Number.isFinite(candidate.ttlMinutes) ||
      !Number.isInteger(candidate.ttlMinutes) ||
      candidate.ttlMinutes < 1 ||
      candidate.ttlMinutes > ANNOUNCEMENT_MAX_TTL_MINUTES
    ) {
      return {
        ok: false,
        error: `Announcement TTL must be null or an integer between 1 and ${ANNOUNCEMENT_MAX_TTL_MINUTES} minutes.`,
      };
    } else {
      ttlMinutes = candidate.ttlMinutes;
    }
  }

  return {
    ok: true,
    draft: {
      message: sanitized,
      severity: candidate.severity as AnnouncementSeverity,
      dismissible,
      ttlMinutes,
    },
  };
}
