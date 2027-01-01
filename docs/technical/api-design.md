# API design

## Authentication

Use Supabase auth for all interactive user-scoped endpoints. Frontend code may use client-safe Supabase values where appropriate; server-side code may use service-role credentials only in server-only modules.

## Public calendar endpoint

- `GET /api/calendar/[token]`
  - Public, no interactive auth.
  - The generated subscription URL should be presented to users as a calendar feed URL and may include an `.ics` suffix in the tokenized path when implemented.
  - Returns `200` with `Content-Type: text/calendar; charset=utf-8` for a valid token.
  - Returns `404` for an invalid token.
  - Returns one all-day `VEVENT` per watchlisted movie with a known `release_date`.
  - Aggregates movies from the token owner's personal watchlist plus every shared watchlist they can still access under the MVP rule documented in `docs/technical/calendar-feed-design.md`.
  - Also has a timed event for each movie plan whose picked time the token owner is going to; see Movie plans in the same document.
  - Deduplicates the same `tmdb_id` across included watchlists before event generation.

## Authenticated user endpoints

- `GET /api/watchlist` — returns the authenticated user's personal watchlist with joined movie metadata.
- `POST /api/watchlist` with `{ tmdb_id, watchlist_id? }` — adds a movie to the authenticated user's personal watchlist by default, or to a specific authorized personal/shared watchlist when `watchlist_id` is supplied. Duplicate adds remain a no-op only within the targeted watchlist.
- `GET /api/showtimes?tmdb_id=&zip=&date=` — cookie-session lookup of nearby showtimes for one movie. See `showtimes.md`.
- `GET` / `PUT` / `DELETE /api/home-zip` — cookie-session read, save and removal of the person's own home ZIP code. `POST /api/nearest-zip` with `{ latitude, longitude }` — the closest US ZIP code to a location, which is not kept. Bodies and answers are those of the `/api/v1` routes in `docs/api/v1-contract.md`.
- `GET` / `POST /api/seat-notes` and `PUT` / `DELETE /api/seat-notes/[noteId]` — cookie-session read, adding, change and removal of the person's own best seats (MOV-793). Bodies and answers are those of the `/api/v1` routes in `docs/api/v1-contract.md`.
- `GET /api/watchlist/import/match?title=&year=` — cookie-session lookup for one line of a pasted list. Returns `{ candidates, confidentId }`: up to five suggestions, and the `tmdbId` of the one that is clearly meant, or `null`. The confidence rule is `matchImportQuery` in `src/lib/watchlist/import.ts`. When the typed title gives no sure match it also tries looser searches (see `tmdb-integration.md`). It writes nothing; the import page saves each movie through `POST /api/watchlist`.
- `POST /api/watchlist/shared` with `{ name }` — creates a shared watchlist owned by the authenticated user and returns the new watchlist summary.
- `DELETE /api/watchlist/[id]?watchlist_id=` — removes one item from the explicitly targeted authorized watchlist, or from the authenticated user's personal watchlist when no target is provided. Deleting from one watchlist must not remove the same movie from any other watchlist.
- `PUT` / `DELETE /api/watchlist/[id]/watched?watchlist_id=` — marks one item's movie as watched or unwatched for the signed-in user, through a list they can open (their personal list when no target is given). Returns `{ id, watchedAt }`. Any access to the list is enough, because the mark is private and does not change the list. Marks belong to the person and the movie, so they apply on all of that person's lists. Marking twice keeps the first date. The calendar feed does not use marks. In `/api/v1`, the list summaries (`GET /api/v1/watchlists/summaries`) leave the caller's watched movies out of their to-watch counts.
- `PUT` / `DELETE /api/watchlist/[id]/place?watchlist_id=` and `POST` / `DELETE /api/watchlist/order?watchlist_id=` — change a list's own order. `PATCH /api/watchlist/order?watchlist_id=` sets whether only its owner can (MOV-734). `watchlist_id` is required, also for the personal list. `GET /api/watchlist/order?watchlist_id=` is only for the website: the list's `listOrder`, `ownOrder` and the items the caller hasn't watched. Other bodies and answers are those of the `/api/v1` routes in `docs/api/v1-contract.md`. Pages get the order from `getWatchlistDetail`, and sort by it with `sortByListOrder`.
- `PUT` / `DELETE /api/watchlist/[id]/own-place?watchlist_id=` and `POST` / `DELETE /api/watchlist/own-order?watchlist_id=` — the same for the signed-in person's own order of a shared list. `getWatchlistDetail` also gives that order and everyone's, for `sortByOwnOrder` and `sortByEveryonesOrder`, and `findOpeningOrder` says what the list opens on.
- `PATCH /api/watchlist/shared/[watchlistId]` with `{ name }` — cookie-session rename of a shared watchlist via `renameSharedWatchlist`. The owner and any accepted editor may call it; a pending invitee, a non-member, or a personal watchlist is refused with no mutation. The name is normalized exactly as at creation (trimmed, whitespace collapsed, non-blank, at most 80 characters). Concurrent renames are last-write-wins.
- `POST /api/watchlist/shared/[watchlistId]/invite` — owner-only creation or rotation. A caller-scoped database transaction locks the shared-list row, revokes the old link, and inserts a new link expiring seven days after issue. Failure rolls back both changes. Only the hash is persisted; the raw URL is returned once. `DELETE` on the same route revokes the current link through that transaction without creating a replacement. Concurrent owner calls serialize, and a unique partial index permits at most one unrevoked link per list. The bearer equivalent (`POST`/`DELETE /api/v1/watchlists/{watchlistId}/invite`, MOV-344) calls the same `createSharedWatchlistInviteLink` / `revokeSharedWatchlistInviteLink` domain operations and therefore the same atomic RPC; see `docs/api/v1-contract.md`.
- `POST /api/watchlist/invite/accept` with `{ token }` — an authenticated recipient accepts a valid secret link and gains editor membership. An existing owner or accepted member receives `joined: false`; a malformed, unknown, rotated, revoked, or expired link returns the same `404`. One database transaction (`accept_watchlist_invite`) rechecks the link and writes the membership under the rotation lock, so a revoked link can never add a member. The bearer equivalents (`POST /api/v1/invites/preview` and `POST /api/v1/invites/accept`, MOV-345) use the same domain operations; see `docs/api/v1-contract.md`.
- `DELETE /api/watchlist/shared/[watchlistId]/members/[membershipId]` — owner-only removal of one membership from that shared list via `removeSharedWatchlistMember`. The owner's own membership, other lists' membership ids, and non-owner callers fail with `403`/`404` without changing data.
- `DELETE /api/watchlist/shared/[watchlistId]/membership` — cookie-session editor self-leave via `leaveSharedWatchlist`. Success returns `{ left: true, watchlistId }` and the leaver loses detail, mutation, search-target, and calendar access on the next request. Owners, outsiders, and pending invitees get `403` and nothing changes; a removed editor can rejoin only with a still-valid invite. Member emails stay visible to the owner only.
- `DELETE /api/watchlist/shared/[watchlistId]` — owner-only permanent deletion of a shared watchlist via the shared-domain `deleteSharedWatchlist` operation. Relies on the `"owners can delete shared watchlists"` RLS policy (migration `20260924000000`) as a second enforcement layer behind the app-layer ownership check, so it cascades `watchlist_items`, `watchlist_memberships`, and `watchlist_invite_links` in one statement. A non-owner (including an accepted editor) or a personal-watchlist id fails with `403` and mutates nothing; a movie also saved to another accessible list is unaffected because only the deleted watchlist's own item rows disappear.
- `/watchlist` remains the authenticated overview entry point for personal plus shared watchlists.
- `/watchlist/[watchlistId]` is the authenticated detail route for any authorized watchlist. Unauthorized, stale, and missing watchlist ids should fail closed without leaking additional watchlist metadata. The owner and any accepted editor see a "Rename" control there; other members see the current name read-only.
- `/watchlist/invite/[token]` is the authenticated invitation preview/acceptance page; it shows minimal shared-list context before the recipient joins.
- The additive `v1` API's shared-list expansion, including rename, is documented in `docs/api/v1-contract.md`.

