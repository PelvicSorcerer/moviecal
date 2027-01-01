# Auth and security

## Supabase

- Use Supabase Auth for user sign-in and identity.
- The website signs people in with email/password, Apple or Google (see below). Other providers can be added later if needed.
- Enforce Row Level Security on user-owned and membership-scoped tables so users can only read and write rows authorized by owned watchlists, accepted memberships, or server-side bearer-token flows.
- Client-safe Supabase values may be exposed to browser code when prefixed with `NEXT_PUBLIC_`.
- The Supabase service-role key stays server-side only and must never be committed.
- The app session should be established server-side with HTTP-only cookies so protected pages and API routes do not rely on client-only auth checks.

## Sign in with Apple and Google (website)

Both providers share the routes under `src/app/auth/[provider]` (the list is in `src/lib/auth/providers.ts`); any other name is refused. `apple` stands for either below.

- `POST /auth/apple` sends the browser to Apple through Supabase, and `GET /auth/apple/callback` exchanges the returned code for a session and sets the same HTTP-only cookies as email sign-in.
- The flow uses PKCE. The one-time verifier and the page to return to sit in the HTTP-only `moviecal-apple-flow` cookie (10 minutes, `/auth/apple` only), so a callback opened in another browser cannot sign anyone in. `next` goes through `sanitizeNextPath` when it is stored and again when it is read.
- `getAuthOptions` reads the Supabase project's public auth settings and offers each provider that is on, whether new sign-ups are on or off.
- **Neither provider silently creates a second account.** With new sign-ups on, Supabase creates a user as soon as an unknown Apple or Google account returns. The callback treats a user as new when Apple and Google are its only providers and it owns or belongs to no watchlist (`src/lib/auth/new-social-account.ts`). A new user is not signed in: its refresh token waits in the HTTP-only `moviecal-apple-new` cookie (30 minutes, `/auth` only) while `/auth/apple/new` asks whether the person already has an account. If that check fails, nobody is signed in.
  - Creating the account creates its personal watchlist, which marks it as kept.
  - Connecting an existing account first checks that account's password, or has the person sign in to it with the other provider, then deletes the new user with the service role and starts identity linking. A user that owns or belongs to a watchlist, has an email sign-in, or is the account just signed in to is never deleted.
  - Leaving the question unanswered leaves an unused user behind, and the next sign-in asks again.
  - Signing in with the other provider keeps `thenConnect` in that provider's flow cookie. If that account is itself new, nothing is deleted or connected.
- An Apple or Google account with the same verified email as an existing account is connected to it automatically by Supabase.
- With new sign-ups off, any other Apple or Google account, including one using Hide My Email, comes back as `signup_disabled`. The sign-in page then asks for one sign-in the person already uses, which starts Supabase's manual identity linking. That needs "Allow manual linking" on in the Supabase project.
- **Google can return straight to this site** (`src/lib/auth/google.ts`), so that Google's page names this site instead of the Supabase address. It does so only while `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are both set; otherwise it goes through Supabase as above.
  - `POST /auth/google` sends the browser to Google with `state`, PKCE and a hashed nonce. All three originals wait in the `moviecal-google-flow` cookie, and the return address is on whichever host was asked.
  - The callback requires the same `state`, exchanges the code on the server, checks the ID token's nonce and gives the token to Supabase (`signInWithIdToken`), which checks its signature and audience. Leave "Skip nonce checks" off in Supabase.
  - Connecting Google uses `linkIdentity` with the ID token. It happens at the return, so the flow cookie holds a refresh token of the account being connected to (HTTP-only, `/auth/google`, 10 minutes). The browser gets that account's session only once Google is connected.
- The Apple client secret used for signing in lives only in the Supabase project's auth settings. Google's is there too and, for the direct return, in Vercel's server environment as a second secret on the same client. Neither is ever in this repository. See `docs/technical/deployment-plan.md` for the setup.

## Creating an account (website)

