import { shorten } from '../shorten';
import type { VotePlace, VoteView } from './types';

export type VoteNewsKind = 'vote-started' | 'vote-more' | 'vote-finished';

/**
 * Something about tonight's vote that the others in it hear about on their phones,
 * for the server only. Never holds an answer, a movie or a result.
 */
export interface VoteNews {
  /** The membership of whoever did it. */
  actorId: string;
  /** The name they chose for the list. */
  actorName: string | null;
  kind: VoteNewsKind;
  /** Never the ZIP code or a theater. */
  place: VotePlace;
  /** Memberships of everyone else in the vote. */
  recipientIds: string[];
  startedAt: string;
  voteId: string;
}

/** `vote` as the person who did it sees it. */
export function voteNews(kind: VoteNewsKind, vote: VoteView): VoteNews | null {
  const me = vote.people.find(({ isYou }) => isYou);
  const recipientIds = vote.people.filter(({ isYou }) => !isYou).map(({ id }) => id);

  return me && recipientIds.length > 0 ? {
    actorId: me.id, actorName: me.name, kind, place: vote.place, recipientIds, startedAt: vote.startedAt,
    voteId: vote.id,
  } : null;
}

/**
 * The words on the phone. A lock screen can be read by others, and Apple handles the
 * text, so never an answer, a movie, a result, a ZIP code or a theater. Asking for more movies names nobody:
 * it could hint at who turned the last ones down.
 */
export function voteNewsText(
  { actorName, kind, place }: Pick<VoteNews, 'actorName' | 'kind' | 'place'>,
  listName: string,
): { body: string; title: string } {
  const list = `“${shorten(listName)}”`;

  switch (kind) {
    case 'vote-started':
      return {
        body: `Vote on movies from ${list}.`,
        title: `${actorName ?? 'Someone'} wants to pick a movie ${
          place === 'theater' ? 'to see at a theater tonight' : 'for tonight'}`,
      };
    case 'vote-more':
      return { body: `The vote on ${list} goes on.`, title: 'More movies to vote on' };
    case 'vote-finished':
      return { body: `Everyone has voted on ${list}.`, title: 'The result is ready' };
  }
}
