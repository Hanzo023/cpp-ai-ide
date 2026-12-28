import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  attachErrorGates,
  SCREENSHOT_DIR,
  waitForWorkbenchReady,
} from './helpers';

interface LayoutAuditResult {
  scrollWidth: number;
  innerWidth: number;
  clippedControls: Array<{ label: string; left: number; right: number; width: number }>;
  undersizedMobileButtons: Array<{ label: string; width: number; height: number }>;
  hardcodedDarkInLight: string[];
}

async function runViewportAudit(page: Page, theme: 'dark' | 'light'): Promise<LayoutAuditResult> {
  return page.evaluate((activeTheme) => {
    const innerWidth = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const isMobile = innerWidth < 768;

    const clippedControls: LayoutAuditResult['clippedControls'] = [];
    const undersizedMobileButtons: LayoutAuditResult['undersizedMobileButtons'] = [];
    const hardcodedDarkInLight: string[] = [];

    const forbiddenDark = new Set([
      'rgb(9, 9, 11)',
      'rgb(17, 17, 19)',
      'rgb(24, 24, 27)',
      'rgb(39, 39, 42)',
      'rgb(0, 0, 0)',
    ]);

    const describeEl = (el: HTMLElement) =>
      el.dataset.testid ||
      el.getAttribute('aria-label') ||
      el.textContent?.trim().slice(0, 28) ||
      el.tagName.toLowerCase();

    // Check visible buttons/controls inside viewport (skip scrollable tab strips / Monaco internals)
    const interactive = document.querySelectorAll('button, [role="button"], select, input');
    for (const node of Array.from(interactive)) {
      const el = node as HTMLElement;
      if (el.offsetParent === null) continue;
      if (el.closest('.monaco-editor')) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      // Ignore off-screen items inside horizontally scrollable containers (like symbol bar or tab strip)
      const scrollContainer = el.closest('.overflow-x-auto');
      if (!scrollContainer) {
        if (rect.left < -0.5 || rect.right > innerWidth + 0.5) {
          clippedControls.push({
            label: describeEl(el),
            left: Math.round(rect.left * 10) / 10,
            right: Math.round(rect.right * 10) / 10,
            width: Math.round(rect.width * 10) / 10,
          });
        }
      }

      if (isMobile && el.tagName === 'BUTTON') {
        // Mobile touch target invariant: >= 44px hit height (excluding tiny inline badges/chips inside prose)
        const inProse = Boolean(el.closest('[data-testid="ai-message-stream"]'));
        if (!inProse && rect.height < 44) {
          undersizedMobileButtons.push({
            label: describeEl(el),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          });
        }
      }
    }

    if (activeTheme === 'light') {
      const all = document.querySelectorAll('body *');
      for (const node of Array.from(all)) {
        const el = node as HTMLElement;
        if (el.offsetParent === null) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 4 || rect.height < 4) continue;
        const bg = getComputedStyle(el).backgroundColor;
        if (forbiddenDark.has(bg)) {
          hardcodedDarkInLight.push(`${describeEl(el)} (${bg})`);
        }
      }
    }

    return {
      scrollWidth,
      innerWidth,
      clippedControls,
      undersizedMobileButtons,
      hardcodedDarkInLight: hardcodedDarkInLight.slice(0, 15),
    };
  }, theme);
}

const VIEWPORTS: Array<{ name: string; width: number; height: number; mode: 'mobile' | 'tablet' | 'desktop' }> = [
  { name: 'Small Android', width: 360, height: 800, mode: 'mobile' },
  { name: 'Standard iPhone', width: 390, height: 844, mode: 'mobile' },
  { name: 'Large Phone', width: 430, height: 932, mode: 'mobile' },
  { name: 'Tablet Portrait', width: 768, height: 1024, mode: 'tablet' },
  { name: 'Tablet Landscape', width: 1120, height: 700, mode: 'tablet' },
  { name: 'Desktop Standard', width: 1440, height: 900, mode: 'desktop' },
];

