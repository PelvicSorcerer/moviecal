import { useEffect, useRef, useState } from 'react';

import { isZipCode, SHOWTIMES_RADIUS_MILES } from '../../../lib/showtimes/shared';
import { findZipHere, loadHomeZip } from '../../home-zip-client';
import { Button, TextField } from '../../ui';

/**
 * The ZIP code a vote for a theater will be near, while someone sets it up. It starts
 * from the home ZIP, and nothing chosen here is saved. `onChange` runs when the person
 * goes for another place.
 */
export function useTheaterPlace(isAtTheater: boolean, onChange: () => void) {
  const [home, setHome] = useState<string | null>(null);
  /** Chosen without typing. */
  const [found, setFound] = useState<string | null>(null);
  /** Null unless the person is typing one, or has to. */
  const [draft, setDraft] = useState<string | null>(null);
  /** How often the person asked to type another one. */
  const [edits, setEdits] = useState(0);
  const [isLocating, setIsLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Changes when an answer still on its way is no longer wanted. */
  const roundRef = useRef(0);
  const isStart = draft === null && found === home && !isLocating;

  // Only when they turn to theaters, and each time, because it can change in the app meanwhile.
  useEffect(() => {
    if (!isAtTheater || !isStart) return;

    const round = roundRef.current += 1;
    // Without an answer, the person says where.
    loadHomeZip().catch(() => null).then((saved) => {
      if (round !== roundRef.current) return;
      setHome(saved);
      setFound(saved);
      if (!saved) setDraft('');
    });
  }, [isAtTheater]);

  useEffect(() => () => { roundRef.current += 1; }, []);

  function change(next: { draft: string | null; found?: string }) {
    roundRef.current += 1;
    setIsLocating(false);
    setProblem(null);
    setDraft(next.draft);
    if (next.found) setFound(next.found);
    onChange();
  }

  async function locate() {
    if (isLocating) return;

    change({ draft });
    const round = roundRef.current;
    setIsLocating(true);

    try {
      const zip = await findZipHere();
      if (round === roundRef.current) change({ draft: null, found: zip });
    } catch (error) {
      if (round !== roundRef.current) return;
      setIsLocating(false);
      setDraft((typed) => typed ?? '');
      setProblem((error as Error).message);
    }
  }

  const typed = draft?.trim() ?? '';

  return {
    draft,
    edit() {
      change({ draft: '' });
      setEdits((count) => count + 1);
    },
    edits,
    goHome: () => change({ draft: null, found: home ?? undefined }),
    home,
    isLocating,
    locate,
    problem,
    type: (text: string) => change({ draft: text }),
    /** The complete ZIP code on screen, or null. */
    zip: isLocating ? null : draft === null ? found : isZipCode(typed) ? typed : null,
  };
}

export type TheaterPlace = ReturnType<typeof useTheaterPlace>;

/** Where a vote for a theater will be near, and the ways to choose another place. */
export function TheaterPlaceFields({ place }: { place: TheaterPlace }) {
  const { draft, edits, home, isLocating, problem, zip } = place;
  const ref = useRef<HTMLFieldSetElement>(null);
  const isEditing = draft !== null;
  const lastRef = useRef({ edits, isEditing });

  // What was pressed has gone away, so the keyboard would lose its place.
  useEffect(() => {
    const last = lastRef.current;
    lastRef.current = { edits, isEditing };

    if (problem || edits !== last.edits) ref.current?.querySelector('input')?.focus();
    else if (last.isEditing && !isEditing) ref.current?.querySelector('button')?.focus();
  }, [edits, isEditing, problem]);

  return (
    <fieldset ref={ref}>
      <legend className="text-lg font-semibold text-ink">Theaters near</legend>
      {problem ? <p role="alert" className="py-2 text-sm font-medium text-ink">{problem}</p> : null}
      {isEditing ? (
        <TextField
          label="ZIP code"
          autoComplete="postal-code"
          className="w-40 py-2"
          hint={home ? undefined : 'Enter a ZIP code to find theaters.'}
          inputMode="numeric"
          maxLength={5}
          value={draft}
          onChange={(event) => place.type(event.target.value)}
        />
      ) : (
        <p role="status" className="flex min-h-11 items-center gap-2 text-sm text-muted">
          {isLocating ? 'Finding your location…' : zip ? (
            <>
              <span className="font-medium text-ink">{zip}</span>
              {zip === home ? ' Your home ZIP' : null}
            </>
          ) : 'Getting your home ZIP…'}
        </p>
      )}
      <div className="-ml-4 flex flex-wrap">
        {isEditing ? null : <Button variant="quiet" onClick={place.edit}>Use another ZIP</Button>}
        <Button variant="quiet" aria-disabled={isLocating || undefined} onClick={() => void place.locate()}>
          {isLocating && isEditing ? 'Finding your location…' : 'Use my current location'}
        </Button>
        {home && (isEditing || zip !== home) ? (
          <Button variant="quiet" onClick={place.goHome}>{`Use home ZIP (${home})`}</Button>
        ) : null}
      </div>
      <p className="text-sm text-muted">
        {`Within ${SHOWTIMES_RADIUS_MILES} miles. Everyone voting sees this ZIP code.`}
      </p>
    </fieldset>
  );
}