## Shared-list deletion: one domain operation, two transports

Permanent owner-only deletion of a shared list is a **shared-domain operation**, `deleteSharedWatchlist` in `src/lib/watchlist/shared.ts` (MOV-373). Both the web cookie-session route above and the native bearer route (`docs/api/v1-contract.md`) call it and map its errors, rather than owning any part of the authorization or cascade contract:

- Success removes the list, its items, its memberships, and its stored invite-token hashes together, and returns the deleted list's summary so a transport can confirm what it removed.
- An accepted editor, an outsider, and any attempt aimed at a personal list all raise `WatchlistAccessError` → `403` with the fixed message `Watchlist access denied.` — no name, member, or item metadata.
- An unknown, already-deleted, or database-filtered target raises `WatchlistNotFoundError` → `404` with `Watchlist not found.` That is also the documented response to a **repeated** delete of the same list.
- `handleDomainError` in `src/lib/api/response.ts` already produces those statuses, so a transport needs no bespoke error mapping.

Former members lose access as a consequence of the cascade, and private calendar feeds reflect it on their next request — see `docs/technical/calendar-feed-design.md`.

## Server-only/protected endpoints

- `GET /api/cron/refresh-releases` — protected Vercel Cron entrypoint for scheduled release-date refresh. It must be callable only by the configured scheduler or trusted server-side process.
- `GET /api/cron/refresh-theaters` — protected Vercel Cron entrypoint that checks twice a week which movies are playing in US theaters, and in the areas around home ZIP codes. See `docs/technical/showtimes.md`.
- `POST /api/cron/refresh-releases` — protected fallback entrypoint for trusted server-side callers that need to trigger the same refresh path outside Vercel Cron.

Both refresh entrypoints skip database writes when title, release date, poster path, and overview match the stored movie. Their responses retain `trackedMovies`, `refreshedMovies` (all successfully processed movies, including unchanged ones), and `failedMovies`, and add `changedMovies`, `unchangedMovies`, and `releaseDateChanges`. Changed counts include newly inserted movies; the date-change list contains only successfully saved changes to existing rows, as `{ tmdbId, from, to }` with nullable dates, capped at 100 entries. Counts still cover the entire run when the list is capped. Per-movie failures return the same summary with HTTP 502; authentication and environment-error behavior are unchanged.

The refresh pipeline processes up to five movies concurrently, with each slot covering both TMDb fetching and database persistence. Internal callers can override this with a positive integer `concurrency` argument to `runRefreshPipeline`; no environment variable is needed. Failure ids and the capped date-change report retain tracked-id order regardless of completion order. A TMDb environment error stops scheduling new movies, waits for already-started work to settle, and then propagates.

## TMDb proxy endpoints

- `GET /api/movies/search?q=` — server-side TMDb search proxy.
- `GET /api/movies/{tmdbId}` — `{ movie }` with a movie's details, cast and directors, as the public movie page shows them. Public, and says nothing about anyone's lists.
- Keep all TMDb-facing code server-only.

## Error handling

- Use standard HTTP status codes: `400`, `401`, `403`, `404`, and `500`.
- Calendar feed returns `404` for unknown tokens to avoid leaking token existence details via authorization differences.
- API errors must not include secrets, raw service-role keys, TMDb keys, raw invite tokens, or private calendar tokens.
