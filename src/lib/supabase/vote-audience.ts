import type { VoteNews } from '../watchlist-vote/news';
import { listPhonesOfAccounts, lookUpFailed, type MemberPhone } from './push-devices';
import type { ServerSupabaseClient } from './server';

/**
 * Who hears about a vote right now, and the list it is on. Null when there is nothing
 * to tell any more: the vote has ended, or this isn't what finished it.
 */
export async function readVoteAudience(
  adminClient: ServerSupabaseClient,
  { actorId, kind, recipientIds, voteId }: VoteNews,
): Promise<{ listId: string; listName: string; phones: MemberPhone[] } | null> {
  const [vote, people] = await Promise.all([
    adminClient.from('watchlist_votes').select('watchlist_id').eq('id', voteId).maybeSingle(),
    // Never the answers, which the server can't read. Whoever hasn't finished comes first.
    adminClient.from('watchlist_vote_people').select('membership_id, finished_at')
      .eq('vote_id', voteId).order('finished_at', { ascending: false, nullsFirst: true }),
  ]);

  if (vote.error || people.error) {
    throw lookUpFailed((vote.error ?? people.error)!);
  }

  const [last] = people.data;

  if (!vote.data || !last) {
    return null;
  }

  // Two people who finish at the same moment both see the result. Only the last one's
  // news goes out, and none once more movies were added.
  if (kind === 'vote-finished' && (last.finished_at === null || last.membership_id !== actorId)) {
    return null;
  }

  const listId = vote.data.watchlist_id;
  const [list, members] = await Promise.all([
    adminClient.from('watchlists').select('name').eq('id', listId).maybeSingle(),
    adminClient.from('watchlist_memberships').select('id, user_id')
      .eq('watchlist_id', listId).in('id', recipientIds).not('accepted_at', 'is', null),
  ]);

  if (list.error || members.error) {
    throw lookUpFailed((list.error ?? members.error)!);
  }

  return list.data && {
    listId, listName: list.data.name, phones: await listPhonesOfAccounts(adminClient, members.data),
  };
}