- `getAuthOptions` reads the Supabase project's public auth settings. Email sign-up is offered only while new sign-ups are on, the email provider is on **and** addresses must be confirmed. If the settings cannot be read, nothing is offered.
- `POST /auth/sign-up` takes only an email address, and asks Supabase for an account with a random password nobody knows. The email template links to `/auth/sign-up/confirm` with a one-time `token_hash`. That page asks for a password and uses nothing up, because some mail apps open links. `POST /auth/sign-up/finish` confirms the address with the token, sets the password and signs in, in any browser.
- **The answer never says whether an address has an account.** Supabase sends nothing to an address that has one and returns a made-up user. Every sign-up ends on the same page. Errors that only an address without a confirmed account can cause, such as the email limit, are logged and not shown. The resend wait is counted in the browser's own cookie for the same reason. Response time is not evened out.
- **Whoever can read the mailbox sets the password.** Supabase keeps the first password when an unconfirmed address signs up again, so a stranger could register someone's address early and know the password after the owner confirms it. Setting the password with the confirmed session replaces it. If the chosen password is refused, a random one replaces the stranger's straight away. Never change the user between sending the email and the link being used: in Supabase, storing a password cancels the link.
- The address and page to return to sit in the HTTP-only `moviecal-sign-up` cookie (24 hours, `/auth/sign-up` only). When a password is refused after the link was used up, the refresh token waits in `moviecal-sign-up-confirmed`, with the same limits, for the next try.
- `next` also travels in the emailed link, so it survives another browser. It goes through `sanitizeNextPath` every time it is read.
- **A sign-up that began in the iPhone app ends on `/open-app`** (`src/lib/open-app.ts`). The app opens `/sign-up` without `next`, which on an iPhone or iPad means that page. The person signs in again in the app: the button that opens it uses the app's Google sign-in scheme, which another app could also claim, so its address must never carry a session, a token or anything about the person.

## Resetting a forgotten password (website)

- The sign-in page links to `/forgot-password` only while `PASSWORD_RESET_EMAILS` is `on`, because the site cannot read the Supabase email template.
- `POST /auth/reset-password` asks Supabase to email a link. Every request ends on the same page, and errors that only an address with an account can cause are logged and not shown. Response time is not evened out.
- The template links to `/auth/reset-password/confirm` with a one-time `token_hash`. **Never use Supabase's `{{ .ConfirmationURL }}` here:** opening it confirms an unconfirmed address and leaves its password alone, so a stranger who had signed up with that address would keep a working password.
- `POST /auth/reset-password/finish` uses the token, saves the password and signs in, in any browser. Saving signs out other sessions. If the password is refused after the token was used, a random one replaces the old password and the refresh token waits in `moviecal-reset-confirmed` (`/auth/reset-password` only) for the next try; no normal session cookie is set until a password is saved.
- As with creating an account, neither link is tied to a browser. Someone who sends another person their own unused link could get them to set a password on, and sign in to, the sender's account.

## iOS client

- The iOS app authenticates via `supabase-swift`'s `Auth` module (email/password), added in `MOV-106`.
- The Supabase session (access + refresh token) is persisted exclusively via `Auth.KeychainLocalStorage`, namespaced under the `com.pelvicsorcerer.moviecal.supabase-auth` Keychain service — never in `UserDefaults`, a file, or logs.
- The app ships only the Supabase anon/publishable key (`MoviecalSupabaseAnonKey` in `Info.plist`), never the service-role key.
- Per `docs/api/v1-contract.md`, the `v1` API layer never refreshes a bearer token itself. The iOS token provider (`SupabaseAuthTokenProvider`) asks the Supabase auth client for a non-expired session on every `v1` request; if the refresh token itself is no longer valid, it throws so the app surfaces re-authentication instead of retrying silently.

### Sign in with Apple (iOS)

The server half is `MOV-566` and the app half `MOV-565`.

- The app uses Apple's `SignInWithAppleButton` and asks only for the email address. Supabase checks the identity token against the bundle ID and against a random nonce; Apple gets only the nonce's SHA-256 hash.
- **It never silently creates a second account**, following the website's rule. The new session stays in memory (`UnsavedAuthClient`) while `GET /api/v1/new-account` says whether the account is new. If that check fails, nobody is signed in. If it is new, the app asks.
  - Creating the account calls `POST /api/v1/new-account`, then saves the session.
  - Connecting signs in with the existing account's email and password, removes the unused user with `DELETE /api/v1/new-account`, then links Apple to the existing account with the same identity token. Both accounts are proved by their own access token, and the website's rules on which users may be deleted apply.
  - Someone whose existing account has no password has to connect Apple or Google on the website.
- With new sign-ups off, an unknown Apple account goes straight to connecting.
- The app keeps Apple's user identifier in the Keychain, paired with the moviecal account it signed in to. At launch, on returning to the app and when Apple reports a revoked credential, it asks the system whether that identifier is still in use, and if not signs out on that device only.
- Apple's authorization code is not used at sign-in, and no Apple token is ever stored. Deleting an account asks for a new code (see below).

### Sign in with Google (iOS)

The question about a new account, and creating or connecting one, are the same code as for Apple above (`SocialSignInViewModel`).

