'use client';

import { useState } from 'react';

import { Alert, Button, TextField, type ButtonVariant } from './ui';

/**
 * Copies an invite link on the device. The link is a secret, so it is not shown,
 * unless copying fails and `selectOnFailure` asks for it to be selected instead.
 */
export function CopyInviteLink({ invitePath, variant, selectOnFailure = false }: {
  invitePath: string;
  variant?: ButtonVariant;
  selectOnFailure?: boolean;
}) {
  const [feedback, setFeedback] = useState('');
  const [linkToSelect, setLinkToSelect] = useState<string | null>(null);

  async function copyLink() {
    const link = `${window.location.origin}${invitePath}`;
    setLinkToSelect(null);

    try {
      await navigator.clipboard.writeText(link);
      setFeedback('Link copied.');
    } catch {
      if (selectOnFailure) {
        setLinkToSelect(link);
        setFeedback('That didn’t copy. The link is selected, so you can copy it yourself.');
      } else {
        setFeedback('That didn’t copy. Copy the link from the message you were sent.');
      }
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant={variant} onClick={() => void copyLink()}>Copy invite link</Button>
        <p role="status" className="text-sm">{feedback}</p>
      </div>
      {linkToSelect ? (
        <TextField
          label="Invite link"
          className="mt-3 w-full"
          value={linkToSelect}
          readOnly
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}
    </>
  );
}

/** For someone who has the iPhone app but landed on the website: how to open this invite there. */
export function OpenInviteInApp({ invitePath, className, selectOnFailure }: {
  invitePath: string;
  className?: string;
  selectOnFailure?: boolean;
}) {
  return (
    <Alert
      role={undefined}
      title="Have the MovieCal app?"
      className={className}
      action={<CopyInviteLink invitePath={invitePath} selectOnFailure={selectOnFailure} />}
    >
      {invitePath.startsWith('/friends/')
        ? 'To join there, copy this invite. Then in the app, go to Friends and tap Join a Circle.'
        : 'To join there, copy this invite. Then in the app, go to Watchlists, tap + and choose Join with an Invite Link.'}
    </Alert>
  );
}
