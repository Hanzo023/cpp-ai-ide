// =============================================================================
// Persistent Site Maintenance Mode — Shared Contracts & Validation
// =============================================================================
// Strictly excludes author identity (email, UID, photo URL) from all wire
// payloads so zero personal information is ever broadcast to clients.

export const DEFAULT_MAINTENANCE_MESSAGE =
  'The site is under maintenance. Please wait patiently while we fix what is broken.';
export const MAINTENANCE_MAX_MESSAGE_LENGTH = 300;

export interface MaintenanceState {
  enabled: boolean;
  message: string;
  updatedAt: number;
}

export interface MaintenanceUpdateDraft {
  enabled: boolean;
  message: string;
}

export const DEFAULT_MAINTENANCE_STATE: MaintenanceState = {
  enabled: false,
  message: DEFAULT_MAINTENANCE_MESSAGE,
  updatedAt: 0,
};

/**
 * Normalizes line endings, strips ASCII control characters except newlines,
 * and trims surrounding whitespace.
 */
export function sanitizeMaintenanceMessage(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    .trim();
}

export function isValidMaintenanceState(value: unknown): value is MaintenanceState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.enabled !== 'boolean') {
    return false;
  }
  if (
    typeof candidate.message !== 'string' ||
    candidate.message.length > MAINTENANCE_MAX_MESSAGE_LENGTH
  ) {
    return false;
  }
  if (
    typeof candidate.updatedAt !== 'number' ||
    !Number.isFinite(candidate.updatedAt) ||
    candidate.updatedAt < 0
  ) {
    return false;
  }
  return true;
}

export function validateMaintenanceUpdate(
  value: unknown
): { ok: true; draft: MaintenanceUpdateDraft } | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'Maintenance payload must be a JSON object.' };
  }
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.enabled !== 'boolean') {
    return { ok: false, error: 'Maintenance enabled flag must be a boolean.' };
  }

  let message = DEFAULT_MAINTENANCE_MESSAGE;
  if (candidate.message !== undefined && candidate.message !== null) {
    if (typeof candidate.message !== 'string') {
      return { ok: false, error: 'Maintenance message must be a string.' };
    }
    const sanitized = sanitizeMaintenanceMessage(candidate.message);
    if (sanitized.length > MAINTENANCE_MAX_MESSAGE_LENGTH) {
      return {
        ok: false,
        error: `Maintenance message must be ${MAINTENANCE_MAX_MESSAGE_LENGTH} characters or fewer.`,
      };
    }
    if (sanitized.length > 0) {
      message = sanitized;
    }
  }

  return {
    ok: true,
    draft: {
      enabled: candidate.enabled,
      message,
    },
  };
}
