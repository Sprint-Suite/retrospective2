const { test, expect } = require('@playwright/test');
const { closeContexts, facilitatorBoard } = require('./helpers/boards');

test.afterEach(closeContexts);

test('the splash Privacy link opens a popup with the page text and the contact address', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Privacy', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Privacy', level: 2 })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Your rights' })).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'david@sprintsuite.uk' })).toBeVisible();
  await expect(dialog.getByText('Your boards list')).toBeVisible();
  await expect(dialog.getByText('Timer mute setting')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
});

test('the board footer has a Privacy link to the page', async ({ page, baseURL }) => {
  await facilitatorBoard(page, baseURL, 'Privacy board');
  const link = page.locator('footer').getByRole('link', { name: 'Privacy', exact: true });
  await expect(link).toHaveAttribute('href', '/privacy');
  await link.click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'Who runs Sprintretro' }),
  ).toBeVisible();
});

test('/privacy is a readable page on its own', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible();
  await expect(page.getByText('14 days').first()).toBeVisible();
});
