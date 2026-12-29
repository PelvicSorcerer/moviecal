import { fireEvent, screen } from '@testing-library/react';

const SORT = /^Sort and filter: /;
const readItems = () => [...screen.getByRole('menu').querySelectorAll('[role^="menuitem"]')];

/** Opens a menu and chooses the item that starts with this text. */
export function chooseFromMenu(text: string, button: RegExp | string = SORT) {
  fireEvent.click(screen.getByRole('button', { name: button }));
  const item = readItems().find(({ textContent }) => textContent!.replace('✓', '').startsWith(text));

  if (!item) throw new Error(`"${text}" isn't in the menu.`);
  fireEvent.click(item);
}

/** What the sort button says: the sort, and the filter when one is on. */
export const sortedBy = () => screen.getByRole('button', { name: SORT }).textContent!.replace(SORT, '');

/** What the sort menu offers about the orders people make, with the one on screen marked. */
export function offeredOrders(): string[] {
  fireEvent.click(screen.getByRole('button', { name: SORT }));
  const items = ['Orders', 'Change the order'].flatMap((name) => (
    [...screen.queryByRole('group', { name })?.querySelectorAll('[role^="menuitem"]') ?? []]
  )).map(({ textContent }) => textContent!);
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

  return items;
}
