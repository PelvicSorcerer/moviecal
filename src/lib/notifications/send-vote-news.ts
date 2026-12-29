import { readVoteAudience } from '../supabase/vote-audience';
import { voteNewsText, type VoteNews } from '../watchlist-vote/news';
import { deliver } from './deliver';

/** A vote is over 12 hours after it started (`is_still_tonight` in the database). */
const VOTE_LENGTH_MS = 12 * 60 * 60 * 1000;

/**
 * Tells the others in a vote about it on all their phones. Best effort: it never
 * throws and never tries again. The vote is looked up now, so nothing is sent about
 * one that has ended, or to someone who has left the list.
 */
export async function sendVoteNews(news: VoteNews): Promise<void> {
  await deliver('a vote', async (adminClient) => {
    const audience = await readVoteAudience(adminClient, news);

    return audience && {
      collapseId: news.voteId,
      expiresAt: new Date(Date.parse(news.startedAt) + VOTE_LENGTH_MS),
      // Without a planId, so that an app that knows only plans doesn't look for one.
      payloadFor: () => ({
        aps: {
          alert: voteNewsText(news, audience.listName), category: 'tonights-vote', sound: 'default',
        },
        kind: news.kind,
        voteId: news.voteId,
        watchlistId: audience.listId,
      }),
      phones: audience.phones,
    };
  });
}
