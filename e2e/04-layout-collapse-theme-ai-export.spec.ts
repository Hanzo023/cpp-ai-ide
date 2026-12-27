import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { computeSha256 } from '@shared/searchReplace';
import {
  attachErrorGates,
  createFileInRail,
  getMonacoVisibleText,
  switchToSandboxStorage,
  waitForWorkbenchReady,
} from './helpers';

test.describe('Gate 6, 7 & 8: Collapsible Docks, Focus Mode, Dark/Light Parity, Vault, AI SSE & Export', () => {
  test('drags bottom dock up/down, collapses all 3 rails to 0px/bar, and toggles Focus Mode', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForWorkbenchReady(page);

    const fileRail = page.getByTestId('file-rail');
    const bottomDock = page.getByTestId('bottom-dock');
    const aiRail = page.getByTestId('ai-rail');

    const initialDockBox = await bottomDock.boundingBox();
    expect(initialDockBox?.height).toBeGreaterThanOrEqual(200);

    // Drag bottom-dock-header upward by 140px (Pull-Up)
    const headerBox = await page.getByTestId('bottom-dock-header').boundingBox();
    expect(headerBox).not.toBeNull();
    const startX = headerBox!.x + headerBox!.width * 0.65;
    const startY = headerBox!.y + headerBox!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX, startY - 140, { steps: 10 });
    await page.mouse.up();

    const expandedDockBox = await bottomDock.boundingBox();
    expect(expandedDockBox!.height).toBeGreaterThan(initialDockBox!.height + 80);

    // Drag bottom-dock-header downward past threshold (<72px) to collapse cleanly to thin 34px bar
    const headerBox2 = await page.getByTestId('bottom-dock-header').boundingBox();
    const startY2 = headerBox2!.y + headerBox2!.height / 2;
    await page.mouse.move(startX, startY2);
    await page.mouse.down();
    await page.mouse.move(startX, 880, { steps: 12 });
    await page.mouse.up();

    const minimizedDockBox = await bottomDock.boundingBox();
    expect(minimizedDockBox!.height).toBeLessThanOrEqual(40);

    // Restore dock by clicking Console tab
    await page.getByTestId('dock-tab-console').click();
    expect((await bottomDock.boundingBox())!.height).toBeGreaterThanOrEqual(120);

    // Collapse File Rail (Ctrl+B) -> 0px / unmounted
    await page.keyboard.press('Control+b');
    await expect(fileRail).toHaveCount(0);
    await page.keyboard.press('Control+b');
    await expect(fileRail).toBeVisible();

    // Collapse Bottom Dock (Ctrl+J) -> 0px / unmounted
    await page.keyboard.press('Control+j');
    await expect(bottomDock).toHaveCount(0);
    await page.keyboard.press('Control+j');
    await expect(bottomDock).toBeVisible();

    // Collapse AI Rail (Ctrl+Shift+A) -> 0px / unmounted
    await page.keyboard.press('Control+Shift+A');
    await expect(aiRail).toHaveCount(0);
    await page.keyboard.press('Control+Shift+A');
    await expect(aiRail).toBeVisible();

    // Focus Mode (Ctrl+\) collapses all 3 peripheral panels simultaneously
    await page.keyboard.press('Control+\\');
    await expect(fileRail).toHaveCount(0);
    await expect(bottomDock).toHaveCount(0);
    await expect(aiRail).toHaveCount(0);
    await expect(page.getByTestId('focus-mode-btn')).toContainText('Exit Focus');

    // Restore cleanly with Ctrl+\
    await page.keyboard.press('Control+\\');
    await expect(fileRail).toBeVisible();
    await expect(bottomDock).toBeVisible();
    await expect(aiRail).toBeVisible();

    gate.assertClean();
  });

  test('toggles Dark & Light theme with semantic tokens and zero hardcoded dark backgrounds in Light mode', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForWorkbenchReady(page);

    // Assert Dark mode defaults
    await expect(page.locator('html')).toHaveClass(/dark/);
    const darkCanvas = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim()
    );
    expect(darkCanvas.toLowerCase()).toBe('#09090b');

    // Toggle to Light mode
    await page.getByTestId('theme-toggle-btn').click();
    await expect(page.locator('html')).toHaveClass(/light/);
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.waitForTimeout(250);

    const lightCanvas = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim()
    );
    expect(lightCanvas.toLowerCase()).toBe('#ffffff');

    // Audit visible DOM elements in Light mode for forbidden dark background colors or broken text contrast
    const darkColorsInLight = await page.evaluate(() => {
      const forbiddenDark = new Set([
        'rgb(9, 9, 11)',
        'rgb(17, 17, 19)',
        'rgb(24, 24, 27)',
        'rgb(39, 39, 42)',
        'rgb(0, 0, 0)',
      ]);
      const violations: string[] = [];
      const elements = document.querySelectorAll('body *');
      for (const el of Array.from(elements)) {
        const htmlEl = el as HTMLElement;
        if (htmlEl.offsetParent === null) continue;
        // Skip SVG or Monaco decorative cursor/minimap elements if transparent, only check explicit dark surfaces
        const rect = htmlEl.getBoundingClientRect();
        if (rect.width < 4 || rect.height < 4) continue;
        const style = getComputedStyle(htmlEl);
        if (forbiddenDark.has(style.backgroundColor)) {
          violations.push(
            `${htmlEl.tagName.toLowerCase()}[data-testid="${htmlEl.dataset.testid ?? ''}"] bg=${style.backgroundColor}`
          );
        }
        if (style.color === style.backgroundColor && style.backgroundColor !== 'rgba(0, 0, 0, 0)') {
          violations.push(
            `zero-contrast ${htmlEl.tagName.toLowerCase()}[data-testid="${htmlEl.dataset.testid ?? ''}"] color=${style.color}`
          );
        }
      }
      return violations.slice(0, 15);
    });
    expect(darkColorsInLight, `Hardcoded dark/unreadable elements in Light mode: ${darkColorsInLight.join(', ')}`).toEqual([]);

    gate.assertClean();
  });

  test('saves key into Web Crypto Vault without localStorage leak, streams mocked AI SEARCH/REPLACE diff, previews, accepts, undoes with Ctrl+Z, and exports PDF/DOCX/ZIP', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForWorkbenchReady(page);
    await switchToSandboxStorage(page);

    const initialCode = [
      '#include <iostream>',
      'int main() {',
      '    std::cout << "Before AI" << "\\n";',
      '    return 0;',
      '}',
    ].join('\n');
    await createFileInRail(page, 'ai_patch.cpp', initialCode);

    // 1) All 5 Settings tabs render; General keeps Backend Server URL Override; AI & Vault encrypts key in Web Crypto Vault
    await page.getByTestId('settings-btn').click();
    const settingsModal = page.getByTestId('settings-modal');
    await expect(settingsModal).toBeVisible();
    await expect(page.getByTestId('settings-tab-general')).toContainText('General');
    await expect(page.getByTestId('settings-tab-ai')).toContainText('AI & Vault');
    await expect(page.getByTestId('settings-tab-compiler')).toContainText('Compiler');
    await expect(page.getByTestId('settings-tab-sync')).toContainText('Sync & Devices');
    await expect(page.getByTestId('settings-tab-news')).toContainText('News & Updates');
    await expect(settingsModal).toContainText('Backend Server URL Override');
    await page.getByTestId('settings-tab-ai').click();

    const secretKey = 'AIzaDummyVaultSecret9876543210';
    await page.getByTestId('vault-key-input').fill(secretKey);
    await page.getByTestId('vault-save-key-btn').click();
    await expect(settingsModal).toContainText('AIza••••3210');

    const localStorageDump = await page.evaluate(() => JSON.stringify(localStorage));
    expect(localStorageDump).not.toContain(secretKey);
    expect(localStorageDump).not.toContain('9876543210');

    await page.getByTestId('settings-close-btn').click();
    await expect(settingsModal).toHaveCount(0);

    // 2) Mock /api/ai/stream SSE cleanly with Thought + SEARCH/REPLACE patch
    const expectedLfHash = await computeSha256(initialCode);
    const expectedCrlfHash = await computeSha256(initialCode.replace(/\n/g, '\r\n'));
    await page.route('**/api/ai/stream', async (route) => {
      const reqPayload = route.request().postDataJSON() as {
        context?: { baseHash?: string; numberedCodeWindow?: string };
      } | null;
      const clientBaseHash = reqPayload?.context?.baseHash ?? '';
      expect(
        [expectedLfHash, expectedCrlfHash],
        `Unexpected client baseHash (window=${JSON.stringify(reqPayload?.context?.numberedCodeWindow)})`
      ).toContain(clientBaseHash);

      const sseEvents = [
        { type: 'thought', delta: 'Inspecting ai_patch.cpp output statement.' },
        { type: 'text', delta: 'Updated the greeting string on [Line 3].' },
        {
          type: 'patch',
          patch: {
            id: 'patch-e2e-1',
            fileName: 'ai_patch.cpp',
            baseHash: clientBaseHash,
            searchBlock: '    std::cout << "Before AI" << "\\n";',
            replaceBlock: '    std::cout << "After AI" << "\\n";',
            explanation: 'Update greeting text',
            status: 'pending',
          },
        },
        { type: 'done' },
      ];
      const body = sseEvents
        .map((ev) => `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)
        .join('');
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
        },
        body,
      });
    });

    await page.getByTestId('ai-composer-input').fill('Change Before AI to After AI');
    await page.getByTestId('ai-send-btn').click();

    // Verify Thinking accordion & DiffProposalCard
    const thinkingBtn = page.getByTestId('ai-thinking-toggle').first();
    await expect(thinkingBtn).toBeVisible({ timeout: 10_000 });
    await thinkingBtn.click();
    await expect(page.getByTestId('ai-rail')).toContainText('Inspecting ai_patch.cpp output statement.');

    const patchCard = page.getByTestId('diff-proposal-card-patch-e2e-1');
    await expect(patchCard).toBeVisible();

    // Preview in DiffEditor -> Accept -> verify code updated -> Ctrl+Z undoes cleanly
    await page.getByTestId('diff-preview-btn').click();
    await expect(page.getByTestId('diff-editor-banner')).toBeVisible();
    await page.getByTestId('diff-banner-accept-btn').click();
    await expect(page.getByTestId('diff-editor-banner')).toHaveCount(0);

    await expect
      .poll(() => getMonacoVisibleText(page), { timeout: 5_000 })
      .toContain('After AI');

    const editorInput = page
      .locator('[data-testid="code-editor-pane"] .monaco-editor textarea.inputarea')
      .first();
    await editorInput.focus();
    await page.keyboard.press('Control+z');
    await expect
      .poll(() => getMonacoVisibleText(page), { timeout: 5_000 })
      .toContain('Before AI');

    // 3) Unified Export (.pdf, .docx, .zip)
    await page.getByTestId('export-btn').click();
    const exportModal = page.getByTestId('export-modal');
    await expect(exportModal).toBeVisible();

    // PDF export
    await page.getByTestId('export-format-pdf').click();
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-download-btn').click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/i);
    const pdfPath = await pdfDownload.path();
    expect(pdfPath).toBeTruthy();
    const pdfBuf = fs.readFileSync(pdfPath!);
    expect(pdfBuf.byteLength).toBeGreaterThan(500);
    expect(pdfBuf.subarray(0, 4).toString('utf8')).toBe('%PDF');

    // DOCX export
    await page.getByTestId('export-format-docx').click();
    const [docxDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-download-btn').click(),
    ]);
    expect(docxDownload.suggestedFilename()).toMatch(/\.docx$/i);
    const docxPath = await docxDownload.path();
    expect(docxPath).toBeTruthy();
    const docxBuf = fs.readFileSync(docxPath!);
    expect(docxBuf.byteLength).toBeGreaterThan(1000);
    expect(docxBuf[0]).toBe(0x50); // 'P'
    expect(docxBuf[1]).toBe(0x4b); // 'K'

    // ZIP export
    await page.getByTestId('export-format-zip').click();
    const [zipDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-download-btn').click(),
    ]);
    expect(zipDownload.suggestedFilename()).toMatch(/\.zip$/i);
    const zipPath = await zipDownload.path();
    expect(zipPath).toBeTruthy();
    const zipBuf = fs.readFileSync(zipPath!);
    expect(zipBuf.byteLength).toBeGreaterThan(100);
    expect(zipBuf[0]).toBe(0x50);
    expect(zipBuf[1]).toBe(0x4b);

    await page.getByTestId('export-close-btn').click();
    gate.assertClean();
  });
});
