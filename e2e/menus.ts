import { expect, type Locator, type Page } from '@playwright/test';

/** Says the sort of a list, and the filter when one is on. */
export const sortButton = (page: Page) => page.getByRole('button', { name: /^Sort and filter:/ });

export async function openMenu(page: Page, button: Locator = sortButton(page)): Promise<Locator> {
  const menu = page.getByRole('menu');

  // Until a page has started, a press does nothing.
  await expect(async () => {
    if (!await menu.isVisible()) await button.click({ timeout: 1_000 });
    await expect(menu).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });

  return menu;
}

/** Opens a menu and chooses the item that starts with this text. */
export async function chooseFromMenu(page: Page, text: string, button?: Locator) {
  const menu = await openMenu(page, button);
  await menu.locator('[role^="menuitem"]').filter({ hasText: new RegExp(`^✓?${text}`) }).click();
  await expect(menu).toHaveCount(0);
}
