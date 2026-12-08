const { test, expect } = require('@playwright/test');

const isCloudflare = (url) => url.startsWith('https://challenges.cloudflare.com/');

test('Turnstile loads on the first interaction with the create form, not on page load', async ({
  page,
}) => {
  const requests = [];
  page.on('request', (r) => {
    if (isCloudflare(r.url())) requests.push(r.url());
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  expect(requests).toEqual([]);

  await page.getByLabel('Board name').focus();
  await expect(page.getByRole('button', { name: 'Create board' })).toBeEnabled({ timeout: 20000 });
  expect(requests.length).toBeGreaterThan(0);
});

test('a blocked Turnstile script shows the unavailable message once the form is used', async ({
  page,
}) => {
  await page.route('https://challenges.cloudflare.com/**', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#create-error')).toBeHidden();

  await page.getByLabel('Board name').focus();
  await expect(page.locator('#create-error')).toHaveText(
    'The human check is unavailable right now. Try again in a minute.',
  );
  await expect(page.getByRole('button', { name: 'Create board' })).toBeDisabled();
});

test('the splash shows the retrospective how-to and valid WebApplication data', async ({
  page,
}) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { level: 2, name: 'How to run a sprint retrospective' }),
  ).toBeVisible();
  const app = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
  expect(app['@type']).toBe('WebApplication');
  expect(app.name).toBe('Sprintretro');
  expect(app.offers.price).toBe('0');
  const description = await page.locator('meta[name="description"]').getAttribute('content');
  expect(description).toContain('for Scrum and Agile teams.');
  expect(app.description).toBe(description);
});
