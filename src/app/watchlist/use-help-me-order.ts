import { useEffect, useRef, useState } from 'react';

import type { ChangeableOrder, ItemInList } from '../../lib/watchlist';
import { applyOrderChange, toOrderRows, type OrderChange, type OrderRows } from '../../lib/watchlist/arrange';
import {
  changesForPair,
  nextPairToCheck,
  pairsToCheck,
  ROUND_SIZE,
  shuffle,
  suggestForRound,
  type OrderPair,
} from '../../lib/watchlist/order-rounds';
import {
  nextInPlacing,
  startPlacing,
  withAnswer,
  withoutLastAnswer,
  type PlacingAnswer,
  type PlacingQuestions,
} from '../../lib/watchlist/placing-questions';
import type { ListOrderEditor, SaveResult } from './use-list-order';

/** Where the person is among the picked movies. */
interface Turn {
  /** The movie got its place already, and the person went back to it. */
  isPlaced?: boolean;
  /** The last question about the movie before, to go back to. */
  previous: PlacingQuestions | null;
  questions: PlacingQuestions;
  /** Picked movies whose turn is still to come. */
  queue: string[];
}

/** Where the person is in a round that checks pairs. */
interface Check {
  /** How many pairs it has, and how many are done. */
  count: number;
  done: number;
  pair: OrderPair;
}

export type HelpStep =
  /** With the movies this round suggests, which start out picked. */
  | { kind: 'picking'; suggested: string[] }
  | { kind: 'asking'; turn: Turn }
  | { kind: 'not-saved'; turn: Turn }
  /** Saving a place or reading the list. The last question, if any, stays on screen. */
  | { kind: 'working'; turn: Turn | null }
  /** The person can no longer change this order. */
  | { kind: 'read-only' }
  /** "Still the right way round?" */
  | { check: Check; kind: 'checking' | 'saving-check' }
  /** With the changes that are left to save. */
  | { check: Check; kind: 'check-not-saved'; left: OrderChange[] }
  /** Every picked movie, or every pair, had its turn. */
  | { kind: 'round-done' };

/**
 * Works out where movies without a place belong, two at a time. Each is saved as soon as
 * it has a place, so the person can stop anytime, which is when this goes off the page. It
 * goes in rounds of five movies. Once every movie has a place, a round checks five pairs.
 */