test.describe('Gate 9 & 10: Responsive Desktop/Tablet/Mobile Audits & Visual Screenshots', () => {
  for (const vp of VIEWPORTS) {
    for (const theme of ['dark', 'light'] as const) {
      test(`${vp.name} (${vp.width}x${vp.height}) in ${theme} mode passes overflow, clipping, hit-area & layout invariants`, async ({
        page,
      }) => {
        const gate = attachErrorGates(page);

        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.goto('/');
        await waitForWorkbenchReady(page, true);

        if (theme === 'light') {
          if (vp.mode === 'mobile') {
            await page.getByTestId('mobile-overflow-btn').click();
            await expect(page.getByTestId('mobile-overflow-sheet')).toBeVisible();
            await page.getByTestId('mobile-overflow-sheet').getByText('Color Theme').click();
            await page.getByLabel('Close actions sheet').click();
          } else {
            await page.getByTestId('theme-toggle-btn').click();
          }
          await expect(page.locator('html')).toHaveClass(/light/);
          // Allow 150ms CSS color transitions (transition-colors) to finish before sampling computed styles
          await page.waitForTimeout(250);
        } else {
          await expect(page.locator('html')).toHaveClass(/dark/);
        }

        const mainAudit = await runViewportAudit(page, theme);
        expect(mainAudit.scrollWidth).toBeLessThanOrEqual(vp.width);
        expect(mainAudit.clippedControls).toEqual([]);
        expect(mainAudit.hardcodedDarkInLight).toEqual([]);

        if (vp.mode === 'mobile') {
          expect(mainAudit.undersizedMobileButtons).toEqual([]);

          // Verify mobile symbol bar renders cleanly on Code pane
          const symbolBar = page.getByTestId('mobile-symbol-bar');
          await expect(symbolBar).toBeVisible();
          const symBox = await symbolBar.boundingBox();
          expect(symBox).not.toBeNull();
          expect(symBox!.width).toBeLessThanOrEqual(vp.width);

          // Verify mobile nav exposes all 4 tabs (code, console, ai, files)
          await expect(page.getByTestId('mobile-nav-code')).toBeVisible();
          await expect(page.getByTestId('mobile-nav-console')).toBeVisible();
          await expect(page.getByTestId('mobile-nav-ai')).toBeVisible();
          await expect(page.getByTestId('mobile-nav-files')).toBeVisible();

          // Switch through all 4 single-pane mobile tabs cleanly & audit each pane
          await page.getByTestId('mobile-nav-console').click();
          await expect(page.getByTestId('bottom-dock')).toBeVisible();
          const consoleAudit = await runViewportAudit(page, theme);
          expect(consoleAudit.scrollWidth).toBeLessThanOrEqual(vp.width);
          expect(consoleAudit.clippedControls).toEqual([]);
          expect(consoleAudit.undersizedMobileButtons).toEqual([]);

          await page.getByTestId('mobile-nav-ai').click();
          await expect(page.getByTestId('ai-rail')).toBeVisible();
          const aiAudit = await runViewportAudit(page, theme);
          expect(aiAudit.scrollWidth).toBeLessThanOrEqual(vp.width);
          expect(aiAudit.clippedControls).toEqual([]);
          expect(aiAudit.undersizedMobileButtons).toEqual([]);

          await page.getByTestId('mobile-nav-files').click();
          await expect(page.getByTestId('file-rail')).toBeVisible();
          const filesAudit = await runViewportAudit(page, theme);
          expect(filesAudit.scrollWidth).toBeLessThanOrEqual(vp.width);
          expect(filesAudit.clippedControls).toEqual([]);
          expect(filesAudit.undersizedMobileButtons).toEqual([]);

          // Switch back to Code & open mobile overflow sheet cleanly
          await page.getByTestId('mobile-nav-code').click();
          await expect(page.getByTestId('code-editor-pane')).toBeVisible();
          await page.getByTestId('mobile-overflow-btn').click();
          const sheet = page.getByTestId('mobile-overflow-sheet');
          await expect(sheet).toBeVisible();
          const sheetBox = await sheet.boundingBox();
          expect(sheetBox!.x).toBeGreaterThanOrEqual(0);
          expect(sheetBox!.x + sheetBox!.width).toBeLessThanOrEqual(vp.width);
          await page.getByLabel('Close actions sheet').click();
        }

        if (vp.mode === 'tablet') {
          // Verify editor + dock occupy full width and slide-over drawers open & dismiss cleanly
          await page.getByTestId('toggle-files-btn').click();
          await expect(page.getByTestId('file-rail')).toBeVisible();
          await page.getByTestId('toggle-files-btn').click();
          await expect(page.getByTestId('file-rail')).toHaveCount(0);

          await page.getByTestId('toggle-ai-btn').click();
          await expect(page.getByTestId('ai-rail')).toBeVisible();
          await page.getByTestId('toggle-ai-btn').click();
          await expect(page.getByTestId('ai-rail')).toHaveCount(0);

          // Verify Tablet dock pull-up / pull-down collapse & restore works
          const dock = page.getByTestId('bottom-dock');
          const initialBox = await dock.boundingBox();
          const hdr = await page.getByTestId('bottom-dock-header').boundingBox();
          const hx = hdr!.x + hdr!.width * 0.65;
          const hy = hdr!.y + hdr!.height / 2;
          await page.mouse.move(hx, hy);
          await page.mouse.down();
          await page.mouse.move(hx, hy - 120, { steps: 8 });
          await page.mouse.up();
          expect((await dock.boundingBox())!.height).toBeGreaterThan(initialBox!.height + 60);

          const hdr2 = await page.getByTestId('bottom-dock-header').boundingBox();
          await page.mouse.move(hx, hdr2!.y + hdr2!.height / 2);
          await page.mouse.down();
          await page.mouse.move(hx, vp.height - 20, { steps: 10 });
          await page.mouse.up();
          expect((await dock.boundingBox())!.height).toBeLessThanOrEqual(40);
          await page.getByTestId('dock-tab-console').click();
          expect((await dock.boundingBox())!.height).toBeGreaterThanOrEqual(120);
        }

        gate.assertClean();
      });
    }
  }

  test('captures required Desktop Dark, Desktop Light, and Mobile 390x844 visual screenshots', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);

    // Desktop Dark (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForWorkbenchReady(page);
    await page.getByTestId('file-row-3.cpp').click();
    await page.waitForTimeout(300);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'workbench-desktop-dark.png'),
      fullPage: false,
    });

    // Desktop Light (1440x900)
    await page.getByTestId('theme-toggle-btn').click();
    await expect(page.locator('html')).toHaveClass(/light/);
    await page.waitForTimeout(300);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'workbench-desktop-light.png'),
      fullPage: false,
    });

    // Mobile Dark (390x844)
    await page.getByTestId('theme-toggle-btn').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'workbench-mobile-dark.png'),
      fullPage: false,
    });

    gate.assertClean();
  });
});
