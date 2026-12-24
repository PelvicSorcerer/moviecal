import { expect, test } from './test-fixtures';

test.describe('show password button', () => {
  test('shows and hides the password on sign-in, and the form still signs in', async ({ page }) => {
    await page.goto('/sign-in?next=%2Fsettings%2Fcalendar');
    const password = page.getByLabel('Password', { exact: true });
    await page.getByLabel('Email').fill('e2e@example.com');
    await password.fill('password123');
    await expect(password).toHaveAttribute('type', 'password');

    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(password).toHaveValue('password123');
    await expect(page.getByText('Your password is visible.')).toBeAttached();

    await page.getByRole('button', { name: 'Hide password' }).click();
    await expect(password).toHaveAttribute('type', 'password');
    await expect(page.getByText('Your password is hidden.')).toBeAttached();

    await page.getByRole('button', { name: 'Show password' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL('/settings/calendar');
  });

  test('works on the new-password page', async ({ page }) => {
    await page.goto('/auth/reset-password/confirm?token_hash=example&next=%2Fwatchlist');
    const password = page.getByLabel('New password');
    await password.fill('long enough');

    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(password).toHaveAttribute('autocomplete', 'new-password');
  });

  test('works on the choose-a-password page for a new account', async ({ page }) => {
    await page.goto('/auth/sign-up/confirm?token_hash=example&next=%2Fwatchlist');
    const password = page.getByLabel('Password', { exact: true });
    await password.fill('long enough');

    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(password).toHaveAttribute('autocomplete', 'new-password');
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('shows no button', async ({ page }) => {
      await page.goto('/sign-in');
      await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'password');
      await expect(page.getByRole('button', { name: 'Show password' })).toHaveCount(0);
    });
  });
});
