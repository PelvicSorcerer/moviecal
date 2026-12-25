'use client';

import { useRef, useState } from 'react';

import { Button, buttonClasses, Card } from '../../ui';
import { rotateCalendarTokenAction } from './actions';

export default function CalendarSubscription({
  subscriptionUrl,
}: {
  subscriptionUrl: string;
}) {
  const urlRef = useRef<HTMLElement>(null);
  const rotateButtonRef = useRef<HTMLButtonElement>(null);
  const [copyFeedback, setCopyFeedback] = useState('');
  const [confirmingRotation, setConfirmingRotation] = useState(false);

  async function copyLink() {
    setCopyFeedback('');

    try {
      await navigator.clipboard.writeText(subscriptionUrl);
      setCopyFeedback('Link copied. Paste it into your calendar app.');
    } catch {
      const urlElement = urlRef.current;
      const selection = window.getSelection();

      if (urlElement && selection) {
        urlElement.focus();
        const range = document.createRange();
        range.selectNodeContents(urlElement);
        selection.removeAllRanges();
        selection.addRange(range);
        setCopyFeedback(
          'Could not copy automatically. The link is selected; press Ctrl+C or Command+C, or touch and hold to copy.',
        );
      } else {
        setCopyFeedback('Could not copy automatically. Select the link and copy it manually.');
      }
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Card
        as="section"
        title="Your calendar link"
        description="Keep this link private. Anyone who has it can see your calendar until you reset it."
      >
        <code
          ref={urlRef}
          tabIndex={-1}
          aria-label="Your calendar link"
          className="block break-all rounded-lg border border-line bg-subtle p-3 font-mono text-sm text-ink"
        >
          {subscriptionUrl}
        </code>
        <Button variant="primary" fullWidth onClick={copyLink} className="mt-3 sm:w-auto">
          Copy link
        </Button>
        <p role="status" aria-live="polite" aria-atomic="true" className="mt-2 text-sm text-muted empty:mt-0">
          {copyFeedback}
        </p>
      </Card>

      <Card as="section" title="Add it to your calendar">
        <ul className="divide-y divide-line text-sm text-muted">
          <li className="pb-4">
            <h3 className="font-semibold text-ink">Apple Calendar</h3>
            <p className="mt-1">
              Open the link and choose Subscribe. On a Mac, you can also copy it into File → New
              Calendar Subscription.
            </p>
            <a
              href={subscriptionUrl.replace(/^https?:/, 'webcal:')}
              className={buttonClasses({ className: 'mt-3 w-full sm:w-auto' })}
            >
              Open in Apple Calendar
            </a>
          </li>
          <li className="py-4">
            <h3 className="font-semibold text-ink">Google Calendar</h3>
            <p className="mt-1">
              On the web, choose + next to Other calendars, then From URL. Paste your link and
              choose Add calendar.
            </p>
          </li>
          <li className="py-4">
            <h3 className="font-semibold text-ink">Outlook</h3>
            <p className="mt-1">
              On the web, open Calendar, then Add calendar, then Subscribe from web. Paste your
              link, name the calendar and choose Import.
            </p>
          </li>
        </ul>
        <p className="border-t border-line pt-4 text-sm text-muted">
          Subscribe to the link rather than importing a downloaded file, so new dates keep
          arriving. Your calendar app decides how often it checks.
        </p>
      </Card>

      <section aria-labelledby="reset-heading" className="px-4 sm:px-6">
        <h2 id="reset-heading" className="text-lg font-semibold text-ink">
          Reset link
        </h2>
        <p className="mt-1 text-sm text-muted">
          Get a new link if someone else has this one. The old link stops working.
        </p>
        <button
          ref={rotateButtonRef}
          type="button"
          aria-expanded={confirmingRotation}
          aria-controls="rotation-confirmation"
          onClick={() => setConfirmingRotation(true)}
          className={buttonClasses({ variant: 'quiet', className: '-ml-4 mt-2' })}
        >
          Reset link
        </button>
        {confirmingRotation && (
          <form
            id="rotation-confirmation"
            action={rotateCalendarTokenAction}
            aria-labelledby="rotation-heading"
            aria-describedby="rotation-warning"
            className="mt-4 rounded-xl border border-danger/30 bg-danger-soft p-4"
          >
            <h3 id="rotation-heading" className="font-semibold text-ink">
              Reset your calendar link?
            </h3>
            <p id="rotation-warning" className="mt-1 text-sm text-ink">
              Calendars using the current link will stop updating. You will need to add the new
              link to each of them again.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Button
                autoFocus
                onClick={() => {
                  setConfirmingRotation(false);
                  rotateButtonRef.current?.focus();
                }}
              >
                Cancel
              </Button>
              <Button variant="danger" type="submit">
                Yes, reset it
              </Button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