- Google's own library, [GoogleSignIn-iOS](https://github.com/google/GoogleSignIn-iOS), shows Google's page. The app asks for nothing beyond the library's default of email address and basic profile.
- **The identity token is issued to the website's client.** The app has its own iOS client (`GIDClientID`) and names the website's as its server (`GIDServerClientID`), which becomes the token's audience. Supabase already accepts that client, so its Google settings need no entry for the app.
- Google gets the SHA-256 hash of a random nonce and Supabase the original. Leave "Skip nonce checks" off.
- Both client IDs are public. An iOS client has no secret, and the app holds none.
- The library saves Google's tokens in the Keychain, so the app signs out of it as soon as it has them. moviecal keeps no Google token.
- A build with no iOS client ID doesn't show the button.

## Deleting an account

- `src/lib/auth/account-deletion.ts` is the single operation, for every transport. `DELETE /api/v1/account` is bearer-only, so another site cannot cause a deletion with someone's cookies.
- The account deleted is always the caller's, as the auth server returned them. It is one service-role `auth.admin.deleteUser`; every table cascades from `auth.users`, so there is no half-finished deletion.
- `getAccountDeletionPreview` finds the caller's own lists through the RLS-scoped client before it reads the next owner's email address with the service role. Owners can already see their members' addresses.
- **Apple access is revoked without storing Apple tokens.** The person approves Apple's sheet again just before deleting. The server (`src/lib/auth/apple-tokens.ts`):
  1. trades the code for a refresh token, which also says whose Apple account it is;
  2. refuses, deleting nothing, if that Apple account is not connected to the caller's;
  3. deletes the account;
  4. revokes the token, so a failed deletion leaves Apple sign-in working.
- **On the website**, `POST /auth/delete-account` (`src/lib/auth/account-deletion-web.ts`) deletes the cookie session's own account and clears the cookies.
  - It requires an `Origin` header equal to the site's own address. `SameSite=Lax` keeps the cookies from other sites, but not from other subdomains of `pelvicsorcerer.com`.
  - Someone who uses Apple goes through `/auth/apple`'s flow first, with `deletingUserId` in the flow cookie. That return never signs anyone in. It deletes only if the sign-in that comes back is that same user; for any other user it deletes nothing, except an unused user the sign-in just created.
  - Supabase returns Apple's refresh token as `provider_refresh_token` when the code is exchanged. It is used at once, with the website's client ID, and never put in a cookie or a log.
  - `apple=skip` deletes without Apple. The final page then links Apple's steps for removing the app.
  - No Google token is held, so nothing is revoked there. The final page says where to remove access.
- Any other trouble with Apple, including a missing key or code, never stops the deletion. The answer then tells the client to explain how to remove moviecal from the Apple Account by hand.
- In the iOS app (MOV-611), **Settings > Delete Account**, behind the account button at the top of Search and Watchlists, shows the preview before anything can be deleted, and offers no delete button if it can't load.
  - After the confirmation, a person who uses Apple approves its sheet, which asks for no name or email. If they close it, nothing is deleted. If they can't use Apple on that device, they can delete without a code and are told how to remove moviecal from their Apple Account.
  - The app then signs out on the device only, which clears what a normal sign-out clears and doesn't depend on the server.
  - Revoking makes iOS report the Apple credential as revoked. `AuthStore` ignores that while a deletion is running or its outcome is unknown, so the person sees what happened.
  - If no clear answer comes back, the app says so. On the next try it asks for the preview first, and a `401` then means the account is gone.
- Apple's calls are signed with `APPLE_SIGN_IN_PRIVATE_KEY`, as a client secret made for each request that lasts five minutes. The code, tokens, key, client secret and email address are never logged; for a failed call, only the path, status and Apple's short error name are.

## Watchlist authorization

