'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { OpenInviteInApp } from '../../../open-invite-in-app';
import { Alert, Button, ButtonLink, Card, PageHeader } from '../../../ui';

const JOIN_ERROR_MESSAGE = 'We couldn’t add you to this list. Try again.';

interface AcceptInviteResponse {
  joined?: boolean;
  watchlist?: {
    id: string;
    name: string;
  };
}

export interface WatchlistInvitePageClientProps {
  canAccept: boolean;
  /** Whether to say how to join in the iPhone app instead. */
  offerApp?: boolean;
  token: string;
  watchlistId: string | null;
  watchlistName: string | null;
}

export function WatchlistInvitePageClient({
  canAccept,
  offerApp = false,
  token,
  watchlistId,
  watchlistName,
}: WatchlistInvitePageClientProps) {
  const router = useRouter();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isAccepting, setIsAccepting] = useState(false);

  async function acceptInvite() {
    setErrorMessage(null);
    setStatusMessage(null);
    setIsAccepting(true);

    try {
      const response = await fetch('/api/watchlist/invite/accept', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({ token }),
      });

      if (response.status === 404) {
        setErrorMessage('This invite link no longer works. Ask for a new one.');
        return;
      }

      const payload = (await response.json()) as AcceptInviteResponse;

      if (!response.ok || !payload.watchlist) {
        setErrorMessage(JOIN_ERROR_MESSAGE);
        return;
      }

      setStatusMessage(
        payload.joined
          ? `Joined ${payload.watchlist.name}.`
          : `You already have access to ${payload.watchlist.name}.`,
      );

      router.push(`/watchlist/${payload.watchlist.id}`);
      router.refresh();
    } catch {
      setErrorMessage(JOIN_ERROR_MESSAGE);
    } finally {
      setIsAccepting(false);
    }
  }

  if (!canAccept || !watchlistId) {
    return (
      <div className="mx-auto flex w-full max-w-md flex-col gap-6">
        <PageHeader
          title="This invite isn’t available"
          description="The link may have expired or been replaced. Ask the person who sent it for a new one."
        />
        <div>
          <ButtonLink href="/watchlist">Go to your watchlists</ButtonLink>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-6">
      <PageHeader title="You’re invited" description="Join a shared list on moviecal." />

      <div aria-live="polite" className="empty:-mb-6">
        {statusMessage ? <Alert tone="success" role={undefined}>{statusMessage}</Alert> : null}
      </div>

      {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}

      <Card
        as="section"
        title={watchlistName ?? 'Shared list'}
        description="Join to see the movies on this list and add your own."
      >
        <Button variant="primary" fullWidth disabled={isAccepting} onClick={() => void acceptInvite()}>
          {isAccepting ? 'Joining…' : `Join ${watchlistName ?? 'this list'}`}
        </Button>
      </Card>

      {offerApp ? <OpenInviteInApp invitePath={`/watchlist/invite/${token}`} /> : null}
    </div>
  );
}
