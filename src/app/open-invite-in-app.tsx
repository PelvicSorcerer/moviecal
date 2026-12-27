'use client';

import { useState } from 'react';

import { Alert, Button } from './ui';

/**
 * For someone who has the iPhone app but landed on the website: how to open this
 * invite there. The link is a secret, so it is copied and never shown.
 */
export function OpenInviteInApp({ invitePath, className }: { invitePath: string; className?: string }) {
  const [feedback, setFeedback] = useState('');

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${invitePath}`);
      setFeedback('Link copied.');
    } catch {
      setFeedback('That didn’t copy. Copy the link from the message you were sent.');
    }
  }

  return (
    <Alert
      role={undefined}
      title="Have the MovieCal app?"
      className={className}
      action={(
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void copyLink()}>Copy invite link</Button>
          <p role="status">{feedback}</p>
        </div>
      )}
    >
      To join there, copy this invite. Then in the app, go to Watchlists, tap + and choose Join with an Invite Link.
    </Alert>
  );
}