- `watchlists`, `watchlist_memberships`, and `watchlist_invite_links` are the watchlist authorization primitives.
- A user's personal watchlist remains owned by that user, but future shared watchlists must compose through memberships and invite links rather than any future friend or contact system.
- Accepted membership rows are the RLS boundary for reading and editing watchlist items.
- Ownership remains explicit on `watchlists.owner_user_id`; non-owner memberships can edit only when their membership role allows it.
- The current personal-watchlist app path may continue to use the compatibility `watchlist_items.user_id` bridge during migration, but new schema assumptions should treat `watchlist_items.watchlist_id` as the real ownership link.
- The ownership invariants themselves are enforced in the database, not only in route handlers: kind is immutable, the owner changes only when the owner's account is deleted, personal watchlists are undeletable while their owner exists, the owner's membership row cannot be removed, demoted, un-accepted, or reassigned, and an accepted editor may change only a shared watchlist's name. See `docs/technical/data-model.md` for the full list and `supabase/migrations/20260924000000_mov_330_watchlist_ownership_invariants.sql` for the implementation.
- Deleting an account passes each shared list it owned to the member who joined first (MOV-613). That person gains the owner's controls and can then see the other members' email addresses. The trigger function is `SECURITY DEFINER` and no API role may execute it; the rule and its safeguards are in `docs/technical/data-model.md`.
- `removeSharedWatchlistMember` refuses the owner's membership before it reaches Supabase, and `listSharedWatchlistMembers` renders the owner row under a synthetic `owner:<user-id>` id so the real owner membership id never reaches a client that could aim a removal request at it. The database trigger is the authority; these are the fast, legible refusals in front of it.
- `deleteSharedWatchlist` is the single owner-only permanent-deletion operation, shared by every transport. It refuses an accepted editor, an outsider, and any personal-list target before attempting a write, and its refusals carry a fixed message with no list, member, or item metadata. The delete itself goes through the **RLS-scoped user client** — not the service-role client — so the `owners can delete shared watchlists` policy is an independent refusal behind the application check, and the statement additionally pins the owner and `kind = 'shared'`. Items, memberships, and stored invite-token hashes go with the list in one transaction, so a removed member has no residual access and a leaked invite token for a deleted list resolves to nothing. See `docs/technical/data-model.md` for the persistence contract.
- Membership exit is one shared contract, not a per-surface rule: `leaveSharedWatchlist` lets an accepted editor remove only their own membership, `removeSharedWatchlistMember` stays owner-only, and both refuse any row that is (or claims to be) the owner's. `removeSharedWatchlistMember` resolves the target membership scoped to the watchlist before deleting anything, so an id crafted from another list, or the non-uuid synthetic `owner:<user-id>` id above, reads as "not found" rather than reaching the delete or surfacing a database error. Cookie and bearer routes are expected to call these operations rather than re-deriving the rules; access loss is recomputed per request, so a removed or departed member loses list detail, mutation, watchlist targeting, and their list-only calendar contributions on their next request, and rejoining needs a still-valid invite.
- Member email addresses are the only private account metadata a shared list holds about other people, and they are owner-only. `listSharedWatchlistMemberProfiles` proves ownership before it resolves a single account, and the lookup itself runs through the service-role admin client, which exists server-side only. `listSharedWatchlistMembers` remains the email-free listing for callers that need roles alone.
- `ensure_personal_watchlist_for_user()` is `SECURITY DEFINER` and executable by `authenticated`, so PostgREST exposes it as an RPC; it now refuses any target other than `auth.uid()`, which stops a signed-in user creating a personal watchlist for an arbitrary account and learning its id. A null `auth.uid()` is the trusted server-only path, reachable only through the service-role client, which is never shipped to a browser. The three membership and ownership predicates also bind their user argument to `auth.uid()`, preventing cross-user RPC probes.

### Names and votes on a shared list

- A person's answers in tonight's vote (MOV-714) are private from everyone else on the list, its owner and the server: no API role can read `watchlist_vote_people.answers`. Never log answers or pass on anything finer than the totals from `read_watchlist_vote()`.
- The ZIP code and showings of a vote for a theater (MOV-775) are only for the people asked to it, because the ZIP code can be someone's home. Others on the list see that it is for a theater, and the service role can't read more than that either. Never log them.
- Showings can be sent by anyone on the list, so escape the theater, city and format, and use a link only as an `https` address.
- `vote_theater_lookups` counts the theater lookups a person caused in a day, without a ZIP code. Only the service role can touch it and `claim_vote_theater_lookup`.
- People on a list see each other's membership id and chosen name, never an account id or email. The rules are in `docs/technical/data-model.md`.
- `/api/v1/watchlists/{id}/people`, `/one-phone-vote` and `/pick` (MOV-715), and the website's routes of the same name under `/api/watchlist/shared/[watchlistId]`, are one set of handlers (`src/lib/api/vote-routes.ts`). The first take the person from the bearer token only, and the others from the session cookies only.
  - `/vote` and what is under it (MOV-745) are more of the same handlers.
  - Names, votes and picks are read and changed with the person's own client, so the database decides. The service role is used only once the person was found to be on the list: for its movies and its own order, and for which movies anyone voting has watched.
  - Votes go by everyone's order or the list's (MOV-720), both of which every member can read anyway. They never read anyone's own order, not even the caller's.
  - Which movies were watched, and by whom, is never returned. Leaving them out of what is offered can still tell others on the list, who choose who is asked. The privacy page says so.
  - Database errors there are not logged, because they can contain a name. Answers are sent in a body only, never in a path or query string.

### The order of a list

