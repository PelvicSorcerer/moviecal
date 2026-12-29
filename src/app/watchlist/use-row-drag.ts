'use client';

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';

/** How close to the edge of the window a drag starts to scroll, in pixels. */
const SCROLL_ZONE = 80;
const MAX_SCROLL_STEP = 14;

interface Session {
  clientY: number;
  frame: number;
  /** Where the rows were on the page when the drag began. */
  rows: Array<{ height: number; top: number }>;
  source: number;
  startClientY: number;
  startPageY: number;
}

interface Drag {
  /** How many of the other rows are above the dragged one. */
  destination: number;
  height: number;
  offset: number;
  source: number;
}

/**
 * Drags a row of a list up and down with a mouse, a finger or a pen. `rowKey`
 * stands for the rows and their order: a drag ends when it changes.
 */
export function useRowDrag({
  onDrop,
  rowKey,
}: {
  onDrop(source: number, destination: number): void;
  rowKey: string;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const session = useRef<Session | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  function stop() {
    if (session.current) cancelAnimationFrame(session.current.frame);
    session.current = null;
    setDrag(null);
  }

  useEffect(() => stop, [rowKey]);

  useEffect(() => {
    function cancelOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') stop();
    }

    window.addEventListener('keydown', cancelOnEscape);
    return () => window.removeEventListener('keydown', cancelOnEscape);
  }, []);

  function measure({ clientY, rows, source, startPageY }: Session): Drag {
    const offset = clientY + window.scrollY - startPageY;
    const { height } = rows[source];
    const top = rows[source].top + offset;
    // A row makes way once the dragged one covers its middle.
    const destination = rows.filter((row, index) => {
      const middle = row.top + row.height / 2;

      return index < source ? top >= middle : index > source && top + height > middle;
    }).length;

    return { destination, height, offset, source };
  }

  /** Scrolls while the drag is held near an edge that hides more of the list. */
  function scrollAlong() {
    const current = session.current;
    const list = listRef.current?.getBoundingClientRect();

    if (!current || !list) return;

    const { clientY, startClientY } = current;
    const intoTop = SCROLL_ZONE - clientY;
    const intoBottom = clientY - (window.innerHeight - SCROLL_ZONE);
    let step = 0;

    // Only towards where the row is going, so that picking one up near an edge
    // moves nothing.
    if (intoTop > 0 && clientY < startClientY && list.top < SCROLL_ZONE) {
      step = -intoTop;
    } else if (intoBottom > 0 && clientY > startClientY && list.bottom > window.innerHeight - SCROLL_ZONE) {
      step = intoBottom;
    }

    if (step !== 0) {
      const share = Math.min(1, Math.abs(step) / SCROLL_ZONE);
      window.scrollBy(0, Math.sign(step) * Math.ceil(share * MAX_SCROLL_STEP));
      setDrag(measure(current));
    }

    current.frame = requestAnimationFrame(scrollAlong);
  }

  /** For the handle of the row at `source`. */
  function handleProps(source: number) {
    return {
      onPointerCancel: stop,
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (event.button !== 0 || !event.isPrimary || !listRef.current) return;

        event.currentTarget.setPointerCapture(event.pointerId);
        session.current = {
          clientY: event.clientY,
          frame: requestAnimationFrame(scrollAlong),
          rows: Array.from(listRef.current.children, (row) => {
            const { height, top } = row.getBoundingClientRect();

            return { height, top: top + window.scrollY };
          }),
          source,
          startClientY: event.clientY,
          startPageY: event.clientY + window.scrollY,
        };
        setDrag(measure(session.current));
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        if (!session.current || !event.isPrimary) return;

        session.current.clientY = event.clientY;
        setDrag(measure(session.current));
      },
      onPointerUp(event: PointerEvent<HTMLElement>) {
        if (!session.current || !event.isPrimary) return;

        const { destination } = measure({ ...session.current, clientY: event.clientY });
        stop();
        if (destination !== source) onDrop(source, destination);
      },
    };
  }

  /** Moves the dragged row with the pointer, and the rows it passes out of its way. */
  function rowStyle(index: number): CSSProperties | undefined {
    if (!drag) return undefined;

    const { destination, height, offset, source } = drag;

    if (index === source) return { transform: `translateY(${offset}px)` };
    if (index > source && index <= destination) return { transform: `translateY(${-height}px)` };
    if (index < source && index >= destination) return { transform: `translateY(${height}px)` };

    return { transform: 'translateY(0)' };
  }

  return { draggedIndex: drag?.source ?? null, handleProps, listRef, rowStyle };
}
