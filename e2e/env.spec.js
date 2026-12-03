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
    await page.getByTestId('env-copy-open').click();
    await expect(page.getByTestId('env-copy-source')).toHaveValue(/.+/);
    // Missing key preselected; existing key listed but not ticked.
    await expect(page.locator('.env-copy-row', { hasText: 'token' }).locator('input')).toBeChecked();
    await expect(page.locator('.env-copy-row', { hasText: 'base_url' }).locator('input')).not.toBeChecked();
    await page.getByTestId('env-copy-apply').click();
    await expect(popover.locator('input[placeholder="Variable"]').nth(1)).toHaveValue('token');
    // Rename from the popover; the switcher shows the new name.
    await popover.getByRole('button', { name: 'Rename environment' }).click();
    await page.locator('.modal input').fill('Local');
    await page.locator('.modal input').press('Enter');
    await expect(page.getByTestId('env-trigger')).toContainText('Local');
    await expect(popover.locator('strong')).toHaveText('Local');
    // Right-click in the Environments list offers the same actions.
    await popover.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Environments' }).first().click();
    await page.locator('.tree-row', { hasText: 'Local' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect(page.locator('.tree-row', { hasText: 'Local Copy' })).toBeVisible();
    // The ⋯ menu offers the same actions; double-click on the name renames.
    await page.locator('.tree-row', { hasText: 'Local Copy' }).getByRole('button', { name: 'Environment actions' }).click();
    await expect(page.locator('.kebab-menu')).toContainText('Copy variables from…');
    await expect(page.locator('.kebab-menu').getByRole('button', { name: 'Export' })).toBeVisible();
    await page.locator('.kebab-backdrop').click({ force: true });
    await page.locator('.tree-row .tree-label', { hasText: 'Local Copy' }).dblclick();
    await page.locator('.modal input').fill('QA');
    await page.locator('.modal input').press('Enter');
    await expect(page.locator('.tree-row', { hasText: /^QA$/ })).toBeVisible();
  } finally {
    await closeApp(session);
  }
});
