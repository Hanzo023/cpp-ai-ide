import { describe, expect, it } from 'vitest';
import {
  APP_CHANGELOG,
  LATEST_UPDATE_ID,
  type ChangelogItemKind,
} from '@shared/changelog';

const VALID_KINDS = new Set<ChangelogItemKind>(['new', 'improved', 'fix', 'security']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

describe('shared/changelog', () => {
  it('points LATEST_UPDATE_ID directly to the newest entry', () => {
    expect(APP_CHANGELOG.length).toBeGreaterThan(0);
    expect(LATEST_UPDATE_ID).toBe(APP_CHANGELOG[0].id);
  });

  it('uses unique, non-empty IDs and strictly descending ISO dates', () => {
    const seenIds = new Set<string>();

    for (let i = 0; i < APP_CHANGELOG.length; i += 1) {
      const entry = APP_CHANGELOG[i];
      expect(entry.id.trim().length).toBeGreaterThan(0);
      expect(seenIds.has(entry.id)).toBe(false);
      seenIds.add(entry.id);

      expect(entry.date).toMatch(ISO_DATE_RE);
      expect(Number.isNaN(Date.parse(`${entry.date}T00:00:00Z`))).toBe(false);

      if (i > 0) {
        const prevDate = APP_CHANGELOG[i - 1].date;
        expect(entry.date <= prevDate).toBe(true);
      }
    }
  });

  it('contains well-formed, non-empty metadata and items on every release', () => {
    for (const entry of APP_CHANGELOG) {
      expect(entry.version.trim().length).toBeGreaterThan(0);
      expect(entry.title.trim().length).toBeGreaterThan(0);
      expect(entry.summary.trim().length).toBeGreaterThan(0);
      expect(entry.items.length).toBeGreaterThan(0);

      for (const item of entry.items) {
        expect(VALID_KINDS.has(item.kind)).toBe(true);
        expect(item.text.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('documents the latest shipped security, sync, auth, OCR, Gemini 4, Android, and GDB updates', () => {
    const combined = APP_CHANGELOG[0].items
      .map((item) => `${item.text} ${item.detail ?? ''}`)
      .join(' ')
      .toLowerCase();

    expect(combined).toContain('rotating api key');
    expect(combined).toContain('firestore sync');
    expect(combined).toContain('update notice');
    expect(combined).toContain('firebase auth');
    expect(combined).toContain('file upload card');
    expect(combined).toContain('ocr');
    expect(combined).toContain('gemini 4');
    expect(combined).toContain('carbon');
    expect(combined).toContain('neon');
    expect(combined).toContain('android');
    expect(combined).toContain('stopwaiter');
  });
});
