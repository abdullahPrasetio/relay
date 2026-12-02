import { expect, test } from '@playwright/test';
import { closeApp, launchApp } from './helpers/app.js';

test('sets an unresolved URL variable directly from the token tooltip', async () => {
  const session = await launchApp();
  const { page } = session;

  try {
    const url = page.locator('.url-input');
    await url.fill('https://jsonplaceholder.typicode.com/posts/{{id}}');
    await url.hover();

    await expect(page.getByTestId('var-value-id')).toHaveText('variable is not defined');
    await page.getByTestId('var-edit-id').click();

    await page.getByTestId('variable-value').fill('1');
    await page.getByTestId('variable-save').click();

    await url.hover();
    await expect(page.getByTestId('var-value-id')).toHaveText('1');
  } finally {
    await closeApp(session);
  }
});
test('URL field grows while focused and collapses on blur, without newlines', async () => {
  const session = await launchApp();
  const { page } = session;
  try {
    await page.setViewportSize({ width: 1280, height: 820 });
    const url = page.locator('.url-input');
    await url.fill('http://localhost:3000/short');
    const oneLine = (await url.boundingBox()).height;
    expect(oneLine).toBeLessThanOrEqual(38);
    await url.fill(`http://localhost:3000/api/v1/onboarding/${'jobRetryWorkerOnboarding/'.repeat(8)}end`);
    expect((await url.boundingBox()).height).toBeGreaterThan(oneLine + 10);
    // Back to one line once focus leaves the field.
    await page.locator('.request-title, h1, body').first().click({ position: { x: 5, y: 5 } });
    await expect.poll(async () => (await url.boundingBox()).height).toBeLessThanOrEqual(38);
    await url.focus();
    expect((await url.boundingBox()).height).toBeGreaterThan(oneLine + 10);
    // The Send button keeps its one-line height while the field grows.
    expect((await page.locator('.request-panel .send-btn').boundingBox()).height).toBeLessThanOrEqual(38);
    await url.press('End');
    await url.press('Enter');
    await expect(url).not.toHaveValue(/\n/);
  } finally {
    await closeApp(session);
  }
});
