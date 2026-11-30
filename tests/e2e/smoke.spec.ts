import { test, expect, type Page } from '@playwright/test';

async function attachErrorGuards(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.addInitScript(() => {
    (window as unknown as { __cspViolations: string[] }).__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __cspViolations: string[] }).__cspViolations.push(
        `${e.violatedDirective}:${e.blockedURI}`
      );
    });
  });

  return { consoleErrors, pageErrors };
}

test.describe('NIT Titanium AM Platform E2E Smoke', () => {
  test('desktop 1280x800: slider KPI update, lazy tabs, Demo STL, 25-row pagination & CSV export', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const guards = await attachErrorGuards(page);

    const response = await page.goto('/', { waitUntil: 'domcontentloaded' });
    expect(response?.headers()['content-security-policy'] || '').not.toBe('');
    await page.waitForSelector('#kpi_hv');

    // Single <title> and zero horizontal overflow
    expect(await page.evaluate(() => document.querySelectorAll('title').length)).toBe(1);
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(desktopOverflow).toBe(false);

    // Lazy bundles must NOT be loaded on initial Predictions paint
    const initialShowcaseLoaded = await page.evaluate(() => typeof (window as any).PinnCadShowcase !== 'undefined');
    const initialAlLoaded = await page.evaluate(() => typeof (window as any).ActiveLearningUi !== 'undefined');
    expect(initialShowcaseLoaded).toBe(false);
    expect(initialAlLoaded).toBe(false);

    // Change laser power slider and wait for RAF-scheduled KPI calculation to update #kpi_hv
    await expect(page.locator('#kpi_hv')).not.toHaveText('');
    const initialHv = await page.locator('#kpi_hv').innerText();
    await page.locator('#sl_p').evaluate((el: HTMLInputElement) => {
      el.value = '380';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.locator('#val_p')).toHaveText(/380/);
    await expect(page.locator('#kpi_hv')).not.toHaveText(initialHv);
    const updatedHv = await page.locator('#kpi_hv').innerText();
    expect(Number.isFinite(parseFloat(updatedHv))).toBe(true);
    expect(updatedHv).not.toBe(initialHv);

    // Verify CSV export triggers a real file download
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download CSV/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.csv$/i);

    // Click Melt pool & thermal tab
    await page.locator('#navBtnMeltPool').click();
    await expect(page.locator('#view_melt-pool')).toHaveClass(/active/);

    // Click Part Analyzer tab -> lazy-load PinnCadShowcase + load Demo STL
    await page.locator('#navBtnCadAnalyzer').click();
    await expect(page.locator('#view_cad-analyzer')).toHaveClass(/active/);
    await page.waitForFunction(() => typeof (window as any).PinnCadShowcase !== 'undefined');
    await page.getByRole('button', { name: /Load Demo Ti-6Al-4V Bracket/i }).click();
    await expect(page.locator('#cadStatTris')).not.toHaveText('—');
    expect(parseInt(await page.locator('#cadStatTris').innerText(), 10)).toBeGreaterThan(0);

    // Click Active Learning tab -> lazy-load ActiveLearningUi
    await page.locator('#navBtnActiveLearning').click();
    await expect(page.locator('#view_active-learning')).toHaveClass(/active/);
    await page.waitForFunction(() => typeof (window as any).ActiveLearningUi !== 'undefined');

    // Click Literature Evidence tab -> verify 25-row pagination
    await page.locator('#navBtnLit').click();
    await expect(page.locator('#view_literature')).toHaveClass(/active/);
    const rowCount = await page.locator('#papersTableBody tr').count();
    expect(rowCount).toBeGreaterThan(0);
    expect(rowCount).toBeLessThanOrEqual(25);
    await expect(page.locator('#litPageIndicator')).toContainText(/Page 1 of/);

    const cspViolations = await page.evaluate(() => (window as any).__cspViolations || []);
    expect(cspViolations).toEqual([]);
    expect(guards.consoleErrors).toEqual([]);
    expect(guards.pageErrors).toEqual([]);
  });

  test('mobile 375x812: zero horizontal overflow and zero runtime errors', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const guards = await attachErrorGuards(page);

    const response = await page.goto('/', { waitUntil: 'domcontentloaded' });
    expect(response?.headers()['content-security-policy'] || '').not.toBe('');
    await page.waitForSelector('#kpi_hv');

    expect(await page.evaluate(() => document.querySelectorAll('title').length)).toBe(1);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(mobileOverflow).toBe(false);

    const cspViolations = await page.evaluate(() => (window as any).__cspViolations || []);
    expect(cspViolations).toEqual([]);
    expect(guards.consoleErrors).toEqual([]);
    expect(guards.pageErrors).toEqual([]);
  });
});
