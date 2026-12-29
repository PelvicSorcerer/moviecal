'use client';

import Link from 'next/link';
import {
  createContext,
  use,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';

import { buttonClasses, type ButtonVariant } from './button';
import { cx } from './cx';

const CloseMenu = createContext<() => void>(() => {});

/** How far a menu stays from the sides of the screen. */
const SCREEN_GAP = 8;

export interface MenuProps {
  /** For moving the focus to the button. */
  buttonRef?: Ref<HTMLButtonElement>;
  /** Class names for the button. */
  className?: string;
  /** MenuGroup and MenuItem elements. */
  children: ReactNode;
  /** What the button says. */
  label: ReactNode;
  variant?: ButtonVariant;
}

/** A button that opens a list of actions and choices. */
export function Menu({ buttonRef, children, className, label, variant }: MenuProps) {
  const buttonId = useId();
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  /** Which item gets the focus when it opens. Null while it is closed. */
  const [opensOn, setOpensOn] = useState<'first' | 'last' | null>(null);

  const findItems = () => [...menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []];

  useLayoutEffect(() => {
    const menu = menuRef.current;

    if (!opensOn || !menu) return;

    // It lines up with the button, unless that puts its end off the screen.
    const items = findItems();
    const { left, right } = menu.getBoundingClientRect();
    const beyond = right + SCREEN_GAP - document.documentElement.clientWidth;
    menu.style.left = `${-Math.max(0, Math.min(beyond, left - SCREEN_GAP))}px`;
    items[opensOn === 'first' ? 0 : items.length - 1]?.focus({ preventScroll: true });
    menu.scrollIntoView?.({ block: 'nearest' });
  }, [opensOn]);

  function close() {
    setOpensOn(null);
    rootRef.current?.querySelector('button')?.focus({ preventScroll: true });
  }

  function moveFocus(event: KeyboardEvent) {
    const items = findItems();
    const now = items.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (now + 1) % items.length,
      ArrowUp: (now <= 0 ? items.length : now) - 1,
      End: items.length - 1,
      Home: 0,
    }[event.key];

    if (next !== undefined) {
      event.preventDefault();
      items[next]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      // From the button, the browser then goes on to what comes before or after it.
      close();
    } else if (event.key === ' ' && items[now] instanceof HTMLAnchorElement) {
      event.preventDefault();
      items[now].click();
    }
  }

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        aria-controls={opensOn ? menuId : undefined}
        aria-expanded={opensOn !== null}
        aria-haspopup="menu"
        className={buttonClasses({ className, variant })}
        onClick={() => setOpensOn('first')}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          setOpensOn(event.key === 'ArrowDown' ? 'first' : 'last');
        }}
      >
        {label}
        <svg
          aria-hidden="true"
          viewBox="0 0 12 12"
          className="size-3 shrink-0 fill-none stroke-current stroke-2"
        >
          <path d="m2 4 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {opensOn ? (
        <>
          {/* Catches the press beside the menu, so that it doesn't also do something else. */}
          <div aria-hidden="true" data-testid="menu-backdrop" className="fixed inset-0 z-30" onClick={close} />
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-labelledby={buttonId}
            className="group/menu absolute top-full left-0 z-40 mt-1 max-h-[calc(100dvh-4rem)] w-max max-w-[min(20rem,calc(100vw-1rem))] min-w-48 divide-y divide-line overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface shadow-lg"
            onKeyDown={moveFocus}
          >
            <CloseMenu value={close}>{children}</CloseMenu>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** Items that belong together, with a line between them and the next ones. */
export function MenuGroup({ children, label, showLabel = false }: {
  children: ReactNode;
  /** Read out by screen readers. */
  label: string;
  /** Also show it, where the items don't explain themselves. */
  showLabel?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="py-1">
      {showLabel ? <p aria-hidden="true" className="px-4 pt-2 pb-1 text-xs font-semibold text-muted">{label}</p> : null}
      {children}
    </div>
  );
}

export interface MenuItemProps {
  /** For a choice: whether it is the one in use. Leave out for an action. */
  checked?: boolean;
  children: ReactNode;
  /** A smaller line under it. */
  detail?: ReactNode;
  /** Makes it a link. */
  href?: string;
  onSelect?(): void;
}

/** One action, link or choice in a Menu. */
export function MenuItem({ checked, children, detail, href, onSelect }: MenuItemProps) {
  const close = use(CloseMenu);
  const isChoice = checked !== undefined;
  const props = {
    'aria-checked': checked,
    // The menu cuts off what is outside it, so the focus ring goes inside.
    className: cx(
      'flex min-h-11 w-full items-center gap-2 px-4 py-2 text-left text-sm text-ink -outline-offset-3! hover:bg-subtle focus:bg-subtle',
      // Beside choices, it lines up with their names.
      !isChoice && 'group-has-[[role=menuitemradio]]/menu:pl-10',
    ),
    // The button has the focus again before this runs, so that it can move it on.
    onClick: () => {
      close();
      onSelect?.();
    },
    role: isChoice ? 'menuitemradio' : 'menuitem',
    tabIndex: -1,
  };
  const content = (
    <>
      {isChoice ? <span aria-hidden="true" className="w-4 shrink-0 text-accent">{checked ? '✓' : ''}</span> : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className={cx('block', checked && 'font-medium')}>{children}</span>
        {detail ? <>{' '}<span className="block text-xs text-muted">{detail}</span></> : null}
      </span>
    </>
  );

  return href
    ? <Link href={href} {...props}>{content}</Link>
    : <button type="button" {...props}>{content}</button>;
}
