import { expect, test } from '@playwright/test';
import {
  attachErrorGates,
  createFileInRail,
  getActiveMonacoCursorLine,
  switchToSandboxStorage,
  waitForWorkbenchReady,
} from './helpers';

test.describe('Gate 1 & 2: Instant Boot, Zero Errors, Real C++23/26, Stdin & SARIF Jump', () => {
  test('boots directly into workbench without preflight/3D overlays or console/network errors', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);

    await page.goto('/');
    await waitForWorkbenchReady(page);

    // Ensure banned legacy preflight / 3D tunnel overlays are completely absent
    const legacyArtifacts = await page.evaluate(() => {
      const html = document.body.innerHTML;
      return {
        hasPreflightText: /LiquidGlassPreflight|PerspectiveTunnel|Grammar Roast|Warp CLI/i.test(html),
        hasCanvasTunnel: document.querySelectorAll('[data-testid*="preflight"], [data-testid*="tunnel"]').length,
      };
    });
    expect(legacyArtifacts.hasPreflightText).toBe(false);
    expect(legacyArtifacts.hasCanvasTunnel).toBe(0);

    // Core workbench landmarks must be present immediately
    await expect(page.getByTestId('file-rail')).toBeVisible();
    await expect(page.getByTestId('bottom-dock')).toBeVisible();
    await expect(page.getByTestId('ai-rail')).toBeVisible();
    await expect(page.getByTestId('toggle-ai-btn')).toBeVisible();
    await expect(page.getByTestId('runtime-badge')).toBeVisible();

    gate.assertClean();
  });

  test('creates isolated C++ fixture in sandbox, compiles & runs C++23 with live interactive stdin, exit 0, and verifies C++26 option', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);

    await page.goto('/');
    await waitForWorkbenchReady(page);
    await switchToSandboxStorage(page);

    const interactiveCpp = [
      '#include <iostream>',
      '#include <string>',
      'int main() {',
      '    std::string studentId;',
      '    std::cout << "Enter your StudentID: ";',
      '    std::cin >> studentId;',
      '    std::cout << studentId << "@student.curtin.edu.my\\n";',
      '    return 0;',
      '}',
    ].join('\n');

    await createFileInRail(page, 'stdin_echo.cpp', interactiveCpp);

    // Verify C++23 & C++26 standard options are selectable
    const stdSelect = page.getByTestId('cpp-standard-select');
    await expect(stdSelect).toBeVisible();
    await stdSelect.selectOption('c++26');
    await expect(stdSelect).toHaveValue('c++26');
    await stdSelect.selectOption('c++23');
    await expect(stdSelect).toHaveValue('c++23');

    // Compile & run isolated fixture via Run button
    await page.getByTestId('run-btn').click();

    // Wait for un-newlined prompt & inline interactive stdin input
    await expect(page.getByTestId('console-stdout')).toContainText('Enter your StudentID:', {
      timeout: 20_000,
    });
    const stdinInput = page.getByTestId('interactive-stdin-input');
    await expect(stdinInput).toBeVisible();

    // Feed live stdin and submit
    await stdinInput.fill('20269988');
    await page.getByTestId('interactive-stdin-send-btn').click();

    await expect(page.getByTestId('console-stdout')).toContainText('20269988@student.curtin.edu.my', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('console-exit-summary')).toContainText('Process exited with code 0');

    // Also test Ctrl+Enter shortcut triggers run cleanly on C++26
    await stdSelect.selectOption('c++26');
    await page.getByTestId('code-editor-pane').click();
    await page.keyboard.press('Control+Enter');
    await expect(page.getByTestId('console-stdout')).toContainText('Enter your StudentID:', {
      timeout: 20_000,
    });
    await page.getByTestId('interactive-stdin-input').fill('20260001');
    await page.getByTestId('interactive-stdin-input').press('Enter');
    await expect(page.getByTestId('console-stdout')).toContainText('20260001@student.curtin.edu.my', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('console-exit-summary')).toContainText('Process exited with code 0');

    gate.assertClean();
  });

  test('triggers C++ syntax error, updates Problems count, and jumps editor cursor on click', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);

    await page.goto('/');
    await waitForWorkbenchReady(page);
    await switchToSandboxStorage(page);

    const brokenCpp = [
      '#include <iostream>',
      'int main() {',
      '    int valid = 42;',
      '    int broken = ;',
      '    std::cout << valid << "\\n";',
      '    return 0;',
      '}',
    ].join('\n');

    await createFileInRail(page, 'syntax_err.cpp', brokenCpp);

    // Wait for live compile / SARIF diagnostics or trigger Run
    await page.getByTestId('run-btn').click();

    await expect(page.getByTestId('problems-badge')).not.toContainText('0E', {
      timeout: 15_000,
    });

    await page.getByTestId('dock-tab-problems').click();
    const diagRows = page.getByTestId('problem-row-compiler');
    await expect(diagRows.first()).toBeVisible({ timeout: 10_000 });
    expect(await diagRows.count()).toBeGreaterThan(0);

    // Move editor cursor to line 1 first
    const editorInput = page.locator('[data-testid="code-editor-pane"] .monaco-editor textarea.inputarea').first();
    await editorInput.focus();
    await page.keyboard.press('Control+Home');
    await page.waitForTimeout(150);
    expect(await getActiveMonacoCursorLine(page)).toBe(1);

    // Click the diagnostic row (error is on line 4) and assert editor cursor jumps to line 4
    await diagRows.first().locator('button').first().click();
    await expect
      .poll(() => getActiveMonacoCursorLine(page), { timeout: 5_000 })
      .toBe(4);

    gate.assertClean();
  });
});