export function useHelpMeOrder({
  editor,
  isToWatch,
  items,
  movieToPlace,
  onSkippedChange,
  order,
  skippedIds,
  today,
}: {
  editor: Pick<ListOrderEditor, 'readLatest' | 'saveAndWait'>;
  isToWatch(item: ItemInList): boolean;
  /** The whole list, since hidden movies keep their places too. */
  items: ItemInList[];
  /** Asks about this one alone, without picking. For a movie that was just added. */
  movieToPlace?: ItemInList;
  onSkippedChange(ids: string[]): void;
  order: ChangeableOrder;
  /** Movies the person skipped. They aren't suggested again. */
  skippedIds: string[];
  /** The viewer's date. */
  today: string;
}) {
  const rowsOf = (all: readonly ItemInList[]) => toOrderRows(all.filter(isToWatch), order);
  const isSkipped = (item: ItemInList) => skippedIds.includes(item.id);
  /** The pairs that were checked here, in any round. */
  const [checkedPairs, setCheckedPairs] = useState<string[]>([]);

  /** Five movies without a place or, when every movie has one, a check. */
  function openRound(
    { placed, waiting }: OrderRows,
  ): { check: Check; kind: 'checking' } | { kind: 'picking'; suggested: string[] } {
    const pair = waiting.length === 0 ? nextPairToCheck(placed, order, checkedPairs) : null;

    if (pair) {
      const count = Math.min(ROUND_SIZE, pairsToCheck(placed, checkedPairs).length);

      return { check: { count, done: 0, pair }, kind: 'checking' };
    }

    const suggested = suggestForRound(shuffle(waiting.filter((item) => !isSkipped(item))), today);

    return { kind: 'picking', suggested: suggested.map((item) => item.id) };
  }

  const [firstStep] = useState(() => {
    const rows = rowsOf(items);

    return movieToPlace
      ? { kind: 'asking' as const, turn: { previous: null, questions: startPlacing(movieToPlace, rows.placed), queue: [] } }
      : openRound(rows);
  });
  const [step, setStep] = useState<HelpStep>(firstStep);
  const [isCheck, setIsCheck] = useState(firstStep.kind === 'checking');
  /** First picked first, which is also the order they are asked about. */
  const [picked, setPicked] = useState(firstStep.kind === 'picking' ? firstStep.suggested : []);
  const [placedIds, setPlacedIds] = useState<string[]>([]);
  /** The movies placed or swapped in this round. */
  const [roundIds, setRoundIds] = useState<string[]>([]);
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
      setStep({ kind: 'round-done' });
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
      setRoundIds((ids) => [...new Set([...ids, questions.movie.id])]);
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

  /** Saves what is left of an answer about a pair, and goes on to the next one. */
  async function saveCheck(check: Check, changes: OrderChange[]) {
    const { pair } = check;

    setStep({ check, kind: 'saving-check' });
    // Both at once, so that the second is saved too when the person stops.
    const results: SaveResult[] = await Promise.all(
      changes.map((change) => editor.saveAndWait(change, order, () => isOpen.current)),
    );
    if (!isOpen.current) return;

    const failed = results.findIndex((result) => result !== 'saved');
    const saved = failed === -1 ? changes : changes.slice(0, failed);
    latest.current = saved.reduce((all, change) => applyOrderChange(all, change, order), latest.current);

    if (failed === -1) {
      const checked = [...checkedPairs, pair.key];
      const [above] = rowsOf(latest.current).placed.filter(({ id }) => [pair.upper.id, pair.lower.id].includes(id));
      if (above?.id === pair.lower.id) setRoundIds((ids) => [...new Set([...ids, pair.upper.id, pair.lower.id])]);
      setCheckedPairs(checked);
      await readLatest();
      if (isOpen.current) askAboutNextPair({ ...check, done: check.done + 1 }, checked);
      return;
    }

    if (results[failed] === 'forbidden' || results[failed] === 'kept-by-owner') {
      setStep({ kind: 'read-only' });
      await readLatest();
      return;
    }

    if (results[failed] === 'refused') {
      // Hidden movies count too: the refusal can be about one of them.
      const idsOf = () => toOrderRows(latest.current, order).placed.map((item) => item.id).join(' ');
      const before = idsOf();
      await readLatest();
      if (!isOpen.current) return;

      if (idsOf() !== before) {
        setNotice('The order changed in the meantime.');
        askAboutNextPair(check, checkedPairs);
        return;
      }
    }

    setStep({ check, kind: 'check-not-saved', left: changes.slice(failed) });
  }

  function askAboutNextPair(check: Check, checked: string[]) {
    const pair = check.done < check.count
      ? nextPairToCheck(rowsOf(latest.current).placed, order, checked) : null;

    setStep(pair ? { check: { ...check, pair }, kind: 'checking' } : { kind: 'round-done' });
  }

  const rows = rowsOf(items);
  // The suggested ones first.
  const suggested = step.kind === 'picking' ? step.suggested : [];
  const rankOf = ({ id }: ItemInList) => (suggested.includes(id) ? suggested.indexOf(id) : suggested.length);
  const leftForNextRound = rows.waiting.length > 0
    ? rows.waiting.filter((item) => !isSkipped(item)).length
    : pairsToCheck(rows.placed, checkedPairs).length;

  return {
    answer(answer: PlacingAnswer) {
      if (step.kind !== 'asking') return;

      setNotice(null);
      void ask({ ...step.turn, questions: withAnswer(step.turn.questions, answer) });
    },
    answerCheck(isSwap: boolean) {
      if (step.kind !== 'checking') return;

      setNotice(null);
      void saveCheck(step.check, changesForPair(step.check.pair, isSwap, latest.current, order));
    },
    choices: [...rows.waiting].sort((left, right) => rankOf(left) - rankOf(right)),
    /** Whether anything was saved here, in any round. */
    hasSaved: placedIds.length > 0 || checkedPairs.length > 0,
    isCheck,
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
          turn: {
            isPlaced: placedIds.includes(previous.movie.id),
            previous: null,
            questions: previous,
            queue: [questions.movie.id, ...queue],
          },
        });
        onSkippedChange(skippedIds.filter((id) => id !== previous.movie.id));
      }
      setNotice(null);
    },
    /** How many movies or pairs another round would have. */
    nextRoundSize: Math.min(ROUND_SIZE, leftForNextRound),
    notice,
    picked,
    placedIds,
    roundIds,
    rows,
    /** Leaves the movie without a place and goes on. */
    skip() {
      if (step.kind !== 'asking' || step.turn.isPlaced) return;

      const { questions, queue } = step.turn;

      setNotice(null);
      onSkippedChange([...skippedIds, questions.movie.id]);
      setStep({ kind: 'working', turn: step.turn });
      void askAboutNext(queue, questions);
    },
    start() {
      if (step.kind !== 'picking' || picked.length === 0) return;

      setStep({ kind: 'working', turn: null });
      void askAboutNext(picked, null);
    },
    startNextRound() {
      if (step.kind !== 'round-done') return;

      const next = openRound(rowsOf(latest.current));

      setRoundIds([]);
      setNotice(null);
      setIsCheck(next.kind === 'checking');
      if (next.kind === 'picking') setPicked(next.suggested);
      setStep(next);
    },
    step,
    toggle(id: string) {
      setPicked((ids) => {
        if (ids.includes(id)) return ids.filter((other) => other !== id);

        return ids.length < ROUND_SIZE ? [...ids, id] : ids;
      });
    },
    tryAgain() {
      if (step.kind === 'not-saved') void place(step.turn);
      if (step.kind === 'check-not-saved') void saveCheck(step.check, step.left);
    },
  };
}
