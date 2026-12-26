import type { AccountDeletionPreview } from '../auth/account-deletion';
import type { CookieValueReader } from '../auth/cookies';
import { findE2EUserById, readE2EUser, readE2EWatchlists } from './fixtures';
import { listE2EWatchlistMembers } from './shared-watchlists';

export function getE2EAccountDeletionPreview(reader: CookieValueReader): AccountDeletionPreview {
  const user = readE2EUser(reader);

  return {
    email: user.email ?? null,
    usesApple: false,
    ownedSharedLists: readE2EWatchlists(reader)
      .filter(({ kind, ownerUserId }) => kind === 'shared' && ownerUserId === user.id)
      .map(({ id, name }) => {
        const others = listE2EWatchlistMembers(reader, id)
          .filter(({ userId }) => userId !== user.id)
          .sort((a, b) => a.acceptedAt!.localeCompare(b.acceptedAt!));

        return {
          id,
          name,
          otherMemberCount: others.length,
          nextOwnerEmail: others.length > 0 ? findE2EUserById(others[0].userId)?.email ?? null : null,
        };
      }),
  };
}
