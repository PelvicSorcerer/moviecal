# v1 mobile API contract

Status: additive, stable. Introduced in issue #211.

The `v1` surface is a thin, versioned API for native/mobile clients. It is **additive**: the existing unversioned routes under `/api/watchlist` (cookie-session, browser) are unchanged and remain the surface for the web app. During the compatibility period both surfaces coexist; the web app continues to use the cookie-based routes and mobile clients use `v1`.

## Authentication

- **Scheme:** `Authorization: Bearer <access-token>` only. The `v1` routes never read cookies.
- The bearer token is a Supabase access token (JWT). It is validated on every request; an invalid, expired, or missing token yields `401`.
- **No silent refresh.** Bearer tokens have a shorter lifetime than cookie sessions. When a token is expired the API returns `401` and the mobile client is responsible for refreshing and retrying. The server never extends or refreshes the supplied token.
- **Authorization depends on the operation.** The personal-watchlist route uses a user-scoped client to validate identity and call `ensure_personal_watchlist_for_user` — which, since MOV-330, refuses any target other than the caller's own id unless `auth.uid()` is null (the server-only path) — then uses a server-only service-role client for watchlist, item, movie, and membership data access. Its domain operations check the authenticated actor's access through `getWatchlistAccess`; those service-role queries do not rely on RLS for isolation. Direct authenticated database calls remain subject to RLS. The service-role key is never sent to a client.
- Calendar-token `GET` and `POST` use the user-scoped, RLS-enforced client for their interactive token reads and writes. The repository also receives a server-only service-role client, but those operations do not use it for the caller's token access.
- Movie search requires a valid bearer token but does not read user-owned data.
- Tokens are never logged or echoed in responses.

## Error shape

All errors use `{ "error": string }` with an appropriate HTTP status:

| Status | Meaning |
|---|---|
| `400` | Invalid request body, pagination limit/cursor (`WatchlistInputError`), or missing/empty search query `q`. |
| `401` | Missing, malformed, expired, or otherwise invalid bearer token — `{ "error": "Unauthorized." }`. |
| `403` | Access denied by domain/RLS (`WatchlistAccessError`). With `"code": "only_owner_can_change"`, the list's owner keeps changes to its order to themselves. |
| `404` | Item or watchlist not found (`WatchlistNotFoundError`). |
| `409` | The order changed, so the movie to go after has no place now (`WatchlistOrderChangedError`), or a seat note can't be added (see Best seats). |
| `500` | Unexpected/data error. |
| `503` | TMDb not configured (write paths that fetch movie metadata, and the movie search path), or TMDb limiting requests. |

A `503` with `"code": "rate_limited"` means TMDb refused because the server asked too often just now. Any route that looks up a movie can answer it. Say so, and suggest waiting a minute. A `503` without that code is an ordinary failure.

## Endpoints

### Watchlist

Base path: `/api/v1/watchlist`. The singular path remains the authenticated user's **personal** item API. The plural read endpoints below additionally expose authorized personal and shared lists. Shared-list create and rename are published below; other shared mutations remain on the cookie-session web surface.

### `GET /api/v1/watchlist`

Returns the authenticated user's personal watchlist items.

- Request body: none.
- Successful reads include a strong `ETag` (quoted SHA-256 of the exact JSON body) and `Cache-Control: private, no-cache`. Identical bodies produce the same validator; any item or response metadata change changes it. This singular endpoint remains unpaginated; the validator covers the entire response.
- Send `If-None-Match` to revalidate a stored response. A matching tag (including a weak `W/` tag or any matching tag in a comma-separated list), or `*`, returns `304 Not Modified` with the same `ETag` and cache header and no body. A non-match returns the full `200` JSON body.
- Bearer authentication and the personal-list read run before conditional evaluation. Missing/invalid tokens still return `401` even with `If-None-Match: *`; errors (`400`, `401`, `5xx`, etc.) never include an ETag. These headers apply only to this successful personal `GET`, not mutations or plural watchlist routes.
- Response `200`:

  ```json
  {
    "items": [
      {
        "id": "watchlist-item-1",
        "addedAt": "2026-06-13T05:00:00.000Z",
        "movie": {
          "id": 42,
          "tmdbId": 603,
          "title": "The Matrix",
          "releaseDate": "1999-03-31",
          "showtimesDates": { "from": "1999-03-01", "until": "1999-06-29" },
          "theaterStatus": "left",
          "nearHome": { "status": "unknown", "checkedOn": null },
          "posterPath": "/matrix.jpg",
          "overview": "A hacker discovers the truth."
        }
      }
    ]
  }
  ```

### `POST /api/v1/watchlist`

Adds a movie to the personal watchlist.

- Request body: `{ "tmdbId": number }`.
- Response `201`: `{ "item": WatchlistItem }` (same shape as an element of `items` above).
- `400` if `tmdbId` is missing or not a number.
- **Idempotent-looking for a duplicate `tmdbId`:** re-adding a movie already on the caller's personal watchlist still returns `201` with the existing item, not an error (`addWatchlistItem` in `src/lib/watchlist/items.ts` falls back to the pre-existing row on a unique-constraint conflict). Clients cannot distinguish a fresh insert from a duplicate from this response alone and should not try to.

### `DELETE /api/v1/watchlist`

Removes a movie from the personal watchlist.

- Request body: `{ "watchlistItemId": string }`.
- Response `204`: no body.
- `400` if `watchlistItemId` is missing or not a non-empty string.
- `404` if the item does not exist in the caller's personal watchlist.

### Shared and personal list reads

