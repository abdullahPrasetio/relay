import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { closeApp, launchApp, launchAppAt, makeUserData } from './helpers/app.js';

test('exports documentation with template, metadata and disclaimer', async () => {
  const session = await launchApp();
  const { page } = session;

  try {
    await page.locator('.collection-row .kebab-btn').first().click();
    await page.getByText('Export docs…').click();
    await expect(page.getByTestId('docs-export-modal')).toBeVisible();

    await page.getByTestId('docs-template-professional').check();
    await page.getByTestId('docs-export-theme').selectOption('dark');
    await page.getByTestId('docs-export-language').selectOption('id');
    await page.getByTestId('docs-export-author').fill('Alice');
    await page.getByTestId('docs-export-prepared-for').fill('Bob');
    await page.getByTestId('docs-export-disclaimer').fill('No liability accepted.');
    await page.getByTestId('docs-export-json').check();
    await expect(page.getByTestId('docs-export-json')).toBeChecked();
    await expect(page.getByTestId('docs-export-summary')).toBeChecked();
    await expect(page.getByTestId('docs-export-resolve-vars')).toBeChecked();
    await expect(page.getByTestId('docs-export-watermark')).toBeChecked();
    await expect(page.getByTestId('docs-export-pdf')).toBeVisible();

    await page.getByTestId('docs-export-preview-toggle').click();
    const html = await page.getByTestId('docs-export-preview').evaluate((node) => node.srcdoc);
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('template-professional');
    expect(html).toContain('Disusun oleh');
    expect(html).toContain('Ditujukan untuk');
    expect(html).toContain('Alice');
    expect(html).toContain('Bob');
    expect(html).toContain('No liability accepted.');
    expect(html).toContain('Disusun oleh Alice • Untuk Bob');
    expect(html).toContain('Lampiran collection');
    expect(html).toContain('Definisi collection (JSON)');
    expect(html).not.toContain('<script');

    await page.getByTestId('docs-export-preview-toggle').click();
    await page.getByTestId('docs-export-watermark').uncheck();
    await page.getByTestId('docs-export-preview-toggle').click();
    const withoutWatermark = await page
      .getByTestId('docs-export-preview')
      .evaluate((node) => node.srcdoc);
    expect(withoutWatermark).not.toContain('Disusun oleh Alice • Untuk Bob');
  } finally {
    await closeApp(session);
  }
});

test('exported HTML lists response codes from examples and tests', async () => {
  const userData = makeUserData();
  const request = {
    id: 'req_rc',
    type: 'request',
    name: 'Onboarding',
    method: 'POST',
    url: 'http://localhost:3000/api/v1/onboarding',
    headers: [],
    tests: 'pm.response.to.have.status(404)',
    examples: [
      { id: 'ex_ok', name: 'Ok', response: { status: 200, body: '{"responseCode":"2001700","responseMessage":"Successful"}' } },
      { id: 'ex_bad', name: 'Bad', response: { status: 400, body: '{"responseCode":"4001701","responseMessage":"Invalid field"}' } },
    ],
  };
  const data = {
    schemaVersion: 3,
    activeWorkspaceId: 'ws_rc',
    workspaces: [
      {
        id: 'ws_rc',
        name: 'Default',
        collections: [{ id: 'col_rc', name: 'RC', variables: [], items: [request] }],
        environments: [],
        globals: [],
        history: [],
        activeEnvId: null,
      },
    ],
  };
  fs.writeFileSync(path.join(userData, 'rest-tamer-data.json'), JSON.stringify(data));
  const session = await launchAppAt(userData);
  const { page } = session;
  try {
    await page.locator('.collection-row .kebab-btn').first().click();
    await page.getByText('Export docs…').click();
    await page.getByTestId('docs-export-preview-toggle').click();
    const html = await page.getByTestId('docs-export-preview').evaluate((node) => node.srcdoc);
    expect(html).toContain('<h3>Response codes</h3>');
    expect(html).toContain('<tr><td>200</td><td>2001700</td><td>Successful</td></tr>');
    expect(html).toContain('<tr><td>400</td><td>4001701</td><td>Invalid field</td></tr>');
    expect(html).toContain('<tr><td>404</td><td>—</td><td>Expected by the request tests</td></tr>');
  } finally {
    await closeApp(session);
  }
});