- Whoever can edit a list can change its order (MOV-706), only through the database functions in `docs/technical/data-model.md`. `authenticated` can't write `position`, `placed_at` or `placed_roughly` directly. Server code must call them with the person's own client, so that `can_change_list_order()` decides.
- The server does so in `src/lib/supabase/watchlist/list-order.ts` (MOV-707). It makes no check of its own before a change, and looks up whether the person is on the list only after a refusal, to answer `403` to a member and the same `404` to an outsider as for an unknown list. The `/api/v1` routes take only a bearer token and the website's only its session cookie.
- The owner of a shared list can keep changes to its order to themselves (MOV-733), only with `set_only_owner_orders()`, which refuses everyone else. `can_change_list_order()` then refuses the other people on the list. Adding and removing movies, and everyone's own order, don't depend on it.
- The server sets that choice only with the signed-in person's client, and makes no check of its own first (MOV-734). `PATCH` on the order routes answers `403` to a member who isn't the owner and `404` to an outsider. After a refused change to the list order it reads the choice, again as that person, so row level security keeps it from outsiders. A member then gets `403` with the code `only_owner_can_change`.
- Everyone who can open a list can read its order. Nothing says who placed a movie.
- A person's own order of a shared list (MOV-728) is private from everyone else on it, its owner and the server: row level security on `watchlist_own_places` gives people only their own rows, and the service role has no access. Never log places or say who has made an order. One exception is accepted: everyone's order is hidden while someone who has an order is unaccepted, so an owner who unaccepts a member can learn that they have one, never what is in it. Pass on only what `read_everyones_list_order()` returns. With two people, everyone's order can often be used to guess the other's; that is accepted.
- The server reads and changes own orders in `src/lib/supabase/watchlist/list-order.ts` too (MOV-729), only with the signed-in person's client. The routes refuse as those for the list order do. An answer holds the caller's own places, each movie's place in everyone's order and two counts.

## Invite links

- Watchlist invite links are bearer credentials and must be treated with the same care as calendar tokens.
- Store only hashed invite tokens in `watchlist_invite_links.token_hash`; compare them server-side. The raw invite URL is shown once after creation. Rotation and revoke use the caller-scoped, owner-only database RPC; expired and revoked links cannot be accepted.
- Acceptance is one transaction (MOV-332). `accept_watchlist_invite` runs as the signed-in user's JWT subject (the server passes its authenticated user id only as an assertion that must match), takes a share lock on the parent list, and then rechecks the link. It shares the rotation RPC's lock order, so a revoke/rotate and an accept are serialized: whichever commits first wins, and a revoked, rotated, or expired link can never add a member. Repeating acceptance as the owner or an accepted member changes nothing, and rotating a link never removes access it already granted.
- Malformed, unknown, rotated, revoked, and expired links, and links to deleted lists, all produce the same unavailable result: the page says the invite isn’t available and the API returns one 404 message. Malformed tokens are refused before any lookup.
- Generation, rotation, and revocation are one shared contract, not a per-surface rule: `createSharedWatchlistInviteLink` and `revokeSharedWatchlistInviteLink` (`src/lib/watchlist/shared.ts`) call the same atomic RPC regardless of transport. Cookie (`/api/watchlist/shared/[watchlistId]/invite`) and bearer (`/api/v1/watchlists/{id}/invite`, MOV-344) routes are expected to call these operations rather than re-deriving the rules, so a failed rotation never strands the old link on either surface and the raw token is never persisted, logged, or re-readable from either one.
- The invite page URL is the secret. Middleware sends `Cache-Control: private, no-store, max-age=0`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex, nofollow` on the page and on its sign-in redirect, and the page repeats the referrer and robots policy in its metadata. The sign-in, create-account, and forgot-password pages, whose `next` parameter can carry the invite path, also set `no-referrer`. The page loads no third-party assets, and acceptance sends the token in a POST body rather than a URL. `next dev` replaces the page's `Cache-Control` with its own `no-cache, must-revalidate`; production keeps the middleware value.
- `/.well-known/apple-app-site-association` lets iOS hand invite links, and no others, to the app with the matching team and bundle ID. Apple reads that file only; it holds no invite. The website's note about the app (`src/app/open-invite-in-app.tsx`) copies the link on the device, and never shows, logs or sends it. The file also names friends circle links (MOV-638); an app build that has Associated Domains but can't open those (before MOV-641) does nothing when one is tapped.
- The app previews and accepts links through `/api/v1/invites/preview` and `/api/v1/invites/accept` (MOV-345). Both need a signed-in bearer and take the token only in the POST body. The preview returns the list name and whether the caller has already joined, with no ids, members, or emails. Errors from a token lookup are not logged, because they can contain the hash.
- A tapped `https://moviecal.pelvicsorcerer.com/watchlist/invite/…` link opens the iPhone app (MOV-649), through the Associated Domains entitlement and the website's association file. The app shows the list's name and joins nothing without a tap. It keeps the link in memory only, through signing in if needed, and never logs it, saves it or offers it to Siri. Other links the app is opened with go to Google sign-in.
- A tapped `https://moviecal.pelvicsorcerer.com/friends/join/…` link opens the app's Join a Circle screen under the same rules (MOV-641). It shows the circle's name and who is in it. Someone in other circles can join beside them, up to 10 (MOV-701). A link to a circle they are in opens it and joins nothing. The link isn't tied to an account: whoever is signed in is the one who joins.
- Invite links must not imply user search, contact discovery, or a friend graph.
- RLS should keep invite-link rows owner-scoped for interactive reads and writes; token resolution should happen through trusted server-side access.

