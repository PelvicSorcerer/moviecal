'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { isZipCode } from '../../../lib/showtimes/shared';
import {
  loadHomeZip, readBrowserZip, removeHomeZip, saveHomeZip, ZipMessageError,
} from '../../home-zip-client';
import { Button, TextField } from '../../ui';

type Saved = { status: 'loading' } | { status: 'failed' } | { status: 'known'; zip: string | null };

/** Setting, changing and removing the home ZIP code. */
export default function HomeZip() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [saved, setSaved] = useState<Saved>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [zip, setZip] = useState('');
  /** The value came from this browser's last search, and nothing has been saved. */
  const [isOffered, setIsOffered] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let isCurrent = true;
    setSaved({ status: 'loading' });

    loadHomeZip().then((homeZip) => {
      if (!isCurrent) return;
      const browserZip = readBrowserZip();
      setSaved({ status: 'known', zip: homeZip });
      setZip(homeZip ?? browserZip);
      setIsOffered(!homeZip && browserZip !== '');
    }, () => {
      if (isCurrent) setSaved({ status: 'failed' });
    });

    return () => {
      isCurrent = false;
    };
  }, [attempt]);

  const focusField = () => formRef.current?.querySelector('input')?.focus();

  // The message under the field is then read out with it.
  useEffect(() => {
    if (error) focusField();
  }, [error]);

  async function change(send: () => Promise<void>, next: string | null, done: string, failed: string) {
    setIsBusy(true);
    setError(null);
    setNotice('');

    try {
      await send();
      setSaved({ status: 'known', zip: next });
      setZip(next ?? '');
      setIsOffered(false);
      setNotice(done);
      // Going back to a list then shows it for the new ZIP code.
      router.refresh();
    } catch (problem) {
      setError(problem instanceof ZipMessageError ? problem.message : failed);
    } finally {
      setIsBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    const next = zip.trim();

    if (!isZipCode(next)) {
      setNotice('');
      setError('Enter a five-digit ZIP code.');
      focusField();
    } else {
      await change(
        () => saveHomeZip(next), next, `${next} is your home ZIP.`,
        'We couldn’t save your home ZIP. Try again.',
      );
    }
  }

  async function remove() {
    if (isBusy) return;

    await change(
      removeHomeZip, null, 'Your home ZIP was removed.', 'We couldn’t remove your home ZIP. Try again.',
    );
    // The button goes away with the ZIP code.
    focusField();
  }

  if (saved.status === 'loading') return <p role="status" className="text-sm text-muted">Loading your home ZIP…</p>;

  if (saved.status === 'failed') {
    return (
      <div className="flex flex-col items-start gap-3 text-sm text-ink">
        <p role="status">We couldn’t load your home ZIP.</p>
        <Button onClick={() => setAttempt((current) => current + 1)}>Try again</Button>
      </div>
    );
  }

  return (
    <form ref={formRef} noValidate onSubmit={save}>
      <TextField
        label="Home ZIP code"
        name="home-zip"
        autoComplete="postal-code"
        inputMode="numeric"
        maxLength={5}
        value={zip}
        onChange={(event) => {
          setZip(event.target.value);
          setIsOffered(false);
          setError(null);
          setNotice('');
        }}
        error={error}
        hint={isOffered ? 'From your last showtimes search in this browser. It isn’t saved as home yet.' : undefined}
        inputClassName="max-w-40"
      />
      <div className="mt-4 flex flex-wrap gap-3">
        <Button type="submit" variant="primary" aria-disabled={isBusy}>Save</Button>
        {saved.zip ? (
          <Button variant="quiet" aria-disabled={isBusy} onClick={remove}>Remove home ZIP</Button>
        ) : null}
      </div>
      <p role="status" className={notice ? 'mt-3 text-sm text-ink' : 'sr-only'}>{notice}</p>
    </form>
  );
}
