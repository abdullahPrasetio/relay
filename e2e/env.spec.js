import { expect, test } from '@playwright/test';
import { closeApp, launchApp } from './helpers/app.js';

// The environment switcher is one pill with a menu in the sidebar. This
// covers the create/select flow after moving it out of the header.
test('creates and selects an environment from the sidebar menu', async () => {
  const session = await launchApp();
  const { page } = session;

  await page.getByTestId('env-trigger').click();
  await expect(page.getByTestId('env-menu')).toBeVisible();
  await expect(page.getByTestId('env-menu')).toContainText('No Environment');

  await page.getByText('New environment…').click();
  await page.locator('.modal input').fill('Staging');
  await page.locator('.modal input').press('Enter');

  // Creating an environment opens its variable editor.
  await expect(page.locator('.env-popover')).toBeVisible();
  await page.locator('.env-popover .icon-btn').last().click();

  await expect(page.getByTestId('env-trigger')).toContainText('Staging');

  await page.getByTestId('env-trigger').click();
  const activeItem = page.locator('.env-menu-item.active');
  await expect(activeItem).toContainText('Staging');

  await page.locator('.env-menu-item', { hasText: 'No Environment' }).click();
  await expect(page.getByTestId('env-trigger')).toContainText('No Environment');
  await expect(page.getByTestId('env-menu')).toHaveCount(0);

  await closeApp(session);
});
test('duplicates an environment and copies missing keys from another', async () => {
  const session = await launchApp();
  const { page } = session;
  try {
    // Create "Dev" with one variable via the env menu.
    await page.getByTestId('env-trigger').click();
    await page.getByText('New environment…').click();
    await page.locator('.modal input').fill('Dev');
    await page.locator('.modal input').press('Enter');
    const popover = page.locator('.env-popover');
    await popover.locator('input[placeholder="Variable"]').first().fill('base_url');
    await popover.locator('input[placeholder="Value"]').first().fill('http://localhost:3000');
    // Duplicate: the copy becomes active and keeps the variable.
    await popover.getByRole('button', { name: 'Duplicate environment' }).click();
    await expect(page.getByTestId('env-trigger')).toContainText('Dev Copy');
    await expect(popover.locator('input[placeholder="Variable"]').first()).toHaveValue('base_url');
    // Add a key only to the copy, then pull it back into Dev.
    await popover.locator('input[placeholder="Variable"]').nth(1).fill('token');
    await page.getByTestId('env-trigger').click();
    await page.locator('.env-menu-item', { hasText: /^Dev$/ }).click();
    await page.getByTestId('env-trigger').click();
    await page.getByText('Edit variables').click();
    await page.getByTestId('env-copy-from').selectOption({ label: 'Dev Copy' });
    await expect(popover.getByRole('status')).toHaveText('Added 1 variable from Dev Copy.');
    await expect(popover.locator('input[placeholder="Variable"]').nth(1)).toHaveValue('token');
    // Rename from the popover; the switcher shows the new name.
    await popover.getByRole('button', { name: 'Rename environment' }).click();
    await page.locator('.modal input').fill('Local');
    await page.locator('.modal input').press('Enter');
    await expect(page.getByTestId('env-trigger')).toContainText('Local');
    await expect(popover.locator('strong')).toHaveText('Local');
  } finally {
    await closeApp(session);
  }
});
