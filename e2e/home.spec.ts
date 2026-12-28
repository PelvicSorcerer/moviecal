import { expect, test } from './test-fixtures';

const placeholderText = /early mvp|scaffold|authentication foundation|protected APIs/i;
const signedInDestinations = [
  { name: 'Search movies', path: '/search', title: 'Search | moviecal' },
  { name: 'View watchlists', path: '/watchlist', title: 'Watchlists | moviecal' },
  { name: 'View friends', path: '/friends', title: 'Friends | moviecal' },
  { name: 'Calendar settings', path: '/settings/calendar', title: 'Calendar settings | moviecal' },
];

for (const width of [375, 1280]) {
  test.describe(`home page at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('signed-out visitors learn about moviecal and can join, sign in or search', async ({ page }) => {
      await page.goto('/');
      const main = page.getByRole('main');

      await expect(main.getByRole('heading', { level: 1 })).toHaveText(
        'Your next movie night starts here',
      );
      await expect(main.getByRole('heading', { level: 2 })).toHaveText([
        'Private watchlists',
        'Shared watchlists',
        'Release calendar',
      ]);
      await expect(main).toContainText('private calendar link');
      await expect(main).toContainText('Release dates stay up to date as they change.');
      await expect(main.getByRole('link')).toHaveCount(3);
      await main.getByRole('link', { name: 'Create an account' }).click();
      await expect(page).toHaveURL('/sign-up?next=%2Fwatchlist');
      await expect(page).toHaveTitle('Create an account | moviecal');

      await page.goto('/');
      await main.getByRole('link', { name: 'Sign in', exact: true }).click();
      await expect(page).toHaveURL('/sign-in');
      await expect(page).toHaveTitle('Sign in | moviecal');

      await page.goto('/');
      await main.getByRole('link', { name: 'Search movies' }).click();
      await expect(page).toHaveURL('/search');
      await expect(page).toHaveTitle('Search | moviecal');
    });

    test('signed-in visitors can go straight to their movie tools', async ({
      page,
      seedAuthenticatedSession,
    }) => {
      await seedAuthenticatedSession();
      await page.goto('/');
      const main = page.getByRole('main');

      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Welcome back');
      await expect(main.getByRole('link')).toHaveCount(4);
      await expect(page.getByRole('link', { name: /sign in/i })).toHaveCount(0);

      for (const { name, path, title } of signedInDestinations) {
        await page.goto('/');
        const link = main.getByRole('link', { name, exact: true });
        await expect(link).toHaveAttribute('href', path);
        await link.click();
        await expect(page).toHaveURL(path);
        await expect(page).toHaveTitle(title);
      }
    });

    for (const signedIn of [false, true]) {
      const sessionLabel = signedIn ? 'signed in' : 'signed out';

      test(`finished copy, headings, layout and keyboard focus when ${sessionLabel}`, async ({
        page,
        seedAuthenticatedSession,
      }) => {
        if (signedIn) await seedAuthenticatedSession();
        await page.goto('/');
        const main = page.getByRole('main');

        await expect(main.getByRole('heading', { level: 1 })).toHaveCount(1);
        // The wordmark is a link home, not a heading.
        await expect(page.getByRole('banner').getByRole('heading')).toHaveCount(0);
        await expect(page.getByRole('banner').getByRole('link', { name: 'moviecal', exact: true }))
          .toHaveAttribute('href', '/');
        await expect(main.getByRole('heading', { level: 2 })).toHaveCount(signedIn ? 4 : 3);
        await expect(page.locator('body')).not.toContainText(placeholderText);
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          'Keep private and shared movie watchlists, and follow release dates with a personal iCalendar feed.',
        );
        await expect(page.locator('meta[name="description"]')).not.toHaveAttribute(
          'content', placeholderText,
        );
        expect(await page.evaluate(() => (
          document.documentElement.scrollWidth <= document.documentElement.clientWidth
        ))).toBe(true);

        // The Next.js dev-tools button only exists under `next dev` and is not part of the page.
        const controls = page.locator('a, button:not([data-nextjs-dev-tools-button])');
        for (const control of await controls.all()) {
          await page.keyboard.press('Tab');
          await expect(control).toBeFocused();
          await expect(control).toBeVisible();
          await expect(control).toBeInViewport({ ratio: 1 });
          await expect(control).toHaveCSS('outline-style', 'solid');
          await expect(control).toHaveCSS('outline-width', '3px');
          await expect(control).not.toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
        }
      });
    }
  });
}
