// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { Menu, MenuGroup, MenuItem } from '../src/app/ui';

const chosen = vi.fn();

beforeEach(() => {
  chosen.mockReset();
  render(
    <Menu label="Sort">
      <MenuGroup label="Orders">
        <MenuItem checked detail="Only you see it" onSelect={() => chosen('own')}>My order</MenuItem>
        <MenuItem checked={false} onSelect={() => chosen('title')}>Title</MenuItem>
      </MenuGroup>
      <MenuItem href="#invite">Invite people</MenuItem>
    </Menu>,
  );
});

afterEach(cleanup);

const button = () => screen.getByRole('button', { name: 'Sort' });
const focused = () => document.activeElement?.textContent;
const key = (name: string) => fireEvent.keyDown(document.activeElement!, { key: name });

it('is closed until its button is pressed, and then says what is chosen', () => {
  expect(screen.queryByRole('menu')).toBeNull();
  expect(button().getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(button());

  expect(button().getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('menu', { name: 'Sort' })).toBeTruthy();
  expect(screen.getByRole('menuitemradio', { checked: true }).textContent).toBe('✓My order Only you see it');
  expect(screen.getByRole('menuitemradio', { checked: false }).textContent).toBe('Title');
  expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { checked: true }));
});

it('moves with the arrow keys, Home and End, around the ends', () => {
  button().focus();
  key('ArrowUp');
  expect(focused()).toBe('Invite people');
  key('ArrowDown');
  expect(focused()).toContain('My order');
  key('ArrowUp');
  expect(focused()).toBe('Invite people');
  key('ArrowUp');
  expect(focused()).toBe('Title');
  key('Home');
  expect(focused()).toContain('My order');
  key('End');
  expect(focused()).toBe('Invite people');
});

it.each([
  ['Escape', () => key('Escape')],
  ['Tab', () => key('Tab')],
  ['a press beside it', () => fireEvent.click(screen.getByTestId('menu-backdrop'))],
])('closes on %s without choosing, and the button has the focus again', (_name, leave) => {
  button().focus();
  key('ArrowDown');
  leave();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(button());
  expect(chosen).not.toHaveBeenCalled();
});

it('closes when something is chosen, with the focus back before anything else happens', () => {
  chosen.mockImplementation(() => expect(document.activeElement).toBe(button()));
  fireEvent.click(button());
  fireEvent.click(screen.getByText('Title'));
  expect(chosen).toHaveBeenCalledExactlyOnceWith('title');
  expect(screen.queryByRole('menu')).toBeNull();
});

it('opens a link with the space bar too', () => {
  const link = vi.fn((event: Event) => event.preventDefault());
  fireEvent.click(button());
  const item = screen.getByRole('menuitem', { name: 'Invite people' });
  expect(item.getAttribute('href')).toBe('#invite');
  item.addEventListener('click', link);
  key('End');
  key(' ');
  expect(link).toHaveBeenCalledOnce();
});
