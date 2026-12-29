'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import type { CountableList } from '../../../lib/friends';
import { Alert, Button, Card } from '../../ui';
import { answerListsQuestion, noteListChange, type Place } from '../friends-memory';
import { describeProblem, mayHaveWorked, sendFriends } from '../friends-requests';

const SWITCH = 'h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-line-strong transition-colors '
  + 'before:m-0.5 before:block before:size-5 before:rounded-full before:bg-white before:transition-transform '
  + 'checked:bg-accent checked:before:translate-x-5 forced-colors:appearance-auto';

/** Which of the person's lists count as movies they want to see, in one circle. */
export function ListsThatCount({ circlePath, initialLists, onGone, place }: {
  /** Where requests about this circle go. */
  circlePath: string;
  /** Null when they couldn't be loaded. */
  initialLists: CountableList[] | null;
  /** The person turned out to be not in this circle. */
  onGone: () => void;
  place: Place;
}) {
  const router = useRouter();
  const [lists, setLists] = useState(initialLists);
  /** What was chosen for the lists that are being saved, by id. */
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  const savingRef = useRef(new Set<string>());
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const { accountId, memberId } = place;

  useEffect(() => {
    // Chosen before, perhaps in the app.
    if (lists?.some(({ counts }) => counts)) answerListsQuestion({ accountId, memberId });
  }, [accountId, lists, memberId]);

  const getLists = () => sendFriends<{ lists: CountableList[] }>('GET', `${circlePath}/lists`);

  async function load() {
    setIsLoading(true);
    setErrorMessage(null);
    const answer = await getLists();
    setIsLoading(false);

    if (answer.ok) setLists(answer.data.lists);
    else if (answer.problem.code === 'access_denied') onGone();
    else if (answer.problem.status === 401) setErrorMessage(describeProblem(answer.problem, ''));
  }

  async function save({ id, name }: CountableList, counts: boolean) {
    const answer = await sendFriends(
      'PUT', `${circlePath}/lists/${encodeURIComponent(id)}`, { counts },
    );

    if (answer.ok) {
      setLists((current) => current && current.map((list) => (
        list.id === id ? { ...list, counts } : list
      )));
      return;
    }

    if (answer.problem.code === 'access_denied') return onGone();

    // It may have worked, with only the answer lost.
    const now = await getLists();

    if (!now.ok) {
      if (now.problem.code === 'access_denied') return onGone();
      setErrorMessage(describeProblem(answer.problem, 'We couldn’t save that. Try again.'));
      // The server may have either, so no switch can be shown.
      if (mayHaveWorked(answer.problem)) setLists(null);
      return;
    }

    const list = now.data.lists.find((each) => each.id === id);
    // Only this one, because another may have been saved since that was read.
    setLists((current) => current && current.flatMap((each) => (
      each.id !== id ? [each] : list ? [list] : []
    )));

    if (!list) setErrorMessage(`You’re no longer on ${name}.`);
    else if (list.counts !== counts) {
      setErrorMessage(describeProblem(answer.problem, 'We couldn’t save that. Try again.'));
    }
  }

  /** The switch moves at once, and goes back if saving fails. */
  async function choose(list: CountableList, counts: boolean) {
    if (savingRef.current.has(list.id)) return;

    savingRef.current.add(list.id);
    setWanted((current) => ({ ...current, [list.id]: counts }));
    setErrorMessage(null);
    noteListChange(place);
    await save(list, counts);
    // The Friends page may have been opened in between.
    noteListChange(place);
    savingRef.current.delete(list.id);
    setWanted(({ [list.id]: _saved, ...others }) => others);
    // Otherwise the Friends page shows the movies as they were before.
    router.refresh();
  }

  return (
    <Card
      as="section"
      id="lists-that-count"
      className="scroll-mt-4"
      title="Lists to compare"
      description="Choose which of your lists to compare with your circle’s."
    >
      {errorMessage ? <Alert tone="error" className="mb-4">{errorMessage}</Alert> : null}
      <ul className="divide-y divide-line border-y border-line">
        <li className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 py-2">
          <span className="text-sm font-medium text-ink">My Watchlist</span>
          <span className="text-sm text-muted">Always compared</span>
        </li>
        {lists?.map((list) => (
          <li key={list.id}>
            <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 py-2">
              <span className="min-w-0 text-sm font-medium text-ink [overflow-wrap:anywhere]">{list.name}</span>
              {/* Not disabled while saving, to keep the focus. */}
              <input
                type="checkbox"
                role="switch"
                className={SWITCH}
                checked={wanted[list.id] ?? list.counts}
                aria-disabled={list.id in wanted || undefined}
                onChange={(event) => void choose(list, event.target.checked)}
              />
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-4 text-sm text-muted">
        {lists === null ? (
          <div className="flex flex-wrap items-center gap-3">
            <p>We couldn’t load your shared lists.</p>
            <Button disabled={isLoading} onClick={() => void load()}>
              {isLoading ? 'Trying…' : 'Try again'}
            </Button>
          </div>
        ) : (
          <p>
            {lists.length === 0
              ? 'You’re not on any shared lists. When you are, you can choose here whether to compare them.'
              : 'MovieCal compares these lists with your friends’ lists to find movies you both want to see. Friends see only the movies you have in common, not the whole list. Movies you’ve watched are left out.'}
          </p>
        )}
      </div>
    </Card>
  );
}