`GET /api/v1/watchlists` returns `{ watchlists: WatchlistView[], page: Page }`.
`GET /api/v1/watchlists/{id}` returns `{ watchlist: WatchlistView, items: WatchlistItem[], page: Page, listOrder: ListOrder, ownOrder: ListOrder, everyonesOrder: EveryonesOrder | null }`. `listOrder`, and each item's `listPlace`, are under [The list's own order](#the-lists-own-order). The rest is under [My order and everyone's order](#my-order-and-everyones-order).
Neither endpoint accepts a body.

- `WatchlistView`: `{ id: string, kind: "personal" | "shared", name: string, ownerUserId: string, role: "owner" | "editor", canEdit: boolean }`.
- `Page`: `{ limit: number, nextCursor: string | null }`.
- Item and movie shapes match the personal API above. List/item IDs are stable database IDs; movie `id` is the database integer and `tmdbId` is TMDb identity. Shared read `addedAt` is UTC ISO-8601 with `Z`; release dates remain `YYYY-MM-DD` or `null`. The singular personal API preserves its existing stored timestamp spelling. A movie also carries `imdbId` (for example `"tt0133093"`) when its stored details have one; the field is absent otherwise, on every endpoint that returns items. `showtimesDates` holds the first and last day the movie may have showtimes, and is absent when it has none to expect (see [Showtimes](#showtimes)). `theaterStatus` is always present: `playing`, `upcoming`, `left` or `unknown`. So is `nearHome` (see [Near home](#near-home)).
- Optional `limit` defaults to 50 (absent/blank) and accepts integers 1–100. Optional `cursor` is an opaque canonical base64url encoding of the last returned row ID. Send `nextCursor` unchanged for the next page; `null` ends pagination.
- Lists are ordered personal first, then ascending list ID. Items are newest `addedAt` first, then ascending item ID for ties. Pagination applies to the currently authorized collection, not a frozen snapshot: concurrent additions may require restarting; deleted/revoked cursor rows produce `400` with `{ "error": "Invalid pagination cursor." }`.
- Owner and accepted editor see shared lists; pending invitees and outsiders do not. Detail returns identical `404` `{ "error": "Watchlist not found." }` for forbidden and nonexistent lists. Invalid bearer returns `401` before repository construction. Pagination errors return `400`; unexpected errors return `500`, always using the common error shape.

**Authorization boundary:** Both transports call the same actor-scoped `listUserWatchlists` / `getWatchlistDetail` domain rules. List summaries use caller-scoped RLS queries (ownership or accepted membership). Detail validates access through `getWatchlistAccess` before reading items with the server-only service-role client. That path relies on domain authorization, not RLS. Service-role construction occurs only after bearer validation; no cookie fallback, token refresh, or token logging is introduced. Direct authenticated database clients remain RLS-enforced. The service-role key never reaches clients.

### List counts and saved movies

Bearer-only reads of what the website works out on the server. They are separate from `GET /api/v1/watchlists`, so the list index still loads when one of them fails. Both cover every list the caller can open (the personal list, and shared lists as owner or accepted editor), are not paginated, and accept no body or parameters.

`GET /api/v1/watchlists/summaries` returns:

```json
{
  "summaries": {
    "<watchlistId>": {
      "movieCount": 3,
      "toWatchCount": 2,
      "upcomingReleases": [{ "releaseDate": "2026-12-31", "title": "Example" }]
    }
  }
}
```

- Every accessible list has an entry, including empty ones (`0`, `0`, `[]`).
- `toWatchCount` leaves out movies the caller has marked watched. Another member's marks never count.
- `upcomingReleases` holds up to three unwatched release dates in ascending order, one title per date, starting from the day before today's UTC date. The client shows the first entry whose `releaseDate` is on or after its own local date, if any.
- `summaries` is a fixed path segment, never read as a `{watchlistId}`.

`GET /api/v1/movies/saved` returns `{ savedMovies: { [tmdbId]: { [watchlistId]: itemId } } }`. A movie on no accessible list is absent, and a caller with no movies gets `{ "savedMovies": {} }`. `itemId` is the ID that `DELETE /api/v1/watchlists/{watchlistId}/items/{itemId}` takes.

Both: `401` for a missing or invalid bearer, before any list is read; unexpected errors return `500`.

### Target-scoped item add and remove

Bearer-only, for any list the caller may edit (personal, or shared as owner or accepted editor). Both use the same `addWatchlistItem` / `removeWatchlistItem` domain rules and TMDb movie validation as the web `/api/watchlist` routes.

`POST /api/v1/watchlists/{watchlistId}/items` with body `{ "tmdbId": number }`.

- `201` `{ "created": true, "item": WatchlistItem, "watchlist": WatchlistView }` for a new item.
- `200` `{ "created": false, "item": WatchlistItem, "watchlist": WatchlistView }` when the movie is already on the list. The response carries the existing item; no second item is ever created, so a client may safely retry a timed-out add or race another editor adding the same movie.
- `400` for a missing/non-integer/non-positive `tmdbId` or invalid JSON; TMDb failures pass through their status (e.g. `404` unknown movie) and `503` when TMDb is unconfigured.

`DELETE /api/v1/watchlists/{watchlistId}/items/{itemId}`

- `204` no body when the item was removed.
- `404` `{ "error": "Watchlist item not found." }` if the item is not on that list. A retry of a successful remove therefore returns `404`; clients should treat that as "already removed".

Both: `401` for a missing/invalid bearer. A pending invitee, outsider, or user who lost access gets the same `404` `{ "error": "Watchlist not found." }` as for an unknown list, and nothing is changed. The singular personal `/api/v1/watchlist` and `/api/v1/movies/search` paths are unchanged.

### Watched marks

A watched mark is private to one person. It belongs to the movie, so it shows on every list of theirs that has that movie.

In `GET /api/v1/watchlists/{id}`, every item also carries `watchedAt`: when the caller watched the movie, as UTC ISO-8601 with `Z`, or `null`. Another member's marks never appear. Other responses that return items do not carry the field.

`PUT /api/v1/watchlists/{watchlistId}/items/{itemId}/watched` marks the item's movie as watched. `DELETE` on the same path clears the mark. Neither takes a body.

- `200` `{ "id": itemId, "watchedAt": string | null }`. `id` is the item ID; `watchedAt` is `null` after `DELETE`.
- Marking twice keeps the first time. Unmarking twice succeeds, so both are safe to retry.
- Any access to the list is enough; edit access is not needed.
- `401` for a missing or invalid bearer. A pending invitee or outsider gets the same `404` `{ "error": "Watchlist not found." }` as for an unknown list. An item that is not on that list is `404` `{ "error": "Watchlist item not found." }`.

### The list's own order

People can put a list in an order of their own (MOV-707). A shared list has one such order, the same for everyone on it. Only movies someone placed have a place, and the rest are "not placed yet".

`GET /api/v1/watchlists/{id}` also has:

- `listOrder`: `{ "arranged": boolean, "canChange": boolean, "onlyOwnerCanChange": boolean }`. `arranged` says whether any movie on the list has a place, also one on another page. `canChange` says whether the caller may use the first four endpoints below. Go by it, not by `canEdit`: they differ once the owner chose "only me". `onlyOwnerCanChange` is that choice (MOV-734). It is `false` until the owner changes it, and always `false` on a list that isn't shared. Everyone on the list gets it, so that a client can say why `canChange` is `false`. Show the setting only to the owner of a shared list.
- on every item, `listPlace`: `null`, or `{ "position": number, "placedAt": string, "roughly": boolean }`. `placedAt` is when someone last placed the movie, as UTC ISO-8601 with `Z`; being shifted by another movie's move doesn't count. `roughly` marks a close call.

The items still come newest first, page by page. To show the order, read every page, then sort: movies with a place by `position`, lowest first, then the rest by `addedAt`, oldest first, and ties by `id`. `position` is only for comparing. It has gaps, and it changes when other movies move, so don't show it or keep it after a change. If someone moves a movie while the pages are being read, two items can have the same `position`; the next read puts that right. Other responses that return items carry neither field.

| Request | Body | Answer |
|---|---|---|
| `PUT /api/v1/watchlists/{watchlistId}/items/{itemId}/place` | `{ "afterItemId": string \| null, "roughly"?: boolean }` | `204`. The movie is right after that one, or at the top for `null`. No other movie gets a place. |
| `DELETE /api/v1/watchlists/{watchlistId}/items/{itemId}/place` | none | `204`. The movie is back to not placed. |
| `POST /api/v1/watchlists/{watchlistId}/order` | `{ "itemIds": string[] }` | `200` `{ "placedCount": number }`. The movies come after the last placed one, in the order given. |
| `DELETE /api/v1/watchlists/{watchlistId}/order` | none | `204`. No movie has a place, for everyone on the list. |
| `PATCH /api/v1/watchlists/{watchlistId}/order` | `{ "onlyOwnerCanChange": boolean }` | `204`. For the owner of a shared list: whether only they can use the other four, or everyone who can edit the list. |

- `afterItemId` must be sent, also when it is `null`. Leaving `roughly` out means `false`, and clears an earlier `true`.
- `itemIds` holds at most 1,000 ids. Repeats, ids that aren't on the list and movies that already have a place are skipped, and don't count in `placedCount`. No movie is ever lost or taken out of its place.
- All five are safe to repeat. The latest move wins, and moves of different movies don't undo each other. Send one person's moves one at a time, in order.
- The owner's choice never changes the order. It affects neither people's own orders nor adding and removing movies, and a new owner gets it as it stands.
- `400` for a body that breaks these rules, an entry that isn't an id, or a movie placed after itself, and `{ "error": "Only a shared list has this choice." }` for `PATCH` on a personal list. Nothing changes.
- `401` for a missing or invalid bearer.
- `403` with `"code": "only_owner_can_change"` for a move, an arrangement or a clear by someone else on the list when only the owner can. Say so, and read the list again.
- `403` `{ "error": "Watchlist access denied." }`, without a code, for `PATCH` by someone on the list who isn't its owner, and for someone who can't change the order for another reason.
- `404` `{ "error": "Watchlist not found." }` for an unknown list, a pending invitee or an outsider, and `{ "error": "Watchlist item not found." }` when `itemId` isn't on the list.
- `409` with `"code": "after_item_not_placed"` when the movie to go after was removed or lost its place. Read the list again.

The website's own routes do the same with its session cookie: `PUT` and `DELETE /api/watchlist/{itemId}/place?watchlist_id=`, and `POST`, `DELETE` and `PATCH /api/watchlist/order?watchlist_id=`.

### My order and everyone's order

On a shared list, each person can also keep an order that only they see, and the server works out everyone's order from those (MOV-729). None of these orders changes another.

`GET /api/v1/watchlists/{id}` also has:

- `ownOrder`: `{ "arranged": boolean, "canChange": boolean }`, the caller's. `arranged` says whether they have placed any movie on the list. `canChange` is `true` on a shared list and `false` on any other, where the four endpoints below refuse.
- `everyonesOrder`: `null`, or `{ "orderCount": number, "peopleCount": number }`, as in "Made from 2 of 3 people's orders". It is `null` for a list that isn't shared, and while fewer than two people have placed a movie. It can also be `null` for a while when someone who has an order is no longer accepted on the list.
- on every item, `ownPlace`: `null`, or the same fields as `listPlace`, about the caller's own order.
- on every item, `everyonesPlace`: `null`, or the movie's place in everyone's order, counted from 1. `null` means that nobody placed it, or that there is no such order.

As with `listOrder`, `ownOrder` and `everyonesOrder` are about the whole list on every page. Show either order the way the list's own is shown: read every page, sort by `ownPlace.position` or `everyonesPlace`, lowest first, then the rest by `addedAt`, oldest first, and ties by `id`. Everyone's order counts movies the caller has watched, so hide those after sorting, and don't show the number.

A list opens on its own order when `listOrder.arranged`, then on the caller's when `ownOrder.arranged`, then on soonest first. It never opens on everyone's.

| Request | Body | Answer |
|---|---|---|
| `PUT /api/v1/watchlists/{watchlistId}/items/{itemId}/own-place` | `{ "afterItemId": string \| null, "roughly"?: boolean }` | `204` |
| `DELETE /api/v1/watchlists/{watchlistId}/items/{itemId}/own-place` | none | `204` |
| `POST /api/v1/watchlists/{watchlistId}/own-order` | `{ "itemIds": string[] }` | `200` `{ "placedCount": number }` |
| `DELETE /api/v1/watchlists/{watchlistId}/own-order` | none | `204` |

They work like the four for the list's own order, with the same bodies, rules and refusals, but only in the caller's own order. The movie to go after must have a place in that order, or the answer is the same `409`. Everyone on a shared list may use them, whatever its owner chose for the list order. For a list that isn't shared they answer `403` to its owner.

No answer holds another person's places or says who has made an order. With two people on a list, everyone's order can often be used to guess the other's, which is accepted.

The website's own routes are `PUT` and `DELETE /api/watchlist/{itemId}/own-place?watchlist_id=`, and `POST` and `DELETE /api/watchlist/own-order?watchlist_id=`.

### `DELETE /api/v1/watchlists/{id}`

Permanently deletes a shared watchlist the caller owns, with its items, memberships, and invite links. There is no undo. It calls the same `deleteSharedWatchlist` domain operation as the web surface, so authorization and cascade behavior are identical.

- Request body: none.
- Response `204`: no body.
- `401` `{ "error": "Unauthorized." }` for a missing or invalid bearer token; nothing is read or written.
- `403` `{ "error": "Watchlist access denied." }` for an accepted editor, pending invitee, outsider, or any personal list (personal lists are never deletable). The message carries no list metadata and nothing changes.
- `404` `{ "error": "Watchlist not found." }` for an unknown id, or a repeat delete of an already-deleted list.
- Former members lose access on their next request: the list disappears from `GET /api/v1/watchlists`, its detail returns `404`, and events sourced only from that list leave their private calendar feed. A movie also on another accessible list stays in the feed.

### Shared member management

Bearer-only, actor-scoped to the shared-domain operations the web routes use (`listSharedWatchlistMemberProfiles`, `removeSharedWatchlistMember`, `leaveSharedWatchlist`).

- `GET /api/v1/watchlists/{id}/members` (owner only) returns `{ members: { id, userId, role, email, acceptedAt }[] }`, owner first. The owner row's `id` is the synthetic `owner:{userId}`, never the real membership id. Pending invitees appear with `acceptedAt: null`.
- `DELETE /api/v1/watchlists/{id}/members/{membershipId}` (owner only) removes an editor or pending invitee and returns `{ deleted: true, membershipId }`. Unknown or other-list membership IDs, including the synthetic owner ID, return `404` `Watchlist member not found.`; the real owner membership returns `403`.
- `DELETE /api/v1/watchlists/{id}/membership` (accepted editor) removes the caller's own membership and returns `{ left: true, watchlistId }`. The owner cannot leave (`403`).
- An accepted editor attempting an owner-only action gets `403` and no member emails. Outsiders and pending invitees get the same `404` `Watchlist not found.` as an unknown list, and nothing changes. Invalid bearer returns `401` before repository construction.
- Access and calendar contribution end on the next request after removal or leave. Emails are returned only by the owner-only listing.

### Choosing a movie together on a shared list

Bearer-only (MOV-715), for accepted members of a shared list. The database's rules are in `docs/technical/data-model.md`. All paths start with `/api/v1/watchlists/{id}`.

| Request | Body | Answer |
| --- | --- | --- |
| `GET /people` | | `200` `{ people: Person[] }`: everyone who can be asked to a vote, longest on the list first |
| `PUT /people/me` | `{ name }` | `200` `{ people }`; sets the caller's own name on this list, 1 to 40 characters |
| `POST /one-phone-vote` | `{ memberIds, offered?, place?, zip?, date? }` | `200` `{ movies: OfferedMovie[] }`, and `credits` for a theater; saves nothing |
| `GET /pick` | | `200` `{ pick: Pick \| null }`: tonight's pick |
| `PUT /pick` | `{ tmdbId }` | `200` `{ pick }`; any movie on the list, by any member |

- A `Person` is `{ "id": string, "name": string | null, "isYou": boolean }`. `id` is a membership id, the only id used for people here. `name` is `null` until they choose one. Nothing holds an email address or an account ID.
- An `OfferedMovie` is:

  ```json
  {
    "movie": {
      "id": 12, "tmdbId": 603, "title": "The Matrix", "releaseDate": "1999-03-31",
      "posterPath": "/matrix.jpg", "overview": "A hacker discovers the truth."
    },
    "runtimeMinutes": 136,
    "genres": ["Action", "Science Fiction"],
    "place": null
  }
  ```

  `movie` is as in the list reads. `runtimeMinutes` is `null` and `genres` is `[]` when unknown. `place` is where the movie is in an order people made for the list: `{ "order": "list" | "everyone", "position": 1 }`, or `null` when the list has no order or nobody placed the movie in it. `position` counts from 1 over the whole list, also movies that aren't offered, so it can skip numbers. Show it when it is there. Every movie in one answer has its place in the same order, and nobody's own order is ever used by itself or sent.
- A `Pick` is `{ movie, pickedAt, pickedBy }`. `pickedBy` is a membership id, or `null` once that person has left. A later pick replaces it. It is over after 12 hours.
- **Which movies.** Up to eight at a time, watched by none of the people voting. For a vote at home they are out and can be watched at home in the US. For one at a theater they still play tonight (below). They come in everyone's order when the list has one, which covers everyone on the list and not only those voting, else in the list's own order, else the longest on the list first. In either order, movies nobody placed come last, the longest on the list first. 
- **At home** (MOV-776). The server asks TMDb about each movie when it chooses them, for a new vote, one phone and more movies alike. So a movie can be offered with any `theaterStatus`, also `playing`:

  | What TMDb says about the US | Offered |
  | --- | --- |
  | It can be streamed, rented or watched free, or its first digital, disc or TV release has passed | yes, also while in theaters |
  | It is only for sale | once it has been out for a year; before that it may be a preorder |
  | None of these | no |
  | No answer within about four seconds, or an error | with `theaterStatus` `left`, and with `unknown` when today is outside its `showtimesDates` or it has none |

  Where movies can be watched comes from JustWatch, through TMDb, which requires a visible credit. Show "Where movies can be watched at home comes from JustWatch." in the client; no answer carries it. The website has it in its footer.
- **At a theater** (MOV-778). `place` is `"home"` or `"theater"`, and home when it is left out. For a theater also send `zip`, five digits that the person confirmed, and `date`, their own calendar day as `YYYY-MM-DD`. The server never fills in a ZIP code, such as the one saved as home. For home, both are ignored.
  - Only movies with a showing still to come that day are offered, also ones that aren't released yet: by TMDb id, at a theater within 30 miles, and starting in 15 minutes or later. The rules are in `docs/technical/showtimes.md`. There can be fewer than eight.
  - Each `OfferedMovie` then also has `showings`, soonest first and never empty:

    ```json
    {
      "startsAt": "2026-12-30T19:30", "startsAtMoment": "2026-12-31T01:30:00.000Z",
      "theaterName": "Malco Towne Cinema Grill", "city": "Rogers", "distanceMiles": 5.2,
      "format": "IMAX", "bookingUrl": "https://go.api-cinema.com/c/malco", "source": "api-cinema"
    }
    ```

    `startsAt` is the theater's own clock, to show. `startsAtMoment` is the exact moment, to decide by. `city`, `distanceMiles`, `format` and `bookingUrl` can be `null`. At most 100 a movie, of the nearest theaters. In a vote on several phones, anyone on the list can have sent the words and the link, so show the words as plain text.
  - Show every entry of `credits`, `{ "name", "url" }`, wherever showings are shown.
  - The search can take a while, because lookups run one after the other: allow a minute. If the request is cut off, sending it again is safe, and for a vote on several phones opens the one that was started.
  - A search that has to ask the showtimes services counts, and each person has five a day (UTC). Answers the server already keeps don't count.
- **One phone.** People pass one phone around, and their answers are never sent. `memberIds` are the others who are watching, at least one; the caller always counts too. For eight more, send the `tmdbId`s shown so far in `offered`. The client ranks the movies: those nobody turned down, then the most yes, then the order offered. At a theater, it also leaves out a movie once its last `startsAtMoment` has passed.
- Every request is safe to send again.

Refusals carry a `code` beside `error`:

| Status | `code` | When |
| --- | --- | --- |
| `400` | `invalid_input` | A missing or bad field, or nobody else asked |
| `404` | `list_not_found` | No such list, a personal one, or not the caller's to see: the same answer for all |
| `404` | `member_not_found` | Someone asked isn't on the list. Read the people again |
| `404` | `movie_not_found` | The picked movie isn't on the list |
| `409` | `no_movies` | No movie on the list can be offered, or none is left |
| `409` | `movie_ran_out` | Picking a movie whose last showing in the open theater vote has started |
| `503` | `try_again` | Someone or something was leaving the list at that moment; nothing changed |

For a theater, on `POST /one-phone-vote`, `POST /vote` and `POST /vote/{voteId}/more`. None of them starts a vote or adds a movie, and every `error` can be shown as it is:

| Status | `code` | When |
| --- | --- | --- |
| `400` | `unknown_zip` | Five digits that aren't a ZIP code we know |
| `409` | `nothing_playing` | Certain: no movie that could be offered still plays that day near that ZIP code |
| `429` | `too_many_lookups` | The person has made their five searches today. With `resetsAt` |
| `503` | `showtimes_limit_reached` | The week's lookups, shared by everyone, are used up. With `resetsAt` |
| `503` | `showtimes_busy` | Too many searches at once; it answers again within minutes |
| `503` | `showtimes_unavailable` | Showtimes can't be checked right now |

`resetsAt`, beside `code`, is when trying again can help, as an ISO 8601 moment in UTC. Show it in the person's own time zone.

`401` and `500` are as everywhere, without a `code`.

### Tonight's vote on a shared list

Bearer-only (MOV-745), for accepted members of a shared list. People each say yes, fine or no to a few movies, and see the totals once everyone has finished. It uses the names, movies and refusals of the section above. All paths start with `/api/v1/watchlists/{id}`.

| Request | Body | Answer |
| --- | --- | --- |
| `GET /vote` | | `200` `{ vote: Vote \| null }`: `null` when none is open |
| `POST /vote` | `{ memberIds, place?, zip?, date? }` | `201` `{ started: true, vote }`, or `200` `{ started: false, vote }` with the vote that was already open, whoever was asked this time |
| `PUT /vote/{voteId}/answers` | `{ answers: { "<tmdbId>": "yes" \| "fine" \| "no" } }` | `200` `{ vote }` |
| `PUT /vote/{voteId}/finish` | | `200` `{ vote }` |
| `POST /vote/{voteId}/more` | | `200` `{ added, vote }` |
| `DELETE /vote/{voteId}` | | `204`; ends it for everyone and deletes the answers, also `204` when it is over already |

A `Vote` is what the caller sees of it:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "startedAt": "2026-12-29T01:00:00.000Z",
  "place": "home",
  "youAreInIt": true,
  "everyoneFinished": true,
  "people": [{ "id": "membership-id", "name": "Ana", "isYou": true, "finished": true }],
  "movies": [
    {
      "movie": {
        "id": 12, "tmdbId": 603, "title": "The Matrix", "releaseDate": "1999-03-31",
        "posterPath": "/matrix.jpg", "overview": "A hacker discovers the truth."
      },
      "runtimeMinutes": 136,
      "genres": ["Action", "Science Fiction"],
      "place": null,
      "yourAnswer": "yes"
    }
  ],
  "result": {
    "nothingSuitsEveryone": false,
    "movies": [{ "tmdbId": 603, "yes": 2, "fine": 0, "no": 0 }]
  }
}
```

- `people` are `Person`s with `finished`, and `movies` are `OfferedMovie`s with `yourAnswer`, up to eight at a time, chosen as above.
- `movies` comes in the order offered. Changing an order during a vote changes neither the movies nor how they come: only `place`, which is where a movie is now, and what "more" adds next. Voting never changes an order.
- `yourAnswer` is `null` until the caller answers, so a client can go on where the person stopped. A movie taken off the list disappears from the vote.
- `result` is `null` until everyone has finished. Its movies come best first: those nobody turned down, then the most yes, then the order offered. `nothingSuitsEveryone` means someone turned down each of them. No answer ever says who said what.
- Someone on the list who wasn't asked gets `youAreInIt: false`, `movies: []` and `result: null`.
- A vote is over, and reads as `null`, 12 hours after it started, when someone in it ends it, or with fewer than two people left. Starting a vote ends the last pick, and ending one leaves it.
- **Starting.** `memberIds` are the others who are watching, at least one. The caller is always in it. `place`, `zip` and `date` are as for one phone. They hold for the whole vote, and are ignored when a vote is already open.
- **At a theater** (MOV-778). `place` is `"theater"`, each movie has its `showings` that are still ahead, and the vote also has, for the people asked:

  | Field | |
  | --- | --- |
  | `zip` | The ZIP code it is near. Everyone asked sees it, so say so before starting |
  | `date` | The starter's day |
  | `ranOut` | How many movies had their last showing start |
  | `credits` | As for one phone |

  - A movie whose last showing has started has run out. It is gone from `movies` and `result`, isn't needed to finish, and can't be picked. The server decides that at each read, so read again, or go by `startsAtMoment`.
  - Once every movie has run out the vote still reads, with `movies: []`, for the people asked. For anyone else on the list it reads as `null`, as if none were open. Starting another one replaces it.
  - Someone who wasn't asked gets `place` and none of the rest.
  - "More" looks again near the same ZIP code on the same day, and never brings back a movie that ran out.
- **Answering.** Send one answer or several. Movies not named keep theirs, and ones not in the vote are skipped. An answer can change until everyone has finished.
- **More.** Offers the next movies to the same people, once everyone has finished, and opens the vote again for all of them. Earlier answers stay and no movie comes twice. Before that, `added` is `false` and nothing changes, so two people who ask at once get one set.
- Every request is safe to send again. To follow a vote, read `GET /vote` again while the screen is open.

Besides the refusals above:

| Status | `code` | When |
| --- | --- | --- |
| `403` | `not_in_vote` | Answering, finishing, adding to or ending a vote without having been asked |
| `409` | `name_required` | Starting or answering before choosing a name |
| `409` | `no_movies` | No movie on the list can be offered, or none is left |
| `409` | `vote_over` | The vote is over, or another one has replaced it. Read `GET /vote` again |
| `409` | `answers_closed` | Changing an answer after everyone has finished |
| `409` | `answers_missing` | Finishing before answering every movie |

### Shared invite link management

Bearer-only, owner-only (MOV-344). Calls the same shared-domain operations as the cookie-session `/api/watchlist/shared/[watchlistId]/invite` route — `createSharedWatchlistInviteLink` and `revokeSharedWatchlistInviteLink` — which in turn call the transaction-safe `rotate_watchlist_invite_link` RPC (MOV-331). At most one live seven-day link exists per shared list at any time; a failed rotation rolls back and leaves the previous link exactly as it was, never stranded half-revoked.

- `POST /api/v1/watchlists/{id}/invite` (owner only) generates a new invite link, atomically replacing any link already live for that list. Response `201`:

  ```json
  {
    "inviteUrl": "https://moviecal.example/watchlist/invite/AbC123...",
    "watchlist": { "id": "...", "kind": "shared", "name": "...", "ownerUserId": "...", "canEdit": true }
  }
  ```

  The raw token is embedded in `inviteUrl` and returned **only in this response** — it is hashed before it is persisted, is never logged, and cannot be re-read from `v1` afterward. Calling this again (an explicit "rotate") immediately invalidates the previous `inviteUrl`; that old token stops resolving.
- `DELETE /api/v1/watchlists/{id}/invite` (owner only) revokes the live link, leaving no replacement. Response `200`: `{ "revoked": true }`. Idempotent: calling it again when there is nothing live still returns `200` `{ "revoked": true }`.
- An accepted editor attempting either operation gets `403` and nothing changes. Outsiders and pending invitees get the same `404` `Watchlist not found.` as an unknown list. Invalid bearer returns `401` before repository construction, for both endpoints.
- A recipient opens the link on the website or in the app, regardless of which transport generated the URL. The app uses the two endpoints below.

### Joining from an invite link

Bearer-only, for any signed-in user who holds the link (MOV-345). Both endpoints take the same body, where `token` is the last path segment of `inviteUrl`:

```json
{ "token": "AbC123..." }
```

The token is a secret. Send it only in the body, never in a path or query string, and do not log or store it. The server never logs it, and neither endpoint returns it.

- `POST /api/v1/invites/preview` shows what the caller would join. It changes nothing. Response `200`:

  ```json
  { "watchlist": { "name": "Friday movie night" }, "alreadyJoined": false, "addsToCalendar": true }
  ```

  `alreadyJoined` is `true` for the owner and accepted members. `addsToCalendar` is `true` when joining would add the list's movies to the caller's calendar feed, which is whenever they have not joined yet. The preview carries no list id, owner, member, email, or movie.
- `POST /api/v1/invites/accept` joins the caller as an editor. Call it only after the user chooses to join. Response `200`:

  ```json
  {
    "joined": true,
    "watchlist": { "id": "...", "kind": "shared", "name": "...", "ownerUserId": "...", "canEdit": true }
  }
  ```

  Safe to repeat: the owner or an accepted member gets `joined: false` and nothing changes. It calls the same `acceptWatchlistInvite` operation, and so the same `accept_watchlist_invite` transaction (MOV-332), as the cookie-session `/api/watchlist/invite/accept` route. A link revoked or replaced after the preview can no longer add anyone.
- Both: a missing, malformed, unknown, replaced, revoked, or expired token, and a link to a deleted list, all return the same `404` `{ "error": "Invite link is invalid or expired." }`, even to someone who is already a member. A missing or invalid bearer returns `401` before the token is read, so the app can keep the link, sign the user in, and try again.

### Friends circles

Bearer-only (MOV-637, MOV-703, MOV-693, MOV-704). A person can be in up to 10 circles, always in the order they joined them. The rules are in `docs/technical/data-model.md`.

- `/api/v1/friends/circles` and everything under it name the circle, and touch no other. New code uses these.
- `/api/v1/friends/movies-by-circle` and the plans below cover every circle at once, and say which one each part is about.
- The other endpoints don't name one, and act on the caller's **first circle**: the one they joined earliest or, once they have left that, the next. App builds up to 17 use them, so they keep their paths, bodies and answers. For someone in one circle or none, that is all there is.

Circles know nothing of each other. Someone in two of the caller's circles is two members with two ids, and no answer says that they are the same person. Only the caller is told which circles they are in.

A `Circle` is what the caller sees of it:

```json
{
  "id": "circle-id",
  "name": "Film club",
  "isInCharge": true,
  "members": [
    { "id": "member-id", "name": "Ana", "joinedAt": "2026-12-27T03:00:00.000Z", "isYou": true }
  ]
}
```

`id` names the circle in a path, in capitals or not (app builds up to 17 ignore it). Members come longest in the circle first, and the first is in charge. A member's `id` belongs to this circle; it is not an account ID and changes if the person joins again. No answer holds an email address, an account ID, a watched mark, or which lists someone else counts. Only the two `lists` endpoints hold lists' names, and only of the caller's own.

Naming the circle (`circles` is short for `/api/v1/friends/circles`):

| Request | Body | Answer |
| --- | --- | --- |
| `GET circles` | | `200` `{ circles: Circle[] }`, the one joined first at the top; `[]` for none |
| `POST circles` | `{ name, memberName }` | `201` `{ circle }`, with the caller in charge |
| `POST circles/join` | `{ token, memberName }` | `200` `{ joined, circle }`, with the circle the link was for; `joined` is `false`, and nothing changes, for someone already in it |
| `PATCH circles/{id}` (in charge) | `{ name }` | `200` `{ circle }` |
| `PATCH circles/{id}/me` | `{ name }` | `200` `{ circle }`, with the caller's new name there |
| `DELETE circles/{id}/me` | | `204`; leaves it, also when not in it |
| `POST circles/{id}/invite` (in charge) | | `201` `{ inviteUrl, expiresAt }`; any earlier link to it stops working |
| `DELETE circles/{id}/invite` (in charge) | | `204`; revokes its link, also when there is none |
| `DELETE circles/{id}/members/{memberId}` (in charge) | | `200` `{ invite: { inviteUrl, expiresAt } \| null }` |
| `GET circles/{id}/lists` | | `200` `{ lists: { id, name, counts }[] }`, with what counts in this circle |
| `PUT circles/{id}/lists/{watchlistId}` | `{ counts }` | `204`; `counts` is `true` or `false`, for this circle only |

A circle the caller isn't in, one that doesn't exist and an `{id}` that isn't a UUID get the same answer: `403` `access_denied`, or `204` for leaving.

For every circle at once:

| Request | Answer |
| --- | --- |
| `GET /api/v1/friends/movies-by-circle` | `200` `{ movies: { movie, circles: { circleId, memberIds, alreadyKnown }[] }[] }` |

Each movie comes once, with an entry for every circle in which a friend wants to see it too, in the order the caller joined them. `circles` is never empty, and each entry is worked out inside its own circle: `memberIds` are that circle's, and its `alreadyKnown` says nothing about another. The names are in `GET circles`.

For the first circle, and for links to any:

| Request | Body | Answer |
| --- | --- | --- |
| `GET /api/v1/friends` | | `200` `{ circle: Circle \| null }` |
| `POST /api/v1/friends` | `{ name, memberName }` | `201` `{ circle }`, with the caller in charge |
| `PATCH /api/v1/friends` (in charge) | `{ name }` | `200` `{ circle }` |
| `PATCH /api/v1/friends/me` | `{ name }` | `200` `{ circle }`, with the caller's new name |
| `DELETE /api/v1/friends/me` | | `204`; leaves, also when in no circle |
| `POST /api/v1/friends/invite` (in charge) | | `201` `{ inviteUrl, expiresAt }`; any earlier link stops working |
| `DELETE /api/v1/friends/invite` (in charge) | | `204`; revokes the link, also when there is none |
| `POST /api/v1/friends/preview` | `{ token }` | `200` `{ alreadyJoined, circle: { name, memberNames } }`; joins nothing. `alreadyJoined` is `true` for any of the caller's circles |
| `POST /api/v1/friends/join` | `{ token, memberName }` | `200` `{ joined, circle }`; `joined` is `false`, and nothing changes, for someone already in it |
| `DELETE /api/v1/friends/members/{id}` (in charge) | | `200` `{ invite: { inviteUrl, expiresAt } \| null }` |
| `GET /api/v1/friends/movies` | | `200` `{ movies: { movie, memberIds, alreadyKnown }[] }` |
| `GET /api/v1/friends/lists` | | `200` `{ lists: { id, name, counts }[] }` |
| `PUT /api/v1/friends/lists/{watchlistId}` | `{ counts }` | `204`; `counts` is `true` or `false` |

- A circle's name has 1 to 80 characters and a person's 1 to 40. Spaces are tidied first.
- `inviteUrl` is `{site}/friends/join/{token}` and lasts seven days. It is a secret, returned only once and never logged. Send the token only in a body.
- Removing someone also replaces the link, so that they can't come back with it. `invite` is the new link, or `null` when there was no live one. If the removal fails after that, the old link has already stopped working.
- **What counts (MOV-658).** A person wants to see a movie if it is on their My Watchlist or on a shared list they chose to count, and they haven't watched it.
  - `lists` holds every shared list the caller owns or has joined, by name. A list starts with `counts: false`. My Watchlist is not in it, because it always counts. `[]` means no shared lists.
  - `PUT` changes one list for the caller only, in one circle only, is safe to repeat, and shows in the movies in common and on a movie's details on the next request.
  - My Watchlist counts in every circle. A new circle starts with every shared list off.
  - Leaving or being removed from the circle or the list, or deleting the list, forgets the choice.
- `movies` holds each movie the caller wants to see that someone else in the circle wants to see too. `movie` has the usual shape and `memberIds` says who. Soonest release first, unknown dates last. `[]` for someone in no circle. The order and `[]` are the same in `movies-by-circle`.
- `alreadyKnown` is `true` when every friend in `memberIds` counts a shared list with that movie that the caller counts too. Leave those movies out of a list of news; a movie's details still name everyone.
- Leaving, being removed, and deleting an account take effect on everyone's next request.

Refusals carry a `code` beside `error`:

| Status | `code` | When |
| --- | --- | --- |
| `400` | `invalid_input` | A missing or bad name, `counts` that isn't `true` or `false`, or removing yourself (leave instead) |
| `403` | `access_denied` | Not in charge, in no circle, or not in the one named: the same answer for all |
| `404` | `member_not_found` | Nobody in the circle has that ID |
| `404` | `list_not_found` | Choosing a personal list, a list the caller isn't on, or one that doesn't exist: the same answer for all |
| `404` | `invite_unavailable` | A malformed, unknown, replaced, revoked, or expired link: the same answer for all |
| `409` | `already_in_circle` | `POST /api/v1/friends` while in any circle, and `POST /api/v1/friends/join` while in any but the one the link is for. For someone in several, only their first counts as that one |
| `409` | `too_many_circles` | `POST circles` and `POST circles/join` while in 10 circles; leave one first |
| `409` | `circle_full` | The circle has its 20 people |
| `503` | `try_again` | Something involved was being left or deleted at that very moment. Nothing changed; send the same request again |

`401` and `500` are as everywhere, without a `code`.

### Movie plans

Bearer-only (MOV-644, MOV-653, MOV-693). A plan is to see one movie with some of one of the caller's circles. These endpoints cover the plans of every circle, also for app builds that know only the first. Only the people in it can see it; once whoever started it is gone, the person in charge of the circle can too, and manages it. The rules are in `docs/technical/data-model.md`.

A `Plan` is what the caller sees of it:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "movie": {
    "id": 12, "tmdbId": 603, "title": "The Matrix", "releaseDate": "1999-03-31",
    "posterPath": "/matrix.jpg", "overview": "A hacker discovers the truth.", "imdbId": "tt0133093"
  },
  "circle": { "id": "circle-id", "name": "Film club" },
  "startedBy": "member-id",
  "canManage": true,
  "people": [
    { "id": "member-id", "name": "Ana", "isYou": true, "answer": "times", "going": true }
  ],
  "times": [
    {
      "id": "time-id",
      "theaterName": "Malco Cinema Grill",
      "city": "Collierville",
      "startsAt": "2027-01-08T19:00",
      "timeZone": "America/Chicago",
      "format": "IMAX",
      "auditorium": "Auditorium 11",
      "bookingUrl": null,
      "ticketsUrl": "https://go.api-cinema.com/c/example",
      "isPast": false,
      "markedBy": ["member-id"]
    }
  ],
  "pickedTimeId": "time-id",
  "isOver": false,
  "credits": [{ "name": "API Cinéma", "url": "https://api-cinema.com" }]
}
```

- Every field is always present, except `movie.imdbId`, which is left out when unknown, and `movie.showtimesDates`, left out when the movie has none. `releaseDate`, `posterPath`, `overview`, `startedBy`, `going`, `city`, `format`, `auditorium`, `bookingUrl`, `ticketsUrl` and `pickedTimeId` can be `null`.
- `circle` is the caller's circle that the plan is with (app builds up to 17 ignore it). It never changes. Show its name only to someone in several.
- `people`, `startedBy` and `markedBy` use that circle's member ids and names. `people` comes longest in the circle first. `startedBy` is `null` once that person is gone.
- `canManage`: the caller can pick, change and cancel. Someone who manages a plan they were never asked to is not in `people`, and can't answer or go.
- `answer` is `"none"`, `"times"` or `"not_this_time"`. `going` is `null` until a time is picked.
- `times` comes soonest first. `startsAt` is the theater's own clock, with no offset; show it as it is. `isPast` is worked out with `timeZone`. Link `bookingUrl`, or else `ticketsUrl`.
- `auditorium` (MOV-794) is what the showtimes source gave when the time was offered, as in `GET /api/v1/showtimes`. It is `null` for a time that was typed in or that the server couldn't confirm, for plans from before, and when the source doesn't say. To find the person's own seat notes for a time, compare `theaterName` with the theater names in their notes, ignoring capitals. If notes for two different theaters have that name, show none of their rows with the time.
- Show every entry of `credits` wherever the plan's times are shown. It is `[]` when no time needs one.
- `isOver` turns `true` the day after the picked time, or after the last time if none was picked.
- No answer holds an email address or an account ID.

| Request | Who | Body | Answer |
| --- | --- | --- | --- |
| `GET /api/v1/friends/plans` | anyone | | `200` `{ plans: Plan[] }`: those not over, of every circle, the one coming up first at the top; `[]` for someone in no circle |
| `POST /api/v1/friends/plans` | anyone in a circle | `{ id, tmdbId, memberIds, timeZone, times }` | `201` `{ plan }` |
| `GET /api/v1/friends/plans/{id}` | who can see it | | `200` `{ plan }`, also when it is over |
| `DELETE /api/v1/friends/plans/{id}` | who manages it | | `204`; cancels it for everyone |
| `POST /api/v1/friends/plans/{id}/times` | who can see it | `{ timeZone, times }` | `200` `{ plan }`; also after a pick |
| `PUT /api/v1/friends/plans/{id}/answer` | people in it | `{ timeIds, notThisTime }` | `200` `{ plan }` |
| `PUT /api/v1/friends/plans/{id}/pick` | who manages it | `{ timeId }` | `200` `{ plan }` |
| `PUT /api/v1/friends/plans/{id}/going` | people in it | `{ timeId, going }` | `200` `{ plan }` |

- **Starting.** The app makes up `id`, a UUID, and keeps it until it gets an answer: the same request again makes no second plan. A repeat adds any new times, but keeps the people first asked. `memberIds` are the friends to ask, at least one; the caller is always in the plan. They must all be from one circle, which is then the plan's, so no field names it. The same movie can have a plan in each circle.
- **Times.** 1 to 50 in a request, and 50 in a plan. `timeZone` is the phone's, such as `America/Chicago`. Each time is:

  ```json
  {
    "theaterName": "Malco Cinema Grill",
    "startsAt": "2027-01-08T19:00",
    "format": null,
    "city": "Collierville",
    "showing": { "source": "api-cinema", "id": "api-cinema-2", "zip": "38017", "date": "2027-01-08" }
  }
  ```

  - For a time that was typed in, leave out `showing`, and `format` and `city` if there are none. A theater's name has 1 to 120 characters, and the other two up to 80.
  - For a time from `GET /api/v1/showtimes`, send what it said, and `showing` with the source's `source`, the showing's `id`, and the `zip` and `date` of the search. The server finds it in its own lookup and takes the theater, time, format, links and auditorium from there. If it can't, the time is saved as sent, without links or an auditorium. Links and an auditorium in a request are ignored.
  - The same theater, time and format is one time, whoever adds it.
- **Answering** replaces the whole answer, so send every time the person is in for. `notThisTime: true` goes with an empty `timeIds`. An empty `timeIds` and `false` takes the answer back. A past time can't be newly marked, but a mark made before stays if it is sent again.
- **Picking** makes exactly those who marked that time `going`. Picking another time starts again from its marks. Picking the same one again changes nothing.
- **Going**: `timeId` is the picked time the person saw. `false` drops out and `true` joins, also without having marked it.
- Only starting and adding times with a `showing` can search for showtimes. Everything works with the weekly limit used up and with no source set up.

Refusals carry a `code` beside `error`:

| Status | `code` | When |
| --- | --- | --- |
| `400` | `invalid_input` | A missing or bad field, or nobody asked |
| `403` | `access_denied` | Starting while in no circle; managing a plan someone else runs; answering or going without having been asked |
| `404` | `plan_not_found` | No such plan, cancelled, or not the caller's to see: the same answer for all. After `DELETE`, treat it as done |
| `404` | `member_not_found` | Someone asked is in none of the caller's circles, or not in the same one as the others. Nothing is started. Read the circle again |
| `404` | `movie_not_found` | TMDb doesn't know the movie |
| `404` | `time_not_found` | The plan has no such time |
| `409` | `time_past` | Offering, marking, picking or joining a time that has started |
| `409` | `time_picked` | Answering after a time was picked; read the plan again |
| `409` | `picked_time_changed` | `going` for a time that isn't the picked one; read the plan again |
| `409` | `plan_over` | Changing a plan that is over. It can still be cancelled |
| `409` | `too_many_times` | The plan would have more than 50 times |
| `503` | `movie_unavailable` | The movie can't be looked up right now |
| `503` | `rate_limited` | The movie can't be looked up because TMDb is limiting requests; wait a minute |
| `503` | `try_again` | Someone was leaving the plan at that moment; nothing changed |

`401` and `500` are as everywhere, without a `code`.

### New account from Sign in with Apple or Google

Supabase makes a user as soon as an unknown Apple or Google account signs in. Before saving that session, the app checks `/api/v1/new-account` and asks the person whether they already have an account. See `docs/technical/auth-and-security.md`.

- `GET` returns `200` `{ "isNew": boolean }`: whether nobody has chosen to keep the caller's account. It is new when Apple and Google are its only sign-ins and it owns or belongs to no watchlist.
- `POST` (no body) keeps the caller's account by creating its personal watchlist, and returns `204`. Safe to repeat.
- `DELETE` with body `{ "newAccountToken": string }` removes the unused account that token belongs to, and returns `204`. The bearer is the account the person is keeping.
  - `400` if `newAccountToken` is missing.
  - `409` `{ "error": "That account is in use." }` if it is not new, or is the caller's own. Nothing is removed.
  - `410` `{ "error": "The new account sign-in has expired." }` if the token is no longer valid.
- All: `401` for a missing or invalid bearer, `500` if the check or change fails.

### Deleting the account

`/api/v1/account` deletes the caller's own account, permanently and at once. The account is always the one the bearer token belongs to; nothing in the request can name another.

- `GET` returns what to show before the person confirms, and changes nothing. Response `200`:

  ```json
  {
    "email": "person@example.com",
    "usesApple": true,
    "ownedSharedLists": [
      { "id": "...", "name": "Family", "otherMemberCount": 2, "nextOwnerEmail": "member@example.com" }
    ]
  }
  ```

  - `email` can be `null`.
  - `usesApple` is whether Sign in with Apple is connected. If so, ask the person to approve Apple's sheet again and send the code it gives.
  - `ownedSharedLists` holds every shared list the person owns, by name, and never one they only joined. `otherMemberCount` leaves out people who have not accepted their invite.
  - `nextOwnerEmail` is the member who joined first, who the list passes to. `null` means nobody else is on the list, so it is deleted. If the address cannot be read, the request fails with `500` and never returns `null` instead.
- `DELETE` deletes the account. The body is optional: `{ "appleAuthorizationCode": string }`, the one-time code from Apple's sheet in the app. Apple's codes last five minutes, so send it straight away. Response `200`: `{ "appleAccess": "revoked" | "manual" | "none" }`.
  - `revoked`: moviecal no longer has access to the Apple Account.
  - `manual`: the account is deleted, but Apple access was not revoked, because there was no code or Apple's part failed. Tell the person how to [remove moviecal from their Apple Account](https://support.apple.com/en-us/102571).
  - `none`: the account had no Apple sign-in. A code sent anyway is ignored.
  - `400` for a body that is not JSON or a code that is not a string, and `409` `{ "error": "That Apple Account is not connected to this moviecal account." }` when the code belongs to a different Apple account. Nothing is deleted.
  - `500` if the deletion fails. Nothing is revoked, and it can be tried again with a new code.
- Afterwards the old bearer token gets `401` everywhere and the old calendar link returns `404`.
- Both: `401` for a missing or invalid bearer. Cookies are never read.

### Notifications on a phone

Bearer-only (MOV-661). `/api/v1/push-device` says whether this phone gets the caller's notifications. Both requests take `{ "token": string }`: the device token Apple gave the app, in hexadecimal. Don't assume its length; up to 512 characters are accepted, in either case.

The token is as private as a password. Send it only in the body, and don't log it. No answer holds it.

- `PUT` answers `204`: the phone gets the caller's notifications, and no other account's. Send it again whenever the app starts with notifications on: that confirms it, and Apple can change the token.
- `DELETE` answers `204`: the phone no longer gets them. Send it when the person turns notifications off, and before signing out. The answer is the same when the phone was not registered or belongs to another account, and then nothing changes.
- An account has at most 10 phones. One more replaces the one confirmed longest ago.
- Deleting the account forgets its phones.
- `400` for a missing token or one that isn't hexadecimal. `401` and `500` are as everywhere.

**What arrives** (MOV-662). A change to a movie plan sends this to the phones of the people it concerns, never to the person who made it:

```json
{
  "aps": {
    "alert": { "title": "Dune: Part Three: Sat, Jan 9 at 7:00 PM", "body": "You’re going. …" },
    "category": "movie-plan",
    "sound": "default"
  },
  "kind": "picked",
  "planId": "11111111-1111-4111-8111-111111111111"
}
```

| `kind` | When | Who gets it |
| --- | --- | --- |
| `started` | A plan is started | Everyone asked |
| `answered` | The last of the others answers, before a time is picked | Whoever manages the plan, also when they haven't answered themselves |
| `picked` | A time is picked | Everyone in the plan, except those who said not this time |
| `changed` | A different time is picked | The same people, and anyone who was going to the old time |
| `cancelled` | A plan that isn't over is cancelled | The same people as `changed` |

- `planId` is the plan's id, in lowercase. It is also the notification's `apns-collapse-id`, so newer news about a plan replaces older on the phone. After `cancelled`, reading the plan answers `plan_not_found`.
- Expect other kinds later: open the plan for a `kind` you don't know, if there is a `planId`. The text is for people to read, so don't take anything from it.
- Each is sent once and never again. One can get lost or come late, so always load the plan rather than trust the notification.
- Only Apple's production service is used. A build run from Xcode gets a token for the other one, so it must not register.

**About tonight's vote** (MOV-719), sent to the others in the vote, never to the person who did it:

```json
{
  "aps": {
    "alert": { "title": "Ana wants to pick a movie for tonight", "body": "Vote on movies from “Movie night”." },
    "category": "tonights-vote",
    "sound": "default"
  },
  "kind": "vote-started",
  "voteId": "11111111-1111-4111-8111-111111111111",
  "watchlistId": "22222222-2222-4222-8222-222222222222"
}
```

| `kind` | When |
| --- | --- |
| `vote-started` | Someone starts a vote |
| `vote-more` | Someone asks for more movies once everyone had finished, so there is more to answer |
| `vote-finished` | The last person finishes, so the result is ready. Again after `vote-more` |

- `voteId` is also the `apns-collapse-id`. Both ids are in lowercase. Read `GET /vote` of the list: it is `null`, or another vote, when this one is over.
- The text has the list's name and, for `vote-started`, the name of who started. For a theater its title is "Ana wants to pick a movie to see at a theater tonight". It never says or hints at an answer, a movie, the result, a ZIP code or a theater, and doesn't say who finished or asked for more.
- Repeating a request tells nobody again. If two people ask for more, or one person's request to finish or for more is sent twice, at the same instant, a phone can be told twice; the second replaces the first.
- There is no `planId`. Apps that know only movie plans show the notification, and a tap opens their Friends tab.
- A vote on one phone, a name, a pick and ending a vote tell nobody.

### Calendar

### `GET /api/v1/calendar-token`

Returns the authenticated user's private calendar subscription URL — the canonical `/api/calendar/[token]` feed URL that iCal/Google Calendar clients subscribe to. This is the bearer-authenticated equivalent of the value the cookie-based `/settings/calendar` page renders.

- Request body: none.
- The token is created on demand when the user has none. The endpoint is idempotent: repeated calls return the same URL until the token is rotated (rotation is a separate endpoint).
- Response `200`:

  ```json
  {
    "subscriptionUrl": "https://moviecal.example/api/calendar/AbC123..."
  }
  ```

- `401` if the bearer token is missing, malformed, expired, or otherwise invalid.

**Security:** the returned `subscriptionUrl` embeds the calendar token, which is a bearer credential for the feed. Treat the whole URL like a password; the server never logs the token or the response body. The token always resolves strictly to the authenticated user (the get/create runs through the user-scoped, RLS-enforced client), so a caller can never obtain another user's URL.

### `POST /api/v1/calendar-token`

Rotates the authenticated user's calendar token, immediately invalidating the previous subscription URL and returning the new one.

- Request body: none.
- Response `200`: `{ "subscriptionUrl": "https://moviecal.example/api/calendar/NewToken..." }` — same shape as `GET`, but the embedded token is new.
- The previous token stops resolving at `/api/calendar/[token]` immediately upon rotation.
- `401` if the bearer token is missing, malformed, expired, or otherwise invalid.

**Security:** rotation revokes the previous token server-side. The new `subscriptionUrl` embeds the new calendar token (a bearer credential). Treat the whole URL like a password; the server never logs the token or the response body. Scoped strictly to the authenticated user via the user-scoped, RLS-enforced client.

### Movie search

Base path: `/api/v1/movies/search`. Bearer-authenticated TMDb movie search for native/mobile clients. The response shape is identical to the unversioned `/api/movies/search` route (which is unchanged); the difference is authentication (bearer, no cookies) and the v1 error shape.

Search does not touch user-owned data — there is no service-role client and no RLS concern — but a valid bearer token is still required.

### `GET /api/v1/movies/search`

Searches TMDb for movies matching the `q` query parameter.

- Query parameter: `q` (required, non-empty after trimming).
- When `q` has "and" between words, films spelled with "&" are included, so `results` can hold more than TMDb's 20 a page.
- Request body: none.
- Response `200`:

  ```json
  {
    "results": [
      {
        "tmdbId": 603,
        "title": "The Matrix",
        "releaseDate": "1999-03-31",
        "posterPath": "/matrix.jpg",
        "overview": "A hacker discovers the truth."
      }
    ]
  }
  ```

- `400` if `q` is missing or empty — `{ "error": "Search query \"q\" is required." }`.
- `401` if the bearer token is missing, malformed, expired, or invalid — `{ "error": "Unauthorized." }`.
- `503` if TMDb is not configured — `{ "error": "Movie search is unavailable until TMDb is configured." }`.

### Movie details

### `GET /api/v1/movies/{tmdbId}`

Everything the movie page shows about one movie, and where it stands for the caller. It works for any movie TMDb knows, on a list or not. `search`, `saved` and `match` are fixed path segments, never read as a `{tmdbId}`.

- Request body: none.
- Response `200`:

  ```json
  {
    "movie": {
      "tmdbId": 603,
      "title": "The Matrix",
      "releaseDate": "1999-03-31",
      "showtimesDates": { "from": "1999-03-01", "until": "1999-06-29" },
      "theaterStatus": "left",
      "nearHome": { "status": "unknown", "checkedOn": null },
      "posterPath": "/matrix.jpg",
      "overview": "A hacker discovers the truth.",
      "imdbId": "tt0133093",
      "runtimeMinutes": 136,
      "genres": ["Action", "Science Fiction"],
      "directors": ["Lana Wachowski", "Lilly Wachowski"],
      "cast": [
        { "name": "Keanu Reeves", "character": "Neo", "profilePath": "/keanu.jpg" }
      ],
      "trailerUrl": "https://www.youtube.com/watch?v=vKQi3bBA1y8"
    },
    "lists": [
      { "watchlistId": "list-id", "name": "My watchlist", "itemId": "item-id" }
    ],
    "watchedAt": "2026-12-25T10:00:00.000Z",
    "friends": [{ "id": "member-id", "name": "Ben" }],
    "friendCircles": [
      { "id": "circle-id", "name": "Film club", "friends": [{ "id": "member-id", "name": "Ben" }] }
    ]
  }
  ```

- `friendCircles` has each of the caller's circles in which someone wants to see the movie too, with its id, its name and those friends, under the same rule as `GET /api/v1/friends/movies-by-circle` and in the same order. `friends` holds the people of the first circle only, for app builds up to 17. Both are left out when the caller is in no circle, and when that part could not be read. `[]` means nobody.
- Every other field is always present. In `movie`, only `tmdbId` and `title` are sure to have a value: an unknown value is `null` and an unknown list is `[]`. `imdbId` and `showtimesDates` are `null` here when there is no value, where endpoints that return items leave them out. In a cast member, `character` and `profilePath` can be `null`.
- `cast` has at most 15 people, in TMDb's order. `profilePath` is a TMDb image path, like `posterPath`.
- `trailerUrl` is always a YouTube link.
- `lists` holds the caller's lists that have the movie, personal list first, under the same access rules as `GET /api/v1/movies/saved`. `itemId` is the ID that the item and watched endpoints take. A list the caller cannot open never appears.
- `watchedAt` is the caller's own mark, as UTC ISO-8601 with `Z`, or `null`. It is `null` when the movie is on none of their lists. Another person's mark never appears.
- `400` `{ "error": "A valid movie id is required." }` for a bad id. `401` for a missing or invalid bearer, before anything is read. `404` `{ "error": "Movie not found." }` if TMDb does not know the movie; other TMDb failures pass through their status. `503` `{ "error": "Movie details are unavailable until TMDb is configured." }`.
- Movie details are not stored in the database.

### Showtimes

### `GET /api/v1/showtimes`

When a movie plays near a ZIP code on one day. It is the same lookup as the website's `/api/showtimes` and shares its cached answers. See `docs/technical/showtimes.md`.

- Query parameters, all required: `tmdb_id` (positive integer), `zip` (five digits), `date` (`YYYY-MM-DD`). Example: `?tmdb_id=27205&zip=66062&date=2026-12-26`.
- Request body: none.
- Response `200`:

  ```json
  {
    "radiusMiles": 30,
    "sources": [
      {
        "source": "api-cinema",
        "name": "Other theater",
        "credit": { "name": "API Cinéma", "url": "https://api-cinema.com" },
        "status": "ok",
        "theaters": [
          {
            "id": "api-cinema-1",
            "name": "Malco Cinema Grill",
            "city": "Collierville",
            "distanceMiles": 4.1,
            "ticketsUrl": "https://go.api-cinema.com/c/example",
            "showings": [
              {
                "id": "api-cinema-2",
                "startsAt": "2026-12-26T19:00",
                "format": null,
                "auditorium": "Auditorium 11",
                "bookingUrl": null,
                "soldOut": false
              }
            ]
          }
        ]
      }
    ]
  }
  ```

- `radiusMiles` is how far from the ZIP code a theater still counts as nearby.
- `sources` has one entry for each source the server has set up, `"amc"` or `"api-cinema"`. Show `name` where one source has to be told apart. When `credit` is not `null`, show it wherever that source's times are shown.
- `status` is `"ok"`, `"unknown-area"` (the source does not know the ZIP code), `"limit-reached"` (no more searches until `resetsAt`), `"busy"` (too many searches at once; it answers again within minutes) or `"unavailable"`. Treat a status you do not know as `"unavailable"`. One source failing does not fail the request.
- `resetsAt` (only with `"limit-reached"`): when searches start again, as an ISO 8601 moment in UTC, such as `"2027-01-04T00:00:00.000Z"`. Show it in the person's own time zone.
- Never show a source that is `"limit-reached"`, `"busy"` or `"unavailable"` as having no showtimes.
- `isPartial` (optional boolean): there were too many showings nearby to list them all.
- `isUncertain` (optional boolean): no nearby theater was found, but the search didn't reach all of them, or some list a movie that may be this one. Say that the movie may still be playing nearby, never that there are no showtimes.
- `nearestFarther` (optional theater): with no nearby theater, the closest one farther away among those the source already had.
- `startsAt` is the theater's own clock, with no offset; do not convert it. `bookingUrl` is `null` when the showing cannot be booked online; link the theater's `ticketsUrl` when there is one. `format`, `city`, `distanceMiles` and `ticketsUrl` can be `null`, and `ticketsUrl` can be absent.
- `auditorium` (MOV-794) is the source's own words, such as `"Auditorium 11"` or `"11"`, which are the same one. It is `null` when the source doesn't say, as at every AMC today. Never guess it.
- The server answers for any movie and day. Offer showtimes by the movie's `theaterStatus`: always for `playing`, and never for `upcoming` (not out, nothing on sale) or `left` (out, and no showtimes anywhere in the US). For `unknown`, or a value the app does not know, offer them only from `showtimesDates.from` to `showtimesDates.until`, both included, by the person's own date, and not at all when a movie has no `showtimesDates`. Only `left` may be shown as having left theaters. The status is for the whole US, not the person's area, and `playing` includes advance sales, so it can come before the release date. It is stored, so reading it uses no showtimes search. The server works the days out from the release date and the US release types, so a movie that is only streaming has none. Search results do not carry the field. The website does the same: one of the sources has a small weekly search limit.
- `400` for a bad movie id, ZIP code or date. `401` for a missing or invalid bearer. `404` if TMDb does not know the movie; other TMDb failures pass through their status. `503` `{ "error": "Showtimes are not set up." }` with no source set up, or `"Showtimes are unavailable right now."` when the lookup fails.
- The ZIP code and token are never logged.

### Home ZIP code

Bearer-only (MOV-763). `/api/v1/home-zip` holds the ZIP code the caller saved as home. Nobody else can read or change it. The website uses the same one.

- `GET` answers `200` `{ "zip": "72712" }`, or `{ "zip": null }` with none saved.
- `PUT` with `{ "zip": "72712" }` saves it, replacing the one before, and answers the same shape. Save only on the person's own tap, never a ZIP code they merely searched for. A new one starts a check of the theaters near it after the answer (MOV-771), at most three a day for each person; the answer doesn't say so.
- `DELETE` answers `204`, also when there was none.
- `400` for anything but a string of five digits. `422` with `"code": "unknown_zip"` for five digits that aren't a ZIP code the server knows; the old one stays. Show its `error`. `401` and `500` are as everywhere.
- Deleting the account deletes it.

### Best seats

Bearer-only (MOV-793). The caller's own notes about which seats to buy in a theater's auditoriums. Nobody else can read them, including friends and people on shared lists. The website uses the same ones.

- `GET /api/v1/seat-notes` answers `200` with all of them, so ask once however many theaters a screen shows. Theaters are in order of name, and their notes in order of auditorium.

  ```json
  {
    "theaters": [
      {
        "id": "api-cinema-123",
        "name": "Malco Rogers Towne Cinema",
        "notes": [
          {
            "id": "0b9f6f5e-3c43-4d0c-9a58-0d8f0f9c2b11",
            "auditorium": "11",
            "layout": "Two aisles, four seats on each side",
            "rows": "F, G",
            "bestRow": "F"
          }
        ]
      }
    ]
  }
  ```

- `POST /api/v1/seat-notes` adds one and answers `201` `{ "note": { ... } }`, a note as above. Body: `theaterId` and `theaterName`, which are a theater's `id` and `name` in the showtimes answer, `auditorium`, `rows`, and optionally `layout` and `bestRow`.
- `PUT /api/v1/seat-notes/{id}` replaces one and answers `200` with the same shape. Body: `auditorium`, `rows`, `layout` and `bestRow`. Send all four: an optional one left out is cleared. The theater can't change, and is ignored.
- `DELETE /api/v1/seat-notes/{id}` answers `204`, also when it was already gone.
- `layout` and `bestRow` are `null` when empty. The most characters: `theaterId` 100, `theaterName` 120, `auditorium` 40, `layout` 1000, `rows` 100, `bestRow` 40.
- **The same auditorium.** The server drops the word "Auditorium", in any capitals and wherever it stands on its own, and extra spaces, so "Auditorium 11" is saved as "11". To match a showing's auditorium with a note, do the same to both and ignore capitals (`isSameAuditorium` in `src/lib/seat-notes.ts`). Never guess one from a time, a format or a layout.
- Show the `error` of these. `400` for a missing or too long field, each with its own text. `409` with `"code": "duplicate_seat_note"` when the caller has a note for that auditorium of the theater, and with `"code": "too_many_seat_notes"` at 200 notes. `404` when the note to change isn't there or isn't the caller's, or an id is malformed. `401` and `500` are as everywhere.
- Deleting the account deletes them.

### Near home

Every movie with a `theaterStatus` also has `nearHome` (MOV-769): whether it plays within 30 miles of the caller's home ZIP code.

- `{ "status": "yes" | "no" | "unknown", "checkedOn": "2026-12-31" }`. `checkedOn` is the day of the check, in UTC, and `null` while the status is `unknown`.
- `no` is only sent for a movie that is `playing` in the US, or `unknown` because a movie with its title is playing there and the source doesn't say which one. It can come before the release date, when tickets are on sale elsewhere. Say that no showtimes were found nearby, not that there are none: one day is read, about twice a week.
- For `unknown`, a value the app does not know, or an answer without the field, go by `theaterStatus` alone. It is `unknown` without a home ZIP code, until an area check has covered it (usually within a minute of saving one; otherwise after a 06:00 UTC run, or later when few lookups are left), while most theaters nearby have no showings stored, and always in the biggest metros.
- `theaterStatus` stays US-wide, with one exception (MOV-786): in `GET /api/v1/watchlists/{id}`, a movie with a `no` that is out, and is past its first US home release or its `showtimesDates`, is `left`. Its `nearHome` stays `no`, which tells it from one that has left the whole US. The rules are in `docs/technical/showtimes.md`.
- It is worked out for the caller alone. Two people on one shared list can get different answers for the same movie.

### `POST /api/v1/nearest-zip`

Turns the person's location into a ZIP code for `GET /api/v1/showtimes`. Bearer-only (MOV-763).

- Request body: `{ "latitude": 36.37, "longitude": -94.21 }`, in degrees. Round to two decimals, about a kilometer, before sending. Never put a location in an address.
- Response `200`: `{ "zip": "72712" }`, the ZIP code whose middle is closest.
- `422` with `"code": "no_zip_nearby"` when there is none within 30 miles, as in most places outside the US. Show its `error` and let the person type a ZIP code. A few empty parts of the US get it too, so don't say that they are abroad.
- `400` for a missing or impossible latitude or longitude. `401` and `500` are as everywhere.
- The location is not saved or logged, and no other service gets it. This doesn't change the home ZIP.

### Import matching

Matches one line of a pasted movie list, the way the website's **Import a list** page does. It writes nothing. Bearer-authenticated, like movie search.

### `GET /api/v1/movies/match`

- Query parameter: `line` (required): one line of the list, as typed. Send it unchanged; the server reads it, ignoring a bullet, checkbox or list number, and anything after a bracketed year (such as a rating). Percent-encode it fully: an unencoded `+` arrives as a space and an unencoded `&` cuts the line short.
- Request body: none.
- Response `200`:

  ```json
  {
    "query": { "line": "1. Heat (1995) ★★★★", "title": "Heat", "year": 1995 },
    "candidates": [
      {
        "tmdbId": 949,
        "title": "Heat",
        "releaseDate": "1995-12-15",
        "posterPath": "/heat.jpg",
        "overview": "A crew of thieves and a detective."
      }
    ],
    "confidentId": 949
  }
  ```

  - `candidates` holds up to five suggestions, best first.
  - `confidentId` is the `tmdbId` of the suggestion that is clearly meant, or `null` when the person should check.
  - `query` is `null`, with no candidates, when the line holds no title (for example `- ★★★★`).
  - `year` is the year set apart in the line, or `null`. A bare trailing number (`Alien 1979`) stays in `title`, though matching may still read it as a year.
- `400` if `line` is missing, blank or longer than 500 characters — `{ "error": "A line of up to 500 characters is required." }`.
- `401` if the bearer token is missing, malformed, expired, or invalid — `{ "error": "Unauthorized." }`.
- `502` if TMDb fails to answer the search; try the line again.
- `503` if TMDb is not configured — `{ "error": "Movie search is unavailable until TMDb is configured." }` — or if TMDb is limiting requests — `{ "error": "TMDb is temporarily unavailable.", "code": "rate_limited" }`; try the line again in a minute.

**Limits the app applies.** The website takes at most 200 lines in one import and skips lines that hold no title; the app enforces the same limit. To save, send each chosen movie to `POST /api/v1/watchlists/{id}/items`, whose `created` says whether it was new. The website saves the last line first, so the list reads in the pasted order.

## Compatibility notes

- The `v1` prefix is a stability boundary. Breaking changes to request/response shapes must be introduced under a new version prefix (`v2`), leaving `v1` intact for already-shipped mobile clients.
- The only environment variable of its own is the optional `APPLE_SIGN_IN_PRIVATE_KEY`, for deleting an account.
