'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Button, buttonClasses } from '../../ui';
import { noteAccountDeletion } from '../../watchlist/first-steps';

/** The delete button and its confirmation step. */
export default function DeleteAccount({ accountId, usesApple }: {
  accountId: string;
  usesApple: boolean;
}) {
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // Going back from Apple's page can restore this one as it was left.
    const reset = () => setSubmitting(false);

    window.addEventListener('pageshow', reset);

    return () => window.removeEventListener('pageshow', reset);
  }, []);

  const deleteForm = (children: ReactNode) => (
    <form
      action="/auth/delete-account"
      method="post"
      onSubmit={() => {
        noteAccountDeletion(accountId);
        setSubmitting(true);
      }}
    >
      {children}
    </form>
  );

  return (
    <>
      <button
        ref={openButtonRef}
        type="button"
        aria-expanded={confirming}
        aria-controls="delete-confirmation"
        onClick={() => setConfirming(true)}
        className={buttonClasses({ variant: 'quiet', className: '-ml-4' })}
      >
        Delete account
      </button>
      {confirming ? (
        <div
          id="delete-confirmation"
          role="group"
          aria-labelledby="delete-confirmation-heading"
          aria-describedby="delete-confirmation-warning"
          className="mt-4 rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm text-ink"
        >
          <h3 id="delete-confirmation-heading" className="text-base font-semibold">
            Delete your account for good?
          </h3>
          <p id="delete-confirmation-warning" className="mt-1">
            This can’t be undone.
            {usesApple
              ? ' Apple will ask you to confirm once more, which also ends moviecal’s access to your Apple account. Your account is deleted when you come back.'
              : ' Your account is deleted right away.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              autoFocus
              disabled={submitting}
              onClick={() => {
                setConfirming(false);
                openButtonRef.current?.focus();
              }}
            >
              Cancel
            </Button>
            {deleteForm(
              <Button variant="danger" type="submit" disabled={submitting}>
                {usesApple ? 'Confirm with Apple and delete' : 'Yes, delete my account'}
              </Button>,
            )}
          </div>
          {usesApple ? (
            <div className="mt-4 border-t border-danger/30 pt-4">
              <p>
                Can’t sign in to Apple? You can delete your account without it. We’ll then show you how
                to remove moviecal from your Apple account yourself.
              </p>
              {deleteForm(
                <>
                  <input type="hidden" name="apple" value="skip" />
                  <Button type="submit" disabled={submitting} className="mt-3">
                    Delete without Apple
                  </Button>
                </>,
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
