import { expect, test } from '@playwright/test';
import {
  attachErrorGates,
  createFileInRail,
  switchToSandboxStorage,
  waitForWorkbenchReady,
} from './helpers';

test.describe('Gate 3: GDB Step & Memory + Intel Assembly Line Sync', () => {
  test('starts Step Debug, advances steps, verifies stack variables & delta highlight, and inspects Intel ASM with line sync', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);

    await page.goto('/');
    await waitForWorkbenchReady(page);
    await switchToSandboxStorage(page);

    const debugCpp = [
      '#include <iostream>',
      'int main() {',
      '    int total = 0;',
      '    int delta = 7;',
      '    total = total + delta;',
      '    std::cout << total << "\\n";',
      '    return 0;',
      '}',
    ].join('\n');

    await createFileInRail(page, 'debug_trace.cpp', debugCpp);

    // Start Step Debug via step-btn
    await page.getByTestId('step-btn').click();
    await expect(page.getByTestId('step-memory-tab-panel')).toBeVisible();

    // Wait for initial GDB frame pause (Step 1 / 1)
    await expect(page.getByTestId('step-memory-tab-panel')).toContainText('#0 main()', {
      timeout: 25_000,
    });
    await expect(page.getByTestId('debug-var-total')).toBeVisible();

    // Step through lines via VCR Next (advances live GDB when paused at tail) until `total` mutates from 0 -> 7
    const vcrNext = page.getByTestId('vcr-next-btn');
    const vcrPrev = page.getByTestId('vcr-prev-btn');
    const totalChip = page.getByTestId('debug-var-total');

    for (let i = 0; i < 6; i += 1) {
      const txt = (await totalChip.innerText().catch(() => '')) || '';
      if (/\b7\b/.test(txt) && txt.includes('0')) {
        break;
      }
      await expect(vcrNext).toBeEnabled({ timeout: 10_000 });
      await vcrNext.click();
      await page.waitForTimeout(300);
    }

    // Verify VCR prev/next replay across captured steps & delta highlight on mutated `total` (0 -> 7)
    await expect(totalChip).toContainText('7');
    await expect(vcrPrev).toBeEnabled({ timeout: 10_000 });
    await vcrPrev.click();
    await expect(totalChip).toContainText('0');
    await expect(vcrNext).toBeEnabled();
    await vcrNext.click();

    await expect(totalChip).toContainText('7');
    await expect
      .poll(async () => {
        const cls = await totalChip.getAttribute('class');
        const text = await totalChip.innerText();
        return Boolean(cls?.includes('--accent') || text.includes('0'));
      })
      .toBe(true);

    // Stop debug session cleanly if still active
    const stopDbgBtn = page.getByTestId('gdb-stop-btn');
    if (await stopDbgBtn.isVisible().catch(() => false)) {
      await stopDbgBtn.click();
    }

    // Switch to Assembly tab and verify Intel ASM + source line sync
    await page.getByTestId('dock-tab-assembly').click();
    await expect(page.getByTestId('assembly-tab-panel')).toBeVisible();
    await page.getByTestId('asm-refresh-btn').click();

    await expect(page.getByTestId('assembly-tab-panel')).toContainText(/L\d{2}/, {
      timeout: 15_000,
    });

    // Hover a source-mapped assembly instruction line and assert Monaco highlights the corresponding source line
    const mappedAsmLine = page
      .locator('[data-testid="assembly-tab-panel"] button.cursor-pointer')
      .first();
    await expect(mappedAsmLine).toBeVisible();
    await mappedAsmLine.hover();
    await expect(
      page.locator('[data-testid="code-editor-pane"] .monaco-editor .asm-highlight-line').first()
    ).toBeVisible({ timeout: 5_000 });

    gate.assertClean();
  });
});
