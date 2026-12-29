import { useEffect, useRef, useState } from 'react';

import type { ChangeableOrder, ItemInList } from '../../lib/watchlist';
import { applyOrderChange, toOrderRows } from '../../lib/watchlist/arrange';
import {
  nextInPlacing,
  startPlacing,
  withAnswer,
  withoutLastAnswer,
  type PlacingAnswer,
  type PlacingQuestions,
} from '../../lib/watchlist/placing-questions';
import type { ListOrderEditor } from './use-list-order';

export const MOST_PICKED = 5;

/** Where the person is among the picked movies. */
interface Turn {
  /** The last question about the movie before, to go back to. */
  previous: PlacingQuestions | null;
  questions: PlacingQuestions;
  /** Picked movies whose turn is still to come. */
  queue: string[];
}

export type HelpStep =
  | { kind: 'picking' }
  | { kind: 'asking'; turn: Turn }
  | { kind: 'not-saved'; turn: Turn }
  /** Saving a place or reading the list. The last question, if any, stays on screen. */
  | { kind: 'working'; turn: Turn | null }
  /** The person can no longer change this order. */
  | { kind: 'read-only' }
  /** Every picked movie had its turn. */
  | { kind: 'finished' };

/**
 * Works out where movies without a place belong, two at a time. Each is saved as soon as
 * it has a place, so the person can stop anytime, which is when this goes off the page.
 */
export function useHelpMeOrder({
  editor,
  isToWatch,
  items,
  order,
}: {
  editor: Pick<ListOrderEditor, 'readLatest' | 'saveAndWait'>;
  isToWatch(item: ItemInList): boolean;
  items: ItemInList[];
  order: ChangeableOrder;
}) {
  const [step, setStep] = useState<HelpStep>({ kind: 'picking' });
  /** First picked first, which is also the order they are asked about. */
  const [picked, setPicked] = useState<string[]>([]);
  const [placedIds, setPlacedIds] = useState<string[]>([]);
  /** Why a movie's questions start over. */
  const [notice, setNotice] = useState<string | null>(null);
  /** The list as last read, with the places given here. */
  const latest = useRef(items);
  const isOpen = useRef(true);

  useEffect(() => {
    isOpen.current = true;

    return () => {
      isOpen.current = false;
    };
  }, []);

  const rowsOf = (all: readonly ItemInList[]) => toOrderRows(all.filter(isToWatch), order);

  async function readLatest() {
    const read = await editor.readLatest();
    if (read) latest.current = read;
  }

  /**
   * Starts from the latest order, which others may have changed. Movies that are gone or
   * placed by now are passed over.
   */
  async function askAboutNext(queue: string[], previous: PlacingQuestions | null) {
    await readLatest();
    if (!isOpen.current) return;

    const { placed, waiting } = rowsOf(latest.current);
    const index = queue.findIndex((id) => waiting.some((item) => item.id === id));
    const movie = waiting.find((item) => item.id === queue[index]);

    if (movie) {
      await ask({ previous, questions: startPlacing(movie, placed), queue: queue.slice(index + 1) });
    } else {
      setStep({ kind: 'finished' });
    }
  }

  /** The first movie of an order has its place without a question. */
  async function ask(turn: Turn) {
    if (nextInPlacing(turn.questions).change) await place(turn);
    else setStep({ kind: 'asking', turn });
  }

  async function place(turn: Turn) {
    const { questions, queue } = turn;
    const { change } = nextInPlacing(questions);
    if (!change) return;

    setStep({ kind: 'working', turn });
    const result = await editor.saveAndWait(change, order, () => isOpen.current);
    if (!isOpen.current) return;

    if (result === 'saved') {
      latest.current = applyOrderChange(latest.current, change, order);
      setPlacedIds((ids) => [...new Set([...ids, questions.movie.id])]);
      await askAboutNext(queue, questions.answers.length > 0 ? withoutLastAnswer(questions) : null);
    } else if (result === 'refused') {
      await recover(turn);
    } else if (result === 'unreachable') {
      setStep({ kind: 'not-saved', turn });
    } else {
      setStep({ kind: 'read-only' });
      await readLatest();
    }
  }

  /** Reads the list again to learn what the refusal was about. */
  async function recover(turn: Turn) {
    const { movie, placed: placedBefore } = turn.questions;

    await readLatest();
    if (!isOpen.current) return;

    const { placed, waiting } = rowsOf(latest.current);
    const current = [...placed, ...waiting].find((item) => item.id === movie.id);

    if (!current) {
      await askAboutNext(turn.queue, turn.previous);
      return;
    }

    const questions = startPlacing(current, placed);
    const idsOf = (all: ItemInList[]) => all.map((item) => item.id).join(' ');

    if (idsOf(questions.placed) === idsOf(placedBefore)) {
      setStep({ kind: 'not-saved', turn });
      return;
    }

    setNotice(`The order changed in the meantime, so we’re asking about ${movie.movie.title} again.`);
    await ask({ ...turn, questions });
  }

  return {
    answer(answer: PlacingAnswer) {
      if (step.kind !== 'asking') return;

      setNotice(null);
      void ask({ ...step.turn, questions: withAnswer(step.turn.questions, answer) });
    },
    /**
     * One question back. From a movie's first question that is the last one about the
     * movie before it, which keeps the place it got until the new answer.
     */
    goBack() {
      if (step.kind !== 'asking') return;

      const { previous, questions, queue } = step.turn;

      if (questions.answers.length > 0) {
        setStep({ kind: 'asking', turn: { ...step.turn, questions: withoutLastAnswer(questions) } });
      } else if (previous) {
        setStep({
          kind: 'asking',
          turn: { previous: null, questions: previous, queue: [questions.movie.id, ...queue] },
        });
      }
      setNotice(null);
    },
    notice,
    picked,
    placedIds,
    start() {
      if (step.kind !== 'picking' || picked.length === 0) return;

      setStep({ kind: 'working', turn: null });
      void askAboutNext(picked, null);
    },
    step,
    toggle(id: string) {
      setPicked((ids) => {
        if (ids.includes(id)) return ids.filter((other) => other !== id);

        return ids.length < MOST_PICKED ? [...ids, id] : ids;
      });
    },
    tryAgain() {
      if (step.kind === 'not-saved') void place(step.turn);
    },
    /** The movies to pick from. */
    waiting: rowsOf(items).waiting,
  };
}
