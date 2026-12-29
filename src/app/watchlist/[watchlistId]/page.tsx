import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';

import { requireAuthenticatedPageSession } from '../../../lib/auth/session';
import {
  getE2EActiveInviteLink,
  getE2EWatchlistAccess,
  listE2EWatchlistMembers,
} from '../../../lib/e2e/shared-watchlists';
import {
  findE2EUserById,
  hasE2EAuthenticatedSession,
  readE2EUser,
  findE2EWatchlist,
  readE2EWatchedMovies,
  readE2EWatchlistItemsForWatchlist,
} from '../../../lib/e2e/fixtures';
import { readE2EListOrder } from '../../../lib/e2e/list-order';
import { areShowtimesConfigured } from '../../../lib/showtimes/sources';
import { SupabaseEnvironmentError } from '../../../lib/supabase/env';
import {
  createServerSupabaseClient,
  createServerSupabaseServiceRoleClient,
} from '../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../lib/supabase/watchlist';
import {
  getSharedWatchlistInviteLinkStatus,
  getWatchlistDetail,
  listSharedWatchlistMemberProfiles,
  listWatchedMovies,
  WatchlistAccessError,
  WatchlistDataError,
  WatchlistNotFoundError,
  type WatchedMovies,
  type WatchlistMemberProfile,
} from '../../../lib/watchlist';
import { Alert, PageHeader } from '../../ui';
import { WatchlistDetailClient } from '../watchlist-detail-client';
import { SharedWatchlistPageClient } from './shared-watchlist-page-client';

export const metadata: Metadata = {
  title: 'Watchlist',
  description: 'The movies on this list and, for shared lists, the people on it.',
};

interface MemberEntry {
  acceptedAt: string | null;
  canRemove: boolean;
  email: string | null;
  id: string;
  isCurrentUser: boolean;
  isOwner: boolean;
  role: 'owner' | 'editor';
}

function mapMemberEntries(args: {
  actorUserId: string;
  members: WatchlistMemberProfile[];
}): MemberEntry[] {
  return args.members.map((member) => ({
    acceptedAt: member.acceptedAt,
    canRemove: member.role !== 'owner',
    email: member.email,
    id: member.id,
    isCurrentUser: member.userId === args.actorUserId,
    isOwner: member.role === 'owner',
    role: member.role,
  }));
}

export default async function WatchlistDetailPage({
  params,
}: {
  params: Promise<{ watchlistId: string }>;
}) {
  const { watchlistId } = await params;
  const { accessToken, user } = await requireAuthenticatedPageSession(
    `/watchlist/${watchlistId}`,
  );

  let detail: Awaited<ReturnType<typeof getWatchlistDetail>> | null = null;
  let watched: WatchedMovies = {};
  let ownerCanManage = false;
  let activeInviteLinkExists = false;
  let memberEntries: MemberEntry[] = [];

  try {
    const cookieStore = await cookies();

    if (hasE2EAuthenticatedSession(cookieStore) && user.id === readE2EUser(cookieStore).id) {
      const watchlist = findE2EWatchlist(cookieStore, watchlistId);

      if (!watchlist) {
        notFound();
      }

      const placedIds = readE2EListOrder(cookieStore, watchlistId);

      detail = {
        watchlist,
        items: readE2EWatchlistItemsForWatchlist(cookieStore, watchlistId)
          .map((item) => ({
            ...item,
            everyonesPlace: null,
            listPlace: placedIds.includes(item.id)
              ? { placedAt: item.addedAt, position: placedIds.indexOf(item.id), roughly: false }
              : null,
            ownPlace: null,
          })),
        everyonesOrder: null,
        listOrder: { arranged: placedIds.length > 0, canChange: watchlist.canEdit, onlyOwnerCanChange: false },
        ownOrder: { arranged: false, canChange: watchlist.kind === 'shared' },
      };

      watched = readE2EWatchedMovies(cookieStore);

      if (watchlist.kind === 'shared') {
        const access = getE2EWatchlistAccess(cookieStore, user.id, watchlistId);

        if (!access) {
          notFound();
        }

        ownerCanManage = watchlist.ownerUserId === user.id;
        activeInviteLinkExists = ownerCanManage
          && getE2EActiveInviteLink(cookieStore, watchlistId) !== null;

        if (ownerCanManage) {
          const members: WatchlistMemberProfile[] = [
            {
              acceptedAt: null,
              id: `owner:${watchlist.ownerUserId}`,
              invitedByUserId: null,
              role: 'owner' as const,
              userId: watchlist.ownerUserId,
              watchlistId: watchlist.id,
            },
            ...listE2EWatchlistMembers(cookieStore, watchlistId),
          ].map((member) => ({
            ...member,
            email: findE2EUserById(member.userId)?.email ?? null,
          }));

          memberEntries = mapMemberEntries({
            actorUserId: user.id,
            members,
          });
        }
      }
    } else {
      const repository = createSupabaseWatchlistRepository({
        userClient: createServerSupabaseClient(accessToken),
        adminClient: createServerSupabaseServiceRoleClient(),
      });

      detail = await getWatchlistDetail({
        actorUserId: user.id,
        repository,
        watchlistId,
      });

      watched = await listWatchedMovies({
        items: detail.items,
        repository,
        userId: user.id,
      });

      if (detail.watchlist.kind === 'shared') {
        ownerCanManage = detail.watchlist.ownerUserId === user.id;

        if (ownerCanManage) {
          memberEntries = mapMemberEntries({
            actorUserId: user.id,
            members: await listSharedWatchlistMemberProfiles({
              actorUserId: user.id,
              repository,
              watchlistId,
            }),
          });
          activeInviteLinkExists = (
            await getSharedWatchlistInviteLinkStatus({
              actorUserId: user.id,
              repository,
              watchlistId,
            })
          ) !== null;
        }
      }
    }
  } catch (error) {
    if (
      error instanceof WatchlistAccessError ||
      error instanceof WatchlistNotFoundError
    ) {
      notFound();
    }

    if (error instanceof SupabaseEnvironmentError || error instanceof WatchlistDataError) {
      return (
        <div className="flex flex-col gap-6">
          <PageHeader title="Watchlist" back={{ href: '/watchlist', label: 'Watchlists' }} />
          <Alert tone="error" title="We couldn’t load this list">
            Refresh the page to try again.
          </Alert>
        </div>
      );
    }

    throw error;
  }

  if (!detail) {
    notFound();
  }

  const isSharedWatchlist = detail.watchlist.kind === 'shared';

  return (
    <div className="flex flex-col gap-6">
      <WatchlistDetailClient
        initialItems={detail.items}
        initialWatched={watched}
        canChangeOrder={detail.listOrder.canChange}
        inviteHref={ownerCanManage ? '#invite' : undefined}
        showtimesEnabled={areShowtimesConfigured()}
        watchlist={detail.watchlist}
      />

      {isSharedWatchlist ? (
        <SharedWatchlistPageClient
          activeInviteLinkExists={activeInviteLinkExists}
          canLeave={!ownerCanManage}
          initialMembers={memberEntries}
          ownerCanManage={ownerCanManage}
          watchlist={detail.watchlist}
        />
      ) : null}
    </div>
  );
}
