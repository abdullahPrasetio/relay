import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { closeApp, launchAppAt, makeUserData } from './helpers/app.js';

let server;
test.afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
});

function seed(url) {
  return {
    schemaVersion: 3,
    activeWorkspaceId: 'ws_console',
    workspaces: [
      {
        id: 'ws_console',
        name: 'Default',
        collections: [
          {
            id: 'col_console',
            name: 'Console',
            scriptsTrusted: true,
            variables: [],
            items: [
              {
                id: 'req_console',
                type: 'request',
                name: 'Console request',
                method: 'GET',
                url,
                headers: [],
                preRequest: "console.log('from pre-request')",
                tests: "console.warn('from post-response', pm.response.code)",
              },
            ],
          },
        ],
        environments: [],
        globals: [],
        history: [],
        activeEnvId: null,
      },
    ],
  };
}

test('console shows script logs and the network call in order', async () => {
  server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end('{"hello":"console"}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/ping`;
  const userData = makeUserData();
  fs.writeFileSync(path.join(userData, 'rest-tamer-data.json'), JSON.stringify(seed(url)));
  const session = await launchAppAt(userData);
  const { page } = session;
  try {
    await page.getByTestId('console-toggle').click();
    const panel = page.getByTestId('console-panel');
    await expect(panel).toContainText('No logs yet');
    await page.waitForSelector('.collection-row');
    await page.getByTestId('collections-expand-all').click();
    await page.locator('.request-row', { hasText: 'Console request' }).click();
    await page.locator('.request-panel .send-btn').click();
    const rows = panel.locator('.console-list > *');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('from pre-request');
    await expect(rows.nth(1)).toContainText(url);
    await expect(rows.nth(1)).toContainText('200');
    await expect(rows.nth(2)).toContainText('from post-response 200');
    await rows.nth(1).locator('button').first().click();
    await expect(panel).toContainText('{"hello":"console"}');
    // Copy buttons put the row content on the system clipboard.
    await rows.nth(0).hover();
    await rows.nth(0).getByRole('button', { name: 'Copy message' }).click();
    await expect(rows.nth(0)).toContainText('Copied');
    expect(await session.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('from pre-request');
    await panel.getByRole('button', { name: 'Copy response body' }).click();
    expect(await session.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('{"hello":"console"}');
    await panel.getByLabel('Log level').selectOption('warn');
    await expect(rows).toHaveCount(1);
    await panel.getByRole('button', { name: 'Clear' }).click();
    await expect(panel).toContainText('No logs yet');
    await page.keyboard.press('ControlOrMeta+Alt+KeyC');
    await expect(panel).toBeHidden();
  } finally {
    await closeApp(session);
  }
});

test('console records pm.sendRequest calls and Collection Runner steps', async () => {
  server = http.createServer((req, res) => res.end(req.url === '/aux' ? 'aux-body' : 'main-body'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const data = seed(`${base}/main`);
  Object.assign(data.workspaces[0].collections[0].items[0], {
    preRequest: `pm.sendRequest('${base}/aux', () => console.log('aux done'));`,
    tests: '',
  });
  const userData = makeUserData();
  fs.writeFileSync(path.join(userData, 'rest-tamer-data.json'), JSON.stringify(data));
  const session = await launchAppAt(userData);
  const { page } = session;
  try {
    await page.getByTestId('console-toggle').click();
    const rows = page.getByTestId('console-panel').locator('.console-list > *');
    await page.waitForSelector('.collection-row');
    await page.getByTestId('collections-expand-all').click();
    await page.locator('.request-row', { hasText: 'Console request' }).click();
    await page.locator('.request-panel .send-btn').click();
    // Log from the callback, the pm.sendRequest call, then the main request.
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText(`${base}/aux`);
    await expect(rows.nth(2)).toContainText(`${base}/main`);
    await page.getByRole('button', { name: 'Clear' }).click();
    // The Collection Runner writes the same entries.
    await page.locator('.collection-row').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Run Collection' }).click();
    await page.locator('.modal').getByRole('button', { name: 'Run', exact: true }).click();
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText(`${base}/aux`);
    await expect(rows.nth(2)).toContainText(`${base}/main`);
  } finally {
    await closeApp(session);
  }
});
