import { expect, test } from './test-fixtures';

test('best seats are added in showtimes, shown with their auditorium, and deleted on the Account page', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({ personalTmdbIds: [27205] });
  await page.clock.setFixedTime(new Date('2010-07-20T18:00:00Z'));
  const fits = () => page.evaluate(() => (
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  ));
  const at = 'at Malco Test Cinema Grill';
  const openShowtimes = async () => {
    await page.goto('/watchlist/e2e-personal-watchlist');
    await page.getByRole('button', { name: 'Showtimes' }).click();
  };

  await openShowtimes();
  await page.getByLabel('ZIP code').fill('66062');
  await page.getByRole('button', { name: 'Find theaters' }).click();
  await expect(page.getByRole('button', { name: 'Best seats at AMC Test Town 12' })).toBeVisible();

  // By keyboard alone.
  await page.getByRole('button', { name: `Best seats ${at}` }).press('Enter');
  await page.getByRole('button', { name: `Add auditorium 2 ${at}` }).press('Enter');
  await expect(page.getByLabel('Auditorium number')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.type('Two aisles, four seats on each side');
  await page.keyboard.press('Tab');
  await page.keyboard.type('F, G');
  await page.keyboard.press('Tab');
  await page.keyboard.type('F');
  expect(await fits()).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Best seats saved.')).toBeVisible();
  await expect(page.getByRole('button', { name: `Add an auditorium ${at}` })).toBeFocused();

  await openShowtimes();
  const showing = (time: string) => page.getByRole('listitem').filter({ hasText: time }).last();
  await expect(showing('3:35 PM')).toContainText('Auditorium 2Your best seats: Rows F, G (best F)');
  await expect(showing('12:10 PM')).toContainText('Auditorium 1');
  await expect(showing('12:10 PM')).not.toContainText('Row');
  await page.getByRole('button', { name: `Best seats (1) ${at}` }).click();
  await expect(page.getByText('Two aisles, four seats on each side')).toBeVisible();
  expect(await fits()).toBe(true);

  await page.goto('/settings/account');
  await page.getByRole('button', { name: `Delete auditorium 2 ${at}` }).press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await fits()).toBe(true);
  await page.getByRole('button', { name: 'Yes, delete them' }).press('Enter');
  await expect(page.getByText('No best seats saved yet.')).toBeVisible();
});