## Friends circles

- `friend_circles`, `friend_circle_members` and `friend_circle_invite_links` (MOV-636) say who is friends with whom. They are not a way into a watchlist, and watchlist access must not be built on them.
- **`friend_circle_shared_movies()` and `all_friend_circles_shared_movies()` (MOV-690) are the only ways to read another person's interest.** For the signed-in person they return the movies that count for them and for someone in their first circle, or in each of their circles, with the ids of those members. A movie counts for a person if it is on their personal list, or on a shared list they chose to count, and they haven't watched it. They never return a movie that doesn't count for the caller, nor which list a friend has it on. Anything that shows friends' interest must go through them, not read `watchlist_items` with the service role.
- Which shared lists someone counts (`friend_circle_counted_lists`, MOV-657) is private to them, also from the list's other members and its owner. `authenticated` has no privilege on the table; `current_friend_circle_counted_list_ids()` returns only the caller's own, and `set_friend_circle_list_counts()` changes only those, as do the two that name a circle. A list the caller isn't on and one that doesn't exist get the same refusal.
  - `/api/v1/friends/lists` (MOV-658), and `/api/v1/friends/circles/{id}/lists` for a named circle (MOV-704), read and change the choice with the caller's own client. It names only lists the caller is on, and answers `404` alike for a personal list, someone else's and none.
  - `/api/friends/circles/{id}/lists` is the same for the website, for the person whose session cookies came with the request.
  - `already_known` in the shared movies does tell someone who counts a list that a friend counts it too. Return it only to the caller.
- Functions that name a circle (MOV-690) check that the caller is in it before they lock anything, and give one refusal for a circle they aren't in and one that doesn't exist. Nothing may tell someone that a friend is in another circle, or that two member ids are one person. Since MOV-691 a person can be in up to 10, so this now matters for every answer about a circle.
- RLS lets a signed-in client read its own circles and their members. `authenticated` has no privilege on `friend_circle_members.user_id`, so friends see a name and a member id, never an account id. It has no write privilege on any of the tables and none at all on the invite links. `select *` on the members is therefore refused; name the columns.
- The functions are `SECURITY DEFINER`, take the person from `auth.uid()` only, and are executable by `authenticated` alone. The helpers they share are executable by no API role.
- Invite tokens follow the rules for watchlist invites above: only a SHA-256 hash is stored, links last seven days, and malformed, unknown, replaced, revoked and expired links all give the same empty answer. The link is rechecked under the circle's lock, so one that is revoked or expires during a join adds nobody.
- `/api/v1/friends` reads the caller's circles, renames, and previews links with the service role. It finds the circles only from the checked bearer's user id, and drops account ids before answering.
  - The routes under `/api/v1/friends/circles/{id}` (MOV-703) name a circle. `findOwnCircle` (`src/lib/friends/index.ts`) looks for that id among the caller's own circles, before anything else is read or changed, and what follows uses the circle it found, never the id from the request. A circle that isn't theirs, one that doesn't exist and an id that isn't a UUID get the same `403`, or `204` for leaving. The database checks again for links, removing and leaving; renaming a circle or a member uses the service role, so there this is the only check.
  - `/api/v1/friends/movies-by-circle`, `/api/v1/friends/plans` and `friendCircles` on a movie's details (MOV-693, MOV-704) cover all the caller's circles. Each part of the answer is built from the one circle it is about, so people, names and who is in charge never mix. Every other route passes no circle and gets the caller's first one. A route that names a circle must never fall back to it.
  - Database errors there are not logged, because they can contain a link's hash or a name.
