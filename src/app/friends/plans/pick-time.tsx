'use client';

import { useState } from 'react';

import type { PlanView } from '../../../lib/friends/plan-types';
import { Button } from '../../ui';
import { describePick, isPickable, writePickedMessage, type PlanTime } from './plan-words';
import { PlanDays } from './plan-days';

/** Picking the time, or changing it, for the person who runs the plan. */
export function PickTime({ plan, isBusy, onPick, onCancel }: {
  isBusy: boolean;
  onCancel: () => void;
  onPick: (timeId: string) => void;
  plan: PlanView;
}) {
  const [chosenId, setChosenId] = useState<string | null>(null);
  const times = plan.times.filter((time) => isPickable(plan, time));
  const chosen = times.find(({ id }) => id === chosenId);

  return (
    <div role="group" aria-label="Times to pick from" className="mt-4 flex flex-col gap-4">
      <PlanDays
        plan={plan}
        times={times}
        control={(time) => (
          <input
            type="radio"
            name="picked-time"
            className="mt-1 size-5 shrink-0 accent-accent"
            checked={time.id === chosenId}
            disabled={isBusy}
            onChange={() => setChosenId(time.id)}
          />
        )}
      />
      <p role="status" className="text-sm text-ink [overflow-wrap:anywhere]">
        {chosen ? describePick(plan, chosen) : 'Choose a time to see who would be going.'}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="primary"
          disabled={isBusy || !chosen}
          onClick={() => chosen && onPick(chosen.id)}
        >
          {isBusy ? 'Saving…' : plan.pickedTimeId ? 'Change to this time' : 'Pick this time'}
        </Button>
        <Button variant="quiet" disabled={isBusy} onClick={onCancel}>Not now</Button>
      </div>
    </div>
  );
}

/** What to send to the group chat once the time is picked. */
export function PickedMessage({ plan, time }: { plan: PlanView; time: PlanTime }) {
  const [feedback, setFeedback] = useState('');
  const message = writePickedMessage(plan, time);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setFeedback('Message copied.');
    } catch {
      setFeedback('That didn’t copy. Select the message and copy it yourself.');
    }
  }

  return (
    <>
      <p className="mt-2">Tell your group chat too, so nobody misses it.</p>
      <blockquote className="mt-2 border-l-2 border-line-strong pl-3">{message}</blockquote>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button autoFocus onClick={() => void copy()}>Copy message</Button>
        <p role="status">{feedback}</p>
      </div>
    </>
  );
}
