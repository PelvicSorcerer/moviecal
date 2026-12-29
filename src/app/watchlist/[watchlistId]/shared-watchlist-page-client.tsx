'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type {
  WatchlistMembershipRole,
  WatchlistSummary,
} from '../../../lib/watchlist';
import { Alert, Badge, Button, Card, TextField } from '../../ui';
import { WhoCanOrder } from './who-can-order';

interface MemberEntry {
  acceptedAt: string | null;
  canRemove: boolean;
  email: string | null;
  id: string;
  isCurrentUser: boolean;
  isOwner: boolean;
  role: WatchlistMembershipRole;
}

interface InviteLinkResponse {
  inviteUrl?: string;
}

const INVITE_ERROR_MESSAGE = 'We couldn’t create an invite link. Try again.';
const LEAVE_ERROR_MESSAGE = 'We couldn’t take you off this list. Try again.';
const DELETE_ERROR_MESSAGE = 'We couldn’t delete this list. Try again.';

type DeleteWatchlistState = 'confirming' | 'deleting' | 'idle';

export interface SharedWatchlistPageClientProps {
  activeInviteLinkExists: boolean;
  canLeave?: boolean;
  initialMembers: MemberEntry[];
  /** The owner's choice of who can change the list's own order. */
  onlyOwnerCanChangeOrder?: boolean;
  ownerCanManage: boolean;
  watchlist: WatchlistSummary;
}

function formatAcceptedAt(acceptedAt: string | null): string {
  if (!acceptedAt) {
    return 'Created this list';
  }

  const parsedDate = new Date(acceptedAt);

  if (Number.isNaN(parsedDate.getTime())) {
    return 'Joined recently';
  }

  return `Joined ${new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(parsedDate)}`;
}

