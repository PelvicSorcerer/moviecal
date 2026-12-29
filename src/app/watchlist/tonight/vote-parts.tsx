import { useEffect, useRef, type ReactNode } from 'react';

/** Buttons that stay in sight below what they are about. */
export function Actions({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 rounded-b-xl border-t border-line bg-surface p-4 sm:px-6">
      <div className="mx-auto flex max-w-md flex-col gap-2">{children}</div>
    </div>
  );
}

export function Heading({ children, detail }: { children: ReactNode; detail: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-xl font-semibold text-ink [overflow-wrap:anywhere]">{children}</h2>
      <p className="text-sm text-muted">{detail}</p>
    </div>
  );
}

/**
 * For what holds a heading. When `key` changes, what was pressed is gone, so the focus
 * goes to the new heading, which is read out. Not after "loading".
 */
export function useHeadingFocus(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  const lastKeyRef = useRef(key);

  useEffect(() => {
    const lastKey = lastKeyRef.current;
    lastKeyRef.current = key;
    const heading = ref.current?.querySelector('h2');

    if (!heading || lastKey === 'loading' || lastKey === key) return;

    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    const { bottom, top } = ref.current!.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) ref.current!.scrollIntoView?.({ block: 'start' });
  }, [key]);

  return ref;
}
