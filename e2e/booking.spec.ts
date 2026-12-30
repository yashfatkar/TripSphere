import { type Browser, expect, type Page, test } from '@playwright/test';

async function open(browser: Browser, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  return page;
}

test('a visitor searches, signs in, books, pays, plans and cancels', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/');
  await page.getByLabel('Where to?').fill('Goa');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: 'Palm Shore Resort' }).click();
  await page.getByRole('row', { name: /Standard Room.*Flexible No breakfast/ }).getByRole('button').click();
  await page.getByRole('link', { name: 'Sign in to book' }).click();
  await page.getByRole('button', { name: /^Traveler/ }).click();

  await page.getByRole('row', { name: /Standard Room.*Flexible No breakfast/ }).getByRole('button').click();
  await page.getByLabel('Phone').fill('+91 90000 00001');
  await page.getByRole('button', { name: 'Hold this room' }).click();
  await expect(page.getByRole('timer')).toBeVisible();
  await page.getByRole('button', { name: 'Test: card declined' }).click();
  await expect(page.getByText('The payment was declined')).toBeVisible();
  await page.getByRole('button', { name: 'Pay now' }).click();
  await expect(page.getByText('Confirmed').first()).toBeVisible();

  await page.getByRole('link', { name: 'My plan' }).click();
  await page.getByRole('link', { name: 'Check in at Palm Shore Resort' }).click();
  await page.getByLabel('Reason').fill('Plans changed');
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Money back').last()).toBeVisible();
  await expect(page.getByText('done')).toBeVisible({ timeout: 15_000 });
});

test('a manager closes a night and travelers no longer see the room', async ({ browser }) => {
  const manager = await open(browser, 'Hotel manager');
  await manager.getByRole('link', { name: 'Blue Tide Guest House' }).click();
  const day = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
  const next = new Date(Date.now() + 41 * 86_400_000).toISOString().slice(0, 10);
  for (const room of ['Standard Room', 'Family Suite']) {
    await manager.getByRole('row', { name: new RegExp(room) }).getByRole('button', { name: 'Calendar' }).click();
    await expect(manager.getByRole('heading', { name: `${room}: next 28 nights` })).toBeVisible();
    await manager.getByText('Change some nights').click();
    await manager.getByLabel('First night').fill(day);
    await manager.getByLabel('Last night').fill(day);
    await manager.getByLabel('Open or closed').selectOption('Closed');
    await manager.getByRole('button', { name: 'Save' }).first().click();
    await expect(manager.getByText('Saved.')).toBeVisible();
  }
  await manager.goto(`/search?destination=Goa&checkIn=${day}&checkOut=${next}&guests=2&rooms=1`);
  await expect(manager.getByRole('heading', { name: 'Goa: 1 hotel' })).toBeVisible();
});

test('staff pages are closed to travelers, and the admin sees correct room counts', async ({ browser }) => {
  const traveler = await open(browser, 'Traveler');
  await traveler.goto('/admin');
  await expect(traveler).toHaveURL(/bookings/);
  const admin = await open(browser, 'Administrator');
  await expect(admin.getByText('All correct')).toBeVisible();
});
