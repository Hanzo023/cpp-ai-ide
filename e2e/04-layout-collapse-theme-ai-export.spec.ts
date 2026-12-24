import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  attachErrorGates,
  createFileInRail,
  switchToSandboxStorage,
  waitForWorkbenchReady,
} from './helpers';

test.describe('Gate 6, 7 & 8: Collapsible Docks, Focus Mode, Dark/Light Parity, Settings & Export', () => {
  test('drags bottom dock up/down, collapses peripheral panels to 0px/bar, and toggles Focus Mode', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForWorkbenchReady(page);

    const fileRail = page.getByTestId('file-rail');
    const bottomDock = page.getByTestId('bottom-dock');

    // AI panel and toggle remain unmounted while focusing on the core IDE
    await expect(page.getByTestId('ai-rail')).toHaveCount(0);
    await expect(page.getByTestId('toggle-ai-btn')).toHaveCount(0);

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

    // Focus Mode (Ctrl+\) collapses peripheral panels simultaneously
    await page.keyboard.press('Control+\\');
    await expect(fileRail).toHaveCount(0);
    await expect(bottomDock).toHaveCount(0);
    await expect(page.getByTestId('ai-rail')).toHaveCount(0);
    await expect(page.getByTestId('focus-mode-btn')).toContainText('Exit Focus');

    // Restore cleanly with Ctrl+\
    await page.keyboard.press('Control+\\');
    await expect(fileRail).toBeVisible();
    await expect(bottomDock).toBeVisible();
    await expect(page.getByTestId('ai-rail')).toHaveCount(0);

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

  test('opens Settings without AI & Vault tab, exposes Backend Server URL Override in General, and exports PDF/DOCX/ZIP', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForWorkbenchReady(page);
    await switchToSandboxStorage(page);

    const sampleCode = [
      '#include <iostream>',
      'int main() {',
      '    std::cout << "Export Check" << "\\n";',
      '    return 0;',
      '}',
    ].join('\n');
    await createFileInRail(page, 'export_demo.cpp', sampleCode);

    // 1) Settings modal omits AI & Vault tab and keeps Backend Server URL Override in General
    await page.getByTestId('settings-btn').click();
    const settingsModal = page.getByTestId('settings-modal');
    await expect(settingsModal).toBeVisible();
    await expect(page.getByTestId('settings-tab-general')).toBeVisible();
    await expect(page.getByTestId('settings-tab-compiler')).toBeVisible();
    await expect(page.getByTestId('settings-tab-ai')).toHaveCount(0);
    await expect(settingsModal).toContainText('Backend Server URL Override');
    await page.getByTestId('settings-close-btn').click();
    await expect(settingsModal).toHaveCount(0);

    // 2) Unified Export (.pdf, .docx, .zip)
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
