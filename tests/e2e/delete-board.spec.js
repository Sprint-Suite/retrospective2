const { test, expect } = require('@playwright/test');
const { closeContexts, joinAs, facilitatorBoard } = require('./helpers/boards');

test.afterEach(closeContexts);

async function openDelete(page) {
  await page.getByRole('button', { name: 'More facilitator actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete board…' }).click();
  return page.getByRole('dialog');
}

test('Delete stays disabled until the exact name is typed, then removes the board for everyone', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Doomed board');
  const ben = await joinAs(browser, baseURL, links.teamLink, 'Ben');

  const dialog = await openDelete(page);
  await expect(dialog.getByRole('heading')).toHaveText('Delete "Doomed board"?');
  const confirm = dialog.getByRole('button', { name: 'Delete board', exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Board name').fill('Doomed');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Board name').fill('  Doomed board ');
  await expect(confirm).toBeEnabled();
  await confirm.click();

  for (const p of [page, ben]) {
    await expect(p.getByText('This board has been deleted')).toBeVisible();
    await expect(p.getByText('Everything on it is gone.')).toBeVisible();
  }

  await ben.reload();
  await expect(
    ben.getByText("This link isn't valid, or the board has been deleted."),
  ).toBeVisible();
  await ben.goto('/');
  await expect(ben.getByText('Doomed board')).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByText('Doomed board')).toHaveCount(0);
});

test('a member who loses the deleted frame ends on the invalid screen', async ({
  page,
  browser,
  baseURL,
}) => {
  const links = await facilitatorBoard(page, baseURL, 'Lost frame');
  const ben = await (await browser.newContext()).newPage();
  await ben.routeWebSocket(/\/ws$/, (route) => {
    const server = route.connectToServer();
    server.onMessage((message) => {
      if (typeof message === 'string' && message.includes('"code":"deleted"')) return;
      route.send(message);
    });
    route.onMessage((message) => server.send(message));
  });
  await ben.goto(links.teamLink);
  await ben.getByLabel('Your name').fill('Ben');
  await ben.getByRole('button', { name: 'Join board' }).click();
  await expect(ben.locator('#team-list li').filter({ hasText: 'Ben' })).toBeVisible();

  const dialog = await openDelete(page);
  await dialog.getByLabel('Board name').fill('Lost frame');
  await dialog.getByRole('button', { name: 'Delete board', exact: true }).click();

  await expect(ben.getByText("This link isn't valid, or the board has been deleted.")).toBeVisible({
    timeout: 20000,
  });
  await ben.context().close();
});
