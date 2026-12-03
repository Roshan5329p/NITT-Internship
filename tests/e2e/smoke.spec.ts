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
  test('pin baseline, compare live deltas, swap, revert, and unpin', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#kpi_hv');

    await page.getByRole('button', { name: 'Pin Baseline' }).click();
    await expect(page.locator('#baselineStatus')).toBeVisible();
    await expect(page.locator('#baselineDelta_ved')).toContainText('0.0');
    expect(await page.locator('.baseline-slider-tick').count()).toBe(6);
    expect(await page.evaluate(() => new URL(location.href).searchParams.get('base')?.split(',').length)).toBe(6);

    await page.locator('#navBtnDefectMap').click();
    await expect(page.locator('#baselineMapVector')).toHaveAttribute('display', 'inline');

    await page.locator('#sl_p').evaluate((el: HTMLInputElement) => {
      el.value = '380';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator('#baselineDelta_ved')).not.toContainText('+0.0', { timeout: 5000 });
    await page.waitForFunction(() => new URL(location.href).searchParams.has('base'));

    await page.getByRole('button', { name: 'Swap' }).click();
    await expect(page.locator('#baselineParamsLabel')).toContainText('Base: 380W');
    await expect(page.locator('#sl_p')).toHaveValue('280');
    await expect.poll(() => page.evaluate(() => new URL(location.href).searchParams.get('base')?.split(',')[0])).toBe('380');

    await page.getByRole('button', { name: 'Revert' }).click();
    await expect(page.locator('#sl_p')).toHaveValue('380');
    await expect(page.locator('#baselineDelta_ved')).toContainText('0.0');

    await page.getByRole('button', { name: 'Unpin' }).click();
    await expect(page.getByRole('button', { name: 'Pin Baseline' })).toBeVisible();
    expect(await page.locator('.baseline-slider-tick').count()).toBe(0);
    expect(await page.evaluate(() => new URL(location.href).searchParams.has('base'))).toBe(false);

    await page.goto('/?proc=lpbf&P=320&v=1000&h=100&t=40&db=90&T0=225&base=280,960,110,40,80,200', {
      waitUntil: 'domcontentloaded'
    });
    await expect(page.locator('#baselineStatus')).toBeVisible();
    await expect(page.locator('#baselineParamsLabel')).toContainText('Base: 280W');
    await expect(page.locator('#sl_p')).toHaveValue('320');
    await expect(page.locator('#baselineDelta_ved')).not.toContainText('0.0');
  });

  test('desktop 1280x800: slider KPI update, lazy tabs, Demo STL, 25-row pagination & CSV export', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: 'dark' });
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

    // Verify #litMlComparatorCard dropdown has zero "Params N/A" entries
    const compNaCount = await page.locator('#litCompPaperSelect option').evaluateAll(
      (opts) => opts.filter((o) => /Params N\/A/i.test(o.textContent || '')).length
    );
    expect(compNaCount).toBe(0);

    // Verify clickable DOI link in #litCompMetaStrip updates dynamically and never shows "DOI N/A"
    await page.locator('#litCompPaperSelect').selectOption('P-02');
    const doiLink = page.locator('#litCompMetaStrip a[href^="https://doi.org/"]');
    await expect(doiLink).toBeVisible();
    await expect(doiLink).toHaveAttribute('target', '_blank');
    await expect(doiLink).toHaveAttribute('rel', /noopener/);
    await expect(doiLink).toHaveAttribute('rel', /noreferrer/);
    const firstHref = await doiLink.getAttribute('href');
    const firstText = await doiLink.innerText();
    expect(firstHref).toBe('https://doi.org/10.1016/j.jmatprotec.2022.117547');
    expect(firstText).toContain('DOI: 10.1016/j.jmatprotec.2022.117547');

    await page.locator('#litCompPaperSelect').selectOption('P-10');
    await expect(doiLink).toHaveAttribute('href', 'https://doi.org/10.3390/ma13153348');
    await expect(doiLink).toContainText('DOI: 10.3390/ma13153348');
    expect(await doiLink.innerText()).not.toContain('10.1016/j.jmatprotec.2022.117547');
    await expect(page.locator('#litCompMetaStrip')).not.toContainText('DOI N/A');

    // Paper without verified DOI falls back to a safe https:// Scholar link instead of "DOI N/A"
    await page.locator('#litCompPaperSelect').selectOption('P-38');
    await expect(page.locator('#litCompMetaStrip a[href^="https://scholar.google.com/"]')).toBeVisible();
    await expect(page.locator('#litCompMetaStrip')).not.toContainText('DOI N/A');

    // Click Defect Process Window tab -> inspect filter bar, callout, clickable zones & Binder Jetting axes
    await page.locator('#navBtnDefectMap').click();
    await expect(page.locator('#view_defect-map')).toHaveClass(/active/);
    await expect(page.locator('#defectCalloutGroup')).toBeVisible();
    await page.locator('.defect-layer-btn[data-layer="porosity"]').click();
    await expect(page.locator('.defect-layer-btn[data-layer="porosity"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.defect-zone-interactive[data-zone="keyhole"]').click();
    await expect(page.locator('#btnResetPinnedZone')).toBeVisible();
    const proofLinksCount = await page.locator('#defectProofGrid a[href^="https://"]').count();
    expect(proofLinksCount).toBeGreaterThan(0);
    await page.locator('#btnResetPinnedZone').click();

    // Switch to Binder Jetting -> confirm Sintering Temp vs Soak Time axes update on Defect Window SVG
    await page.getByRole('radio', { name: /Binder Jetting/i }).click();
    await expect(page.locator('#defectXAxisLabel')).toHaveText(/Soak Time \[min\]/);
    await expect(page.locator('#defectYAxisLabel')).toHaveText(/Sintering Temp \[°C\]/);
    await expect(page.locator('#defectProofGrid .defect-proof-card').first()).toBeVisible();

    // Switch back to LPBF for downstream checks
    await page.getByRole('radio', { name: /LPBF/i }).click();

    // Click Melt pool & thermal tab
    await page.locator('#navBtnMeltPool').click();
    await expect(page.locator('#view_melt-pool')).toHaveClass(/active/);

    // Click Part Analyzer tab -> lazy-load PinnCadShowcase + load Demo STL
    await page.locator('#navBtnCadAnalyzer').click();
    await expect(page.locator('#view_cad-analyzer')).toHaveClass(/active/);
    await page.waitForFunction(() => typeof (window as any).PinnCadShowcase !== 'undefined');
    await page.getByRole('button', { name: /Load Demo Ti-6Al-4V Bracket/i }).click();
    await expect(page.locator('#cadStatTris')).not.toHaveText('—');
    const demoTris = await page.locator('#cadStatTris').innerText();
    expect(parseInt(demoTris, 10)).toBeGreaterThan(0);

    // Upload corrupt STL -> must reject cleanly via role="alert" while preserving existing mesh
    await page.locator('#cadFileInput').setInputFiles({
      name: 'corrupt_probe.stl',
      mimeType: 'application/sla',
      buffer: (globalThis as unknown as { Buffer: { from(s: string): never } }).Buffer.from('NOT_A_VALID_STL')
    });
    await expect(page.locator('#cadGuardrailBox')).toHaveAttribute('role', 'alert');
    await expect(page.locator('#cadGuardrailBox')).toBeVisible();
    await expect(page.locator('#cadStatTris')).toHaveText(demoTris);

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

    // Switch back to Defect Process Window -> verify dark mode is permanently locked and toggle is removed
    await page.locator('#navBtnDefectMap').click();
    await expect(page.locator('#view_defect-map')).toHaveClass(/active/);
    await expect(page.locator('#themeToggleBtn')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Emulate light OS scheme & inject stale light localStorage -> reload must still lock dark mode
    await page.emulateMedia({ colorScheme: 'light' });
    await page.evaluate(() => {
      localStorage.setItem('matsci-theme', 'light');
      localStorage.setItem('snow_theme', 'light');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#kpi_hv');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    await expect(page.locator('#themeToggleBtn')).toHaveCount(0);

    await page.locator('#navBtnDefectMap').click();
    await expect(page.locator('#view_defect-map')).toHaveClass(/active/);
    const darkChartStats = await page.evaluate(() => {
      const rootCs = getComputedStyle(document.documentElement);
      const axisLbl = document.querySelector('#defectXAxisLabel');
      const axisCs = axisLbl ? getComputedStyle(axisLbl) : null;
      return {
        saved: localStorage.getItem('matsci-theme'),
        bg: rootCs.getPropertyValue('--chart-bg').trim().toLowerCase(),
        text: rootCs.getPropertyValue('--chart-text').trim().toLowerCase(),
        axisWeight: axisCs ? parseInt(axisCs.fontWeight, 10) : 0
      };
    });
    expect(darkChartStats.saved).toBe('dark');
    expect(darkChartStats.bg).toBe('#070b14');
    expect(darkChartStats.text).toBe('#f8fafc');
    expect(darkChartStats.axisWeight).toBeGreaterThanOrEqual(700);

    await page.locator('#navBtnDigitalTwin').click();
    await expect(page.locator('#view_digital-twin')).toHaveClass(/active/);
    await page.locator('#navBtnProcessMap').click();
    await expect(page.locator('#view_process-map')).toHaveClass(/active/);
    await page.locator('#navBtnMeltPool').click();
    await expect(page.locator('#view_melt-pool')).toHaveClass(/active/);
    await page.locator('#navBtnActiveLearning').click();
    await expect(page.locator('#view_active-learning')).toHaveClass(/active/);
    await page.waitForFunction(() => typeof (window as any).ActiveLearningUi !== 'undefined');
    await page.locator('#navBtnCadAnalyzer').click();
    await expect(page.locator('#view_cad-analyzer')).toHaveClass(/active/);
    await page.waitForFunction(() => typeof (window as any).PinnCadShowcase !== 'undefined');
    await page.locator('#navBtnPredictions').click();
    await expect(page.locator('#view_predictions')).toHaveClass(/active/);

    // Verify Digital Twin wording & zero unlabeled visible inputs/selects
    const a11yAudit = await page.evaluate(() => {
      const hasStaleFeaText = document.body.innerText.includes('Coupled FEA Twin');
      const unlabeled: string[] = [];
      document.querySelectorAll('input, select, textarea').forEach((el) => {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || (el as HTMLElement).offsetParent === null) return;
        const type = (el.getAttribute('type') || '').toLowerCase();
        if (type === 'hidden') return;
        const hasAria = Boolean(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby'));
        const id = el.getAttribute('id');
        const hasForLabel = Boolean(id && document.querySelector(`label[for="${CSS.escape(id)}"]`));
        const hasWrapLabel = Boolean(el.closest('label'));
        if (!hasAria && !hasForLabel && !hasWrapLabel) {
          unlabeled.push(`${el.tagName}#${id || ''}`);
        }
      });
      return { hasStaleFeaText, unlabeled };
    });
    expect(a11yAudit.hasStaleFeaText).toBe(false);
    expect(a11yAudit.unlabeled).toEqual([]);

    const cspViolations = await page.evaluate(() => (window as any).__cspViolations || []);
    expect(cspViolations).toEqual([]);
    expect(guards.consoleErrors).toEqual([]);
    expect(guards.pageErrors).toEqual([]);

    // Verify methodology.html locks dark mode cleanly without a toggle button
    const methResp = await page.goto('/methodology.html', { waitUntil: 'domcontentloaded' });
    expect(methResp?.headers()['content-security-policy'] || '').not.toBe('');
    expect(await page.evaluate(() => document.querySelectorAll('title').length)).toBe(1);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('#themeToggleBtn')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('matsci-theme'))).toBe('dark');
    const methCsp = await page.evaluate(() => (window as any).__cspViolations || []);
    expect(methCsp).toEqual([]);
    expect(guards.consoleErrors).toEqual([]);
    expect(guards.pageErrors).toEqual([]);
  });

  test('mobile 375x812: zero horizontal overflow and zero runtime errors', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: 'light' });
    const guards = await attachErrorGuards(page);

    const response = await page.goto('/', { waitUntil: 'domcontentloaded' });
    expect(response?.headers()['content-security-policy'] || '').not.toBe('');
    await page.waitForSelector('#kpi_hv');

    expect(await page.evaluate(() => document.querySelectorAll('title').length)).toBe(1);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('#themeToggleBtn')).toHaveCount(0);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(mobileOverflow).toBe(false);

    const cspViolations = await page.evaluate(() => (window as any).__cspViolations || []);
    expect(cspViolations).toEqual([]);
    expect(guards.consoleErrors).toEqual([]);
    expect(guards.pageErrors).toEqual([]);
  });

  test('offline /api/papers fallback renders local catalog with zero runtime errors', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: 'dark' });
    const guards = await attachErrorGuards(page);
    await page.route('**/api/papers*', (route) => route.abort());

    const response = await page.goto('/', { waitUntil: 'domcontentloaded' });
    expect(response?.headers()['content-security-policy'] || '').not.toBe('');
    await page.waitForSelector('#kpi_hv');

    await page.locator('#navBtnLit').click();
    await expect(page.locator('#view_literature')).toHaveClass(/active/);
    const fallbackRows = await page.locator('#papersTableBody tr').count();
    expect(fallbackRows).toBeGreaterThan(0);
    expect(fallbackRows).toBeLessThanOrEqual(25);
    await expect(page.locator('#litPageIndicator')).toContainText(/Page 1 of/);

    const cspViolations = await page.evaluate(() => (window as any).__cspViolations || []);
    expect(cspViolations).toEqual([]);
    expect(guards.pageErrors).toEqual([]);
  });

  test('literature mechanical curve chart: live ML overlay, benchmark paper selector, creep guard, and CSV upload/error safety', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: 'dark' });
    const guards = await attachErrorGuards(page);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#kpi_hv');

    await page.locator('#navBtnLit').click();
    await expect(page.locator('#view_literature')).toHaveClass(/active/);

    // Compare with ML ON by default + live telemetry visible
    await expect(page.locator('#btnLitCompareMl')).toHaveAttribute('aria-pressed', 'true');
    const initialStrip = await page.locator('#litTopicTelemetryStrip').innerText();
    expect(initialStrip).toMatch(/RMSE|ΔYS/);

    // Adjusting laser power slider updates the telemetry strip live while literature tab is active
    await page.locator('#sl_p').evaluate((el: HTMLInputElement) => {
      el.value = '410';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.locator('#litTopicTelemetryStrip')).not.toHaveText(initialStrip, { timeout: 5000 });

    // Select benchmark paper P-38 in comparator source dropdown -> parameter toggle & DOI link render
    await page.locator('#litCompareSourceSelect').selectOption('P-38');
    await expect(page.locator('#litCompareParamModeWrap')).toBeVisible();
    const doiLink = page.locator('#litTopicTelemetryStrip .lit-telem-doi-link');
    if (await doiLink.count()) {
      await expect(doiLink).toHaveAttribute('href', /^https:\/\/doi\.org\/10\./);
      await expect(doiLink).toHaveAttribute('target', '_blank');
    }

    // Topic 5. Creep must display honest surrogate boundary notice
    await page.locator('#litTopicPills button', { hasText: '5. Creep' }).click();
    await expect(page.locator('#litTopicTelemetryStrip')).toContainText('Literature Reference Only — No ML Creep Surrogate');

    const uploadCsvToInput = async (name: string, content: string) => {
      await page.locator('#litExpCsvInput').evaluate(
        (el: HTMLInputElement, payload: { name: string; content: string }) => {
          const dt = new DataTransfer();
          dt.items.add(new File([payload.content], payload.name, { type: 'text/csv' }));
          el.files = dt.files;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        },
        { name, content }
      );
    };

    // Return to 1. Stress vs Strain and upload valid experimental tensile CSV
    await page.locator('#litTopicPills button', { hasText: '1. Stress vs Strain' }).click();
    const validCsv = [
      'strain,stress_mpa',
      '0.000,0',
      '0.008,905',
      '0.020,1045',
      '0.050,1105',
      '0.085,1120'
    ].join('\n');
    await uploadCsvToInput('my_tensile_test.csv', validCsv);
    await expect(page.locator('#litCsvFileBadge')).toBeVisible();
    await expect(page.locator('#litCsvFileBadge')).toContainText('my_tensile_test.csv');
    await expect(page.locator('#btnLitClearCsv')).toBeVisible();
    await expect(page.locator('#litTopicTelemetryStrip')).toContainText('Curve RMSE');
    await expect(page.locator('#litCsvErrorBox')).toBeHidden();

    // Malformed CSV must trigger role="alert" AND preserve existing valid uploaded curve
    await uploadCsvToInput('<img src=x>.csv', 'strain,stress\n0.01,NaN\n0.02,invalid_text');
    await expect(page.locator('#litCsvErrorBox')).toBeVisible();
    await expect(page.locator('#litCsvFileBadge')).toContainText('my_tensile_test.csv');

    // Clear CSV hides badges & removes uploaded curve cleanly
    await page.locator('#btnLitClearCsv').click();
    await expect(page.locator('#litCsvFileBadge')).toBeHidden();
    await expect(page.locator('#btnLitClearCsv')).toBeHidden();

    // Responsive check at mobile 375x812 inside Literature tab
    await page.setViewportSize({ width: 375, height: 812 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(mobileOverflow).toBe(false);

    expect(await page.evaluate(() => document.querySelectorAll('title').length)).toBe(1);
    const cspViolations = await page.evaluate(() => (window as any).__cspViolations || []);
    expect(cspViolations).toEqual([]);
    expect(guards.consoleErrors).toEqual([]);
    expect(guards.pageErrors).toEqual([]);
  });
});
