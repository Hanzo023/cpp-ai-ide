import { expect, test } from '@playwright/test';
import {
  attachErrorGates,
  createFileInRail,
  switchToSandboxStorage,
  waitForWorkbenchReady,
} from './helpers';

test.describe('Gate 4 & 5: Cross-Language Foreign Highlighting, SQL, HTML Sandbox & Pseudocode', () => {
  test('flags Python inside .cpp with Violet --diag-foreign, switches to Python, and executes cleanly', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);

    await page.goto('/');
    await waitForWorkbenchReady(page);
    await switchToSandboxStorage(page);

    const pythonInsideCpp = [
      'def hello():',
      '    print("world")',
      'hello()',
    ].join('\n');

    await createFileInRail(page, 'mismatch.cpp', pythonInsideCpp);

    // Assert Violet .diag-foreign-wavy decoration renders in Monaco
    const foreignDeco = page
      .locator('[data-testid="code-editor-pane"] .monaco-editor .diag-foreign-wavy')
      .first();
    await expect(foreignDeco).toBeVisible({ timeout: 10_000 });

    const decoColor = await foreignDeco.evaluate(
      (el) => getComputedStyle(el).textDecorationColor
    );
    expect(decoColor).toBe('rgb(168, 85, 247)');

    // Assert Foreign Syntax top banner appears
    const banner = page.getByTestId('foreign-syntax-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Python');

    // Open Problems tab and verify Foreign Syntax filter shows the mismatch row
    await page.getByTestId('dock-tab-problems').click();
    await page.getByTestId('problems-filter-foreign').click();
    await expect(page.getByTestId('problem-row-foreign').first()).toBeVisible();

    // Click "Switch to Python"
    await page.getByTestId('banner-switch-language-btn').click();
    await expect(page.getByTestId('language-picker-btn')).toContainText('Python');
    await expect(page.getByTestId('foreign-syntax-banner')).toHaveCount(0);

    // Run Python and verify "world" prints
    await page.getByTestId('run-btn').click();
    await expect(page.getByTestId('console-stdout')).toContainText('world', {
      timeout: 15_000,
    });
    await expect(page.getByTestId('console-exit-summary')).toContainText('Process exited with code 0');

    gate.assertClean();
  });

  test('executes SQL table results, sandboxed HTML Live Preview, and Universal Pseudocode VCR trace', async ({
    page,
  }) => {
    const gate = attachErrorGates(page);

    await page.goto('/');
    await waitForWorkbenchReady(page);
    await switchToSandboxStorage(page);

    // 1) SQL Table
    const sqlQuery = [
      'CREATE TABLE engineers (id INTEGER, name TEXT);',
      "INSERT INTO engineers VALUES (1, 'Ada'), (2, 'Grace');",
      'SELECT id, name FROM engineers ORDER BY id;',
    ].join('\n');
    await createFileInRail(page, 'demo.sql', sqlQuery);
    await page.getByTestId('run-btn').click();

    const sqlPanel = page.getByTestId('sql-results-tab-panel');
    await expect(sqlPanel).toBeVisible({ timeout: 15_000 });
    await expect(sqlPanel.locator('table')).toBeVisible({ timeout: 15_000 });
    await expect(sqlPanel.locator('table')).toContainText('Ada');
    await expect(sqlPanel.locator('table')).toContainText('Grace');

    // 2) HTML Live Preview (strictly sandbox="allow-scripts", never allow-same-origin)
    const htmlCode = [
      '<!DOCTYPE html>',
      '<html>',
      '<head><title>Preview Test</title></head>',
      '<body>',
      '  <h1 id="title">Sandbox Preview Ready</h1>',
      '  <script>console.log("preview-bridge-ok");</script>',
      '</body>',
      '</html>',
    ].join('\n');
    await createFileInRail(page, 'demo.html', htmlCode);
    await page.getByTestId('run-btn').click();

    const previewPanel = page.getByTestId('live-preview-tab-panel');
    await expect(previewPanel).toBeVisible();
    const iframe = page.getByTestId('live-preview-iframe');
    await expect(iframe).toBeVisible();
    const sandboxAttr = await iframe.getAttribute('sandbox');
    expect(sandboxAttr).toBe('allow-scripts');
    expect(sandboxAttr).not.toContain('allow-same-origin');

    await expect(page.frameLocator('[data-testid="live-preview-iframe"]').locator('#title')).toHaveText(
      'Sandbox Preview Ready',
      { timeout: 10_000 }
    );

    // Verify preview console receives bridged log
    await page.getByTestId('preview-console-toggle').click();
    await expect(previewPanel).toContainText('preview-bridge-ok');

    // 3) Universal Pseudocode Output + VCR Step Trace
    const pseudoCode = [
      'DECLARE sum : INTEGER',
      'sum <- 0',
      'FOR k <- 1 TO 3',
      '    sum <- sum + k',
      'NEXT k',
      'OUTPUT sum',
    ].join('\n');
    await createFileInRail(page, 'demo.pseudo', pseudoCode);
    await page.getByTestId('run-btn').click();

    await expect(page.getByTestId('console-stdout')).toContainText('6', { timeout: 10_000 });
    await expect(page.getByTestId('console-exit-summary')).toContainText('Process exited with code 0');

    // Step through Pseudocode with VCR controls
    await page.getByTestId('step-btn').click();
    const stepPanel = page.getByTestId('step-memory-tab-panel');
    await expect(stepPanel).toBeVisible();
    await expect(page.getByTestId('vcr-next-btn')).toBeEnabled({ timeout: 10_000 });
    await page.getByTestId('vcr-last-btn').click();
    await expect(page.getByTestId('debug-var-sum')).toContainText('6');

    gate.assertClean();
  });
});
