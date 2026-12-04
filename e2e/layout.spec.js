// page.evaluate callbacks run in the renderer, where these browser globals exist.
/* global document, getComputedStyle */
import { expect, test } from '@playwright/test';
import { closeApp, launchApp } from './helpers/app.js';

let session;
test.afterEach(async () => {
  if (session) await closeApp(session);
  session = null;
});

test('header doubles as the title bar and reserves room for window controls', async () => {
  session = await launchApp();
  const { page } = session;
  const info = await page.evaluate(() => {
    const bar = document.querySelector('.topbar');
    const style = getComputedStyle(bar);
    return {
      platform: document.documentElement.dataset.platform,
      height: bar.getBoundingClientRect().height,
      drag: style.webkitAppRegion,
      searchDrag: getComputedStyle(document.querySelector('.global-search')).webkitAppRegion,
      paddingLeft: parseFloat(style.paddingLeft),
    };
  });
  expect(info.platform).toBe(process.platform);
  expect(info.height).toBe(44);
  expect(info.drag).toBe('drag');
  expect(info.searchDrag).toBe('no-drag');
  if (process.platform === 'darwin') expect(info.paddingLeft).toBeGreaterThanOrEqual(80);
  await expect(page.locator('.global-search-kbd')).toHaveText(process.platform === 'darwin' ? '⌘K' : 'Ctrl K');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.locator('.modal')).toBeVisible();
});

test('bundled Inter and IBM Plex Mono fonts are loaded', async () => {
  session = await launchApp();
  const { page } = session;
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      ui: document.fonts.check("13px 'Inter Variable'"),
      mono: document.fonts.check("13px 'IBM Plex Mono'"),
      body: getComputedStyle(document.body).fontFamily,
    };
  });
  expect(fonts.ui).toBe(true);
  expect(fonts.mono).toBe(true);
  expect(fonts.body).toMatch(/^"Inter Variable"/);
});

test('opening the console leaves the rail and sidebar at full height', async () => {
  session = await launchApp();
  const { page } = session;
  const rail = page.locator('.activity-rail');
  const before = (await rail.boundingBox()).height;
  await page.getByTestId('console-toggle').click();
  await expect(page.getByTestId('console-panel')).toBeVisible();
  expect((await rail.boundingBox()).height).toBe(before);
  const workspace = await page.locator('main.workspace').boundingBox();
  const panel = await page.getByTestId('console-panel').boundingBox();
  expect(panel.x).toBeGreaterThanOrEqual(workspace.x);
});

test('authorization shows the type picker beside the fields', async () => {
  session = await launchApp();
  const { page } = session;
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.getByRole('button', { name: 'Authorization' }).click();
  await page.locator('#auth-type-select').selectOption('bearer');
  const type = await page.locator('.auth-type').boundingBox();
  const fields = await page.locator('.auth-fields').boundingBox();
  expect(fields.x).toBeGreaterThanOrEqual(type.x + type.width - 1);
  expect(Math.abs(fields.y - type.y)).toBeLessThan(10);
  await expect(page.locator('.auth-type .auth-hint')).toContainText('Authorization header');
});

test('header table has a description column', async () => {
  session = await launchApp();
  const { page } = session;
  await page.getByRole('button', { name: /^Headers/ }).click();
  await expect(page.locator('.kv th', { hasText: 'Description' })).toBeVisible();
  await page.locator('input[placeholder="Description (optional)"]').first().fill('Why this header');
  await expect(page.locator('input[placeholder="Description (optional)"]').first()).toHaveValue('Why this header');
});

test('macOS full screen drops the traffic-light inset', async () => {
  test.skip(process.platform !== 'darwin', 'traffic lights exist only on macOS');
  session = await launchApp();
  const { app, page } = session;
  const padding = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.topbar')).paddingLeft));
  expect(await padding()).toBeGreaterThanOrEqual(80);
  // Emit the same event main.js forwards, instead of animating a real full screen.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('enter-full-screen'));
  await expect.poll(padding).toBeLessThan(20);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].emit('leave-full-screen'));
  await expect.poll(padding).toBeGreaterThanOrEqual(80);
});