export function SharedWatchlistPageClient({
  activeInviteLinkExists,
  canLeave = false,
  initialMembers,
  onlyOwnerCanChangeOrder = false,
  ownerCanManage,
  watchlist,
}: SharedWatchlistPageClientProps) {
  const router = useRouter();
  const [members, setMembers] = useState(initialMembers);
  const [hasActiveInviteLink, setHasActiveInviteLink] = useState(activeInviteLinkExists);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isCreatingInvite, setIsCreatingInvite] = useState(false);
  const [removingMembershipIds, setRemovingMembershipIds] = useState<
    Record<string, boolean>
  >({});
  const [confirmingMembershipId, setConfirmingMembershipId] = useState<string | null>(
    null,
  );
  const [isConfirmingLeave, setIsConfirmingLeave] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [deleteState, setDeleteState] = useState<DeleteWatchlistState>('idle');

  async function createInviteLink() {
    setErrorMessage(null);
    setStatusMessage(null);
    setIsCreatingInvite(true);

    try {
      const response = await fetch(
        `/api/watchlist/shared/${watchlist.id}/invite`,
        {
          method: 'POST',
        },
      );
      const payload = (await response.json()) as InviteLinkResponse;

      if (!response.ok || !payload.inviteUrl) {
        setErrorMessage(INVITE_ERROR_MESSAGE);
        return;
      }

      setInviteUrl(payload.inviteUrl);
      setCopyFeedback('');
      setHasActiveInviteLink(true);
      setStatusMessage(
        hasActiveInviteLink
          ? 'New invite link created. The old link no longer works.'
          : 'Invite link created.',
      );
    } catch {
      setErrorMessage(INVITE_ERROR_MESSAGE);
    } finally {
      setIsCreatingInvite(false);
    }
  }

  async function leaveWatchlist() {
    setErrorMessage(null);
    setStatusMessage(null);
    setIsLeaving(true);

    try {
      const response = await fetch(
        `/api/watchlist/shared/${watchlist.id}/membership`,
        {
          method: 'DELETE',
        },
      );

      if (!response.ok) {
        throw new Error(LEAVE_ERROR_MESSAGE);
      }

      router.push('/watchlist');
      router.refresh();
    } catch {
      setIsConfirmingLeave(false);
      setIsLeaving(false);
      setErrorMessage(LEAVE_ERROR_MESSAGE);
    }
  }

  async function removeMember(member: MemberEntry) {
    setConfirmingMembershipId(null);
    setErrorMessage(null);
    setStatusMessage(null);
    setRemovingMembershipIds((current) => ({
      ...current,
      [member.id]: true,
    }));

    try {
      const response = await fetch(
        `/api/watchlist/shared/${watchlist.id}/members/${member.id}`,
        {
          method: 'DELETE',
        },
      );

      if (!response.ok) {
        throw new Error('Member removal failed.');
      }

      setMembers((current) => current.filter((entry) => entry.id !== member.id));
      setStatusMessage(
        `Removed ${member.email ?? 'this member'} from ${watchlist.name}.`,
      );
    } catch {
      setErrorMessage(`We couldn’t remove ${member.email ?? 'this member'}. Try again.`);
    } finally {
      setRemovingMembershipIds((current) => ({
        ...current,
        [member.id]: false,
      }));
    }
  }

  async function deleteWatchlist() {
    setErrorMessage(null);
    setStatusMessage(null);
    setDeleteState('deleting');

    try {
      const response = await fetch(`/api/watchlist/shared/${watchlist.id}`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        throw new Error(DELETE_ERROR_MESSAGE);
      }

      router.push('/watchlist');
    } catch {
      setErrorMessage(DELETE_ERROR_MESSAGE);
      setDeleteState('idle');
    }
  }

  async function copyInviteLink() {
    try {
      await navigator.clipboard.writeText(inviteUrl ?? '');
      setCopyFeedback('Link copied.');
    } catch {
      setCopyFeedback('Could not copy automatically. Select the link and copy it.');
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div aria-live="polite" className="empty:-mb-6">
        {statusMessage ? <Alert tone="success" role={undefined}>{statusMessage}</Alert> : null}
      </div>

      {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}

      {ownerCanManage ? (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Card as="section" flush title="Members" description="People who can see and change this list.">
            <ul className="divide-y divide-line border-t border-line px-4 sm:px-6">
              {members.map((member) => {
                const isRemoving = removingMembershipIds[member.id] ?? false;
                const memberName = member.email ?? 'this member';

                return (
                  <li key={member.id} className="flex flex-col gap-3 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">
                            {member.email ?? 'Member'}
                          </p>
                          {member.isOwner ? <Badge>Owner</Badge> : null}
                          {member.isCurrentUser ? <Badge tone="accent">You</Badge> : null}
                        </div>
                        <p className="mt-1 text-sm text-muted">{formatAcceptedAt(member.acceptedAt)}</p>
                      </div>
                      {member.canRemove && confirmingMembershipId !== member.id && !isRemoving ? (
                        <Button variant="quiet" onClick={() => setConfirmingMembershipId(member.id)}>
                          Remove access
                        </Button>
                      ) : null}
                    </div>

                    {member.canRemove && (confirmingMembershipId === member.id || isRemoving) ? (
                      <div className="flex flex-col gap-3">
                        <p className="text-sm text-ink">
                          Remove {memberName}? They lose access right away and can rejoin
                          only with an invite link.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="danger"
                            disabled={isRemoving}
                            onClick={() => void removeMember(member)}
                          >
                            {isRemoving ? 'Removing…' : 'Confirm removal'}
                          </Button>
                          <Button
                            autoFocus
                            disabled={isRemoving}
                            onClick={() => setConfirmingMembershipId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card
            as="section"
            id="invite"
            title="Invite link"
            description="Anyone who has the link can join this list, so send it only to people you want here."
            className="scroll-mt-6"
          >
            <p className="text-sm text-muted">
              {hasActiveInviteLink
                ? 'This list has an invite link. It is shown only once, when you create it. Creating a new link turns the old one off.'
                : 'This list has no invite link yet.'}
            </p>
            <Button
              fullWidth
              disabled={isCreatingInvite}
              className="mt-4 sm:w-auto"
              onClick={() => void createInviteLink()}
            >
              {isCreatingInvite
                ? 'Creating…'
                : hasActiveInviteLink
                  ? 'Create a new invite link'
                  : 'Create invite link'}
            </Button>

            {inviteUrl ? (
              <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
                <TextField
                  label="Your new invite link"
                  readOnly
                  value={inviteUrl}
                  hint="Copy it now. It won’t be shown again."
                  onFocus={(event) => event.target.select()}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={() => void copyInviteLink()}>Copy link</Button>
                  <p role="status" className="text-sm text-muted">{copyFeedback}</p>
                </div>
              </div>
            ) : null}
          </Card>
        </div>
      ) : (
        <Card
          as="section"
          title="Membership"
          description="You’re a member of this list. Only its owner can invite or remove people."
        >
          {canLeave ? (
            isConfirmingLeave ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-ink">
                  Leave {watchlist.name}? You lose access to its movies right away and they
                  leave your calendar. You can rejoin only with an invite link.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="danger" disabled={isLeaving} onClick={() => void leaveWatchlist()}>
                    {isLeaving ? 'Leaving…' : 'Confirm leave'}
                  </Button>
                  <Button autoFocus disabled={isLeaving} onClick={() => setIsConfirmingLeave(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <Button variant="quiet" className="-ml-4" onClick={() => setIsConfirmingLeave(true)}>
                Leave watchlist
              </Button>
            )
          ) : null}
        </Card>
      )}

      {ownerCanManage ? (
        <WhoCanOrder onlyOwner={onlyOwnerCanChangeOrder} watchlistId={watchlist.id} />
      ) : null}

      {ownerCanManage ? (
        <Card
          as="section"
          title="Delete this list"
          description={`Deleting ${watchlist.name} removes the list and every movie on it for everyone, and turns off its invite link. Movies that are only on this list also leave members’ calendars. This cannot be undone.`}
        >
          {deleteState === 'confirming' ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm font-medium text-ink">
                {`Permanently delete "${watchlist.name}"?`}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" onClick={() => void deleteWatchlist()}>Confirm delete</Button>
                <Button autoFocus onClick={() => setDeleteState('idle')}>Cancel</Button>
              </div>
            </div>
          ) : (
            <Button
              variant="quiet"
              className="-ml-4"
              disabled={deleteState === 'deleting'}
              onClick={() => setDeleteState('confirming')}
            >
              {deleteState === 'deleting' ? 'Deleting…' : 'Delete watchlist'}
            </Button>
          )}
        </Card>
      ) : null}
    </div>
  );
}
