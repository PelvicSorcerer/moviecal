import { fireEvent, screen } from '@testing-library/react';

/** Opens a menu and chooses the item that starts with this text. */
export function chooseFromMenu(text: string, button: RegExp | string) {
  fireEvent.click(screen.getByRole('button', { name: button }));
  const item = [...screen.getByRole('menu').querySelectorAll('[role^="menuitem"]')]
    .find(({ textContent }) => textContent!.replace('✓', '').startsWith(text));

  if (!item) throw new Error(`"${text}" isn't in the menu.`);
  fireEvent.click(item);
}