- `/api/friends/circles` is the same for the website (MOV-674), with the same domain code. Every route there names its circle, or starts or joins another, and none falls back to the first one (MOV-697). `withFriendsWebActor` (`src/lib/api/friends-web.ts`) takes the person from the session cookies only, as `withFriendsActor` takes them from the bearer token only; neither accepts the other. New website routes about friends or plans must go through it. A movie's page, which is public, names the friends who want to see it through `loadFriendsForMoviePage` in the same file, circle by circle, with the others in that circle who can be asked to a plan: only for someone signed in, and nothing when that fails. The invite link is in the answer that makes it and nowhere else: pages are told only that a live link exists, and only for the person in charge.
  - `/api/friends/circles/{id}` and `/friends/circles/{id}` (MOV-694) name a circle, and follow the rules above for `/api/v1/friends/circles/{id}`. `GET` answers `null`, and the page goes to `/friends?notice=gone`, alike for a circle that isn't the visitor's, one that doesn't exist and an id that isn't a UUID.
- `/friends/join/[token]` is where an invite link leads in a browser. It is public, but looks the token up only for someone signed in (MOV-676): signed out, it answers the same for any link and says nothing about a circle. Signed in, it shows what `POST /api/v1/friends/preview` does, or goes to the circle's page for someone in it already, with one answer for every link that doesn't work, and joins only through `POST /api/friends/circles/join`, with the token in the body. A failed lookup is neither logged nor thrown on, because a database error can contain the link's hash. Middleware gives it the invite page headers above, and never redirects it to sign-in. It copies the link on the device, and shows it, selected, only if copying fails.
- Leaving, being removed and deleting an account take effect on the next request. The rules and the lock order are in `docs/technical/data-model.md`.

## Movie plans

- `friend_plans`, `friend_plan_people`, `friend_plan_times` and `friend_plan_marks` (MOV-643) are readable by the people in the plan, and by the person in charge of the circle once whoever started it is gone. Others in the circle can't see that a plan exists. People are member ids, never account ids. A plan belongs to one circle; the server refuses to ask people from two, and so does the database.
- `authenticated` can only `SELECT`. All writes go through `SECURITY DEFINER` functions that take the person from `auth.uid()` and are executable by `authenticated` alone; their helpers are executable by no API role. A plan that doesn't exist and one the caller may not touch get the same refusal.
- **A link in a plan must come from the server's own showtimes lookup.** Anyone signed in can call the functions directly, so these take no link and refuse one. Only the service role can write `booking_url`, `tickets_url`, `source` and `auditorium` (MOV-792). Never pass on a link that a client sent. The columns take only `https` addresses, and none without a source.
- `/api/v1/friends/plans` (MOV-644) reads plans with the caller's own client, so row level security decides what they see, and uses the service role only for names, the movie, the two links and `source`. It logs no ZIP code, name or database error.
- `/api/friends/plans` (MOV-682, and MOV-679 for starting a plan and adding times) and the plan's page (MOV-678) are the same for the website: through `withFriendsWebActor`, with the same domain code, refusals and notifications. A chosen showing is sent as its source, id, ZIP code and date, never with a link. A browser keeps only plan ids and a fingerprint of each plan, under the account's id, to mark new and changed ones; deleting the account there clears it.
- The calendar feed (MOV-645) has no signed-in user, so it reads plans with the service role, limited to those the calendar token's owner is going to. It takes no names.
- Theater, city and format are text that a friend may have typed. Escape them wherever they are shown.
- Leaving, being removed and deleting an account take effect on the next request. The functions and the lock rule are in `docs/technical/data-model.md`.

## Home ZIP codes

- `home_zips` (MOV-762) holds the ZIP code a person saved as home. Row level security lets only that person read or change it, not the people on their lists or in their circles. The service role can only read it.
- Never log a home ZIP, or the text of a database error about one, which can hold it.
- `/api/v1/home-zip` (MOV-763) takes the person from the bearer token only, and `/api/home-zip` from the session cookies only. Both use that person's own client, never the service role, and nothing in a request can name another account. A failure is logged with the database's error code alone.
- `/api/v1/nearest-zip` and `/api/nearest-zip` need the same sign-in. They take a location in the body, never in the address, because addresses are logged. It is used in memory to find a ZIP code and is not saved, logged, repeated in an answer or sent to another service.
- `home_zip_checks` (MOV-771) counts the theater checks a person started on the latest day they did, without a ZIP code or area. Only the service role can touch it, `showtimes_lookups` and `claim_home_zip_check`.
- `area_checks` and `region_theaters` hold no person and no home ZIP. No signed-in client can read them, because which areas are checked hints at where people live.

## Seat notes

- `seat_notes` (MOV-792) holds the best seats a person wrote down for a theater's auditoriums. Row level security lets only that person read or change them, not the people on their lists, in their circles or in their plans. The service role has no access at all.
- Never log a note, its theater or its auditorium, or the text of a database error about one, which can hold them.
- `/api/v1/seat-notes` (MOV-793) takes the person from the bearer token only, and `/api/seat-notes` from the session cookies only. Both use that person's own client, and nothing in a request can name another account. A failure is logged without the error.

