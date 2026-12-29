/** Why a request to `/api/friends` didn't work. `status` is 0 when no answer came. */
export interface FriendsProblem {
  code?: string;
  message?: string;
  status: number;
}

export type FriendsAnswer<T> = { data: T; ok: true } | { ok: false; problem: FriendsProblem };

/** Sends one request to the website's friends routes. Never throws. */
export async function sendFriends<T>(
  method: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
  path = '',
  body?: Record<string, unknown>,
): Promise<FriendsAnswer<T>> {
  let status = 0;

  try {
    const response = await fetch(`/api/friends${path}`, {
      method,
      ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    });
    const payload = response.status === 204 ? null : await response.json();
    status = response.status;

    return response.ok
      ? { data: payload as T, ok: true }
      : { ok: false, problem: { code: payload?.code, message: payload?.error, status } };
  } catch {
    return { ok: false, problem: { status } };
  }
}

/** It may have worked all the same, with only the answer lost. */
export const mayHaveWorked = ({ status }: FriendsProblem) => status === 0 || status >= 500;

/** The most circles one person can be in. The database refuses more. */
export const MOST_CIRCLES = 10;

export const TOO_MANY_CIRCLES = `You’re in ${MOST_CIRCLES} circles, which is the most you can be in. To start or join another, leave one first.`;

/** What to tell the person. The words are the app's (`FriendsViewModel.swift`). */
export function describeProblem({ code, message, status }: FriendsProblem, fallback: string): string {
  if (status === 401) return 'Your session expired. Sign in again to continue.';

  switch (code) {
    case 'access_denied':
      return 'Only the person in charge can do this.';
    case 'circle_full':
      return 'This circle is full. It can have 20 people.';
    case 'invite_unavailable':
      return 'This invite link no longer works. Ask for a new one.';
    case 'too_many_circles':
      return TOO_MANY_CIRCLES;
    case 'invalid_input':
    case 'try_again':
      return message ?? fallback;
    default:
      return fallback;
  }
}

export const NAME_LIMITS = { circle: 80, person: 40 };

/** Tidied the way the server does. */
export const tidyName = (name: string) => name.trim().replace(/\s+/g, ' ');

/** Why a name can't be used, counted the way the server does, or null. */
export function findNameProblem(name: string, limit: number): string | null {
  const { length } = [...tidyName(name)];

  if (length === 0) return 'Enter a name.';

  return length > limit ? `Names can be at most ${limit} characters.` : null;
}
