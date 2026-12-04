import path from 'node:path';
import { expect, type ConsoleMessage, type Page, type Response } from '@playwright/test';

export const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR || path.join(process.cwd(), 'test-results', 'screenshots');

export interface ErrorGateTracker {
  consoleErrors: string[];
  pageErrors: string[];
  serverErrors: string[];
  assertClean: () => void;
  reset: () => void;
}

/**
 * Attaches strict console, uncaught pageerror, and 5xx network response listeners.
 */
export function attachErrorGates(page: Page): ErrorGateTracker {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const serverErrors: string[] = [];

  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  page.on('pageerror', (err: Error) => {
    pageErrors.push(err.message || String(err));
  });

  page.on('response', (res: Response) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  return {
    consoleErrors,
    pageErrors,
    serverErrors,
    reset() {
      consoleErrors.length = 0;
      pageErrors.length = 0;
      serverErrors.length = 0;
    },
    assertClean() {
      expect(consoleErrors, `Unexpected console.error(s): ${consoleErrors.join(' | ')}`).toEqual(
        []
      );
      expect(pageErrors, `Unexpected pageerror(s): ${pageErrors.join(' | ')}`).toEqual([]);
      expect(serverErrors, `Unexpected 5xx response(s): ${serverErrors.join(' | ')}`).toEqual([]);
    },
  };
}

/**
 * Waits for the workbench shell and Monaco editor (if active) to finish booting.
 */
export async function waitForWorkbenchReady(page: Page, expectEditor = true): Promise<void> {
  await expect(page.getByTestId('workbench-shell')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('top-bar')).toBeVisible();
  if (expectEditor) {
    await expect(page.getByTestId('code-editor-pane')).toBeVisible();
    await expect(page.locator('[data-testid="code-editor-pane"] .monaco-editor').first()).toBeVisible({
      timeout: 20_000,
    });
  }
}

/**
 * Switches storage to Browser IndexedDB sandbox so disk workspace files remain untouched.
 */
export async function switchToSandboxStorage(page: Page): Promise<void> {
  const sandbxBtn = page.getByTestId('storage-mode-indexeddb');
  if (await sandbxBtn.isVisible().catch(() => false)) {
    await sandbxBtn.click();
    await expect(page.getByTestId('file-rail')).toContainText('Browser: IndexedDB');
  }
}

/**
 * Creates a file via FileRail and waits for it to become the active editor tab.
 */
export async function createFileInRail(page: Page, fileName: string, code?: string): Promise<void> {
  await page.getByTestId('new-file-btn').click();
  const input = page.getByTestId('new-file-input');
  await expect(input).toBeVisible();
  await input.fill(fileName);
  await page.getByTestId('confirm-new-file-btn').click();
  await expect(page.getByTestId(`file-row-${fileName}`)).toBeVisible();
  await expect(page.getByTestId(`editor-tab-${fileName}`)).toBeVisible();
  if (code !== undefined) {
    await setMonacoContent(page, code);
  }
}

/**
 * Replaces the active Monaco editor contents cleanly without auto-closing bracket corruption.
 */
export async function setMonacoContent(page: Page, content: string): Promise<void> {
  const editorPane = page.getByTestId('code-editor-pane');
  const monacoArea = editorPane.locator('.monaco-editor .view-lines').first();
  await expect(monacoArea).toBeVisible({ timeout: 15_000 });
  await monacoArea.click({ force: true });

  const inputArea = editorPane.locator('.monaco-editor textarea.inputarea').first();
  await inputArea.focus();

  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');

  // Use clipboard paste via synthetic ClipboardEvent on Monaco's hidden textarea so newlines/quotes stay exact
  const pasted = await inputArea.evaluate((el, text) => {
    const textarea = el as HTMLTextAreaElement;
    textarea.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const pasteEvent = new ClipboardEvent('paste', {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    });
    textarea.dispatchEvent(pasteEvent);
    return true;
  }, content);

  if (!pasted) {
    await page.keyboard.insertText(content);
  }

  // Wait briefly for React state & debounced analyzers to settle
  await page.waitForTimeout(250);
}

/**
 * Reads visible text lines from Monaco editor (replacing non-breaking spaces).
 */
export async function getMonacoVisibleText(page: Page): Promise<string> {
  const lines = page.locator('[data-testid="code-editor-pane"] .monaco-editor .view-line');
  const count = await lines.count();
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const txt = await lines.nth(i).innerText();
    out.push(txt.replace(/\u00a0/g, ' '));
  }
  return out.join('\n');
}

/**
 * Returns the 1-based line number currently highlighted as Monaco's active cursor line.
 */
export async function getActiveMonacoCursorLine(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const editor = document.querySelector('[data-testid="code-editor-pane"] .monaco-editor');
    if (!editor) return null;

    // Monaco marks the active line number element with .active-line-number
    const activeNumEl = editor.querySelector('.margin-view-overlays .active-line-number');
    if (activeNumEl && activeNumEl.textContent) {
      const n = Number.parseInt(activeNumEl.textContent.trim(), 10);
      if (Number.isFinite(n)) return n;
    }

    // Fallback: match top coordinate of .current-line overlay with .line-numbers
    const currentLineEl = editor.querySelector('.view-overlays .current-line') as HTMLElement | null;
    if (!currentLineEl) return null;
    const currentTop = Number.parseFloat(currentLineEl.style.top || '0');
    const overlays = Array.from(editor.querySelectorAll('.margin-view-overlays > div')) as HTMLElement[];
    for (const row of overlays) {
      const rowTop = Number.parseFloat(row.style.top || '-1');
      if (Math.abs(rowTop - currentTop) < 1) {
        const num = Number.parseInt((row.textContent || '').trim(), 10);
        if (Number.isFinite(num)) return num;
      }
    }
    return null;
  });
}