## Phones that get notifications

- `push_devices` (MOV-661) holds Apple's device token for each phone that gets an account's notifications. Treat a device token as a password: never log it, send it back, or put it in an address.
- No signed-in client can read or change the table, or call its functions. `PUT` and `DELETE /api/v1/push-device` use the service role, always with the account the bearer token belongs to.
- Registering a phone takes it from any other account, because a phone has one signed-in person. Whoever knows a phone's token could do the same, which is why the token is private.
- The answers never say whether a phone was registered, or to whom.
- Errors from the database are logged by their code only, because their text can hold the token.
- The rows go when the app turns notifications off or signs out, with the account, and when Apple says that the phone can't be reached any more.
- **Sending** (MOV-662, `src/lib/notifications`) happens after the request about a plan has been answered. It uses the service role and looks people up at that moment, so someone who has left the circle gets nothing.
- What leaves for Apple: the device token, the plan's id, the kind of change, and the text, with the name of the friend who did it, the movie and the picked time. Never the theater, the circle's name, who else is in the plan, an email address, or an account or member id.
- **Tonight's vote** (MOV-719) is sent the same way, to people who are still on the list, while the vote is open. What leaves for Apple: the device token, the ids of the vote and the list, the kind of news, and the text, with the list's name and the name of who started. Never an answer, a movie, the result, or who finished or asked for more movies, because that could hint at who said no. The code that sends is given none of these.
- Requests to Apple are signed with `APPLE_PUSH_PRIVATE_KEY`, as a token used for 40 minutes. The key, that token, device tokens and the text are never logged; for a refused notification, only the status and Apple's short reason are.

## Calendar tokens

- Calendar feed URLs are bearer credentials.
- Store unguessable tokens server-side in `calendar_tokens.token`.
- Token is the only credential required to fetch the public calendar feed; do not require an interactive user session for the feed endpoint.
- Allow users to rotate tokens; rotation invalidates the previous URL.
- Do not log full token values.

## Notifications in the iOS app

- The app (MOV-663) registers a phone only for someone who is signed in, turned notifications on, and allowed them in iOS. Apple's question appears only after a tap on Turn On, on the Friends tab or in a vote (MOV-722), or the switch in Settings.
- Apple's device token is only in memory. The app asks Apple for it at every start, and never saves or logs it. The phone keeps each account's choice by account ID, and the account the server last confirmed the phone for.
- **Every way of being signed out unregisters the phone with Apple, on the phone itself**, so it works offline and when the server still has the phone. The switch and Sign Out also tell the server, which signing out waits for at most two seconds.
- If registering fails for an account that the server hasn't confirmed on this phone, the app unregisters again. The server could still have the phone under the previous person.
- **What is in a notification is untrusted** (MOV-664). The app takes only a well-formed plan ID from it, asks the server for that plan as the signed-in person, and never shows the notification's text in its own screens. A tap while signed out opens nothing, also after someone signs in.
- **Tonight's vote** (MOV-722) works the same way, with the well-formed IDs of the vote and its list. One difference: a tap while signed out waits in memory, and opens the vote only if the account that the phone last got notifications for signs in again.
- With previews hidden in iOS, the lock screen shows only "Movie plan".
- Debug builds don't register: the server sends only through Apple's production service. A signed build needs Push Notifications turned on for the app's ID at Apple.

## Server secrets

Use environment variables and hosting-provider secret stores. The placeholder names are listed in `.env.example`.

Server-only secrets include:

- `SUPABASE_SERVICE_ROLE_KEY`
- `TMDB_API_KEY`
- `AMC_API_KEY`
- `API_CINEMA_KEY`
- `CRON_SECRET`
- `APPLE_SIGN_IN_PRIVATE_KEY`
- `APPLE_PUSH_PRIVATE_KEY`

## Protecting scheduled jobs

- Protect `/api/cron/refresh-releases` and `/api/cron/refresh-theaters` with a secret header or an equivalent trusted scheduler mechanism.
- Vercel Cron invokes the configured path with `GET` and automatically sends `Authorization: Bearer <CRON_SECRET>` when `CRON_SECRET` is set in the project environment.
- The route accepts `Authorization: Bearer <CRON_SECRET>` and keeps a fallback `x-cron-secret` header for trusted server-side callers outside Vercel Cron.
- Reject unauthorized refresh attempts.
- Avoid returning sensitive refresh details to unauthorized callers.

## Logging and monitoring

- Log enough context to debug failures without logging secrets, raw invite tokens, or full calendar tokens.
- Consider rate limiting for public calendar feed requests.
- Monitor refresh failures and TMDb rate-limit responses.
