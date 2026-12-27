# Data model

Suggested tables (Postgres / Supabase)

users
- id UUID PRIMARY KEY (from Supabase auth)
- email (managed by Supabase)

movies (cached TMDb metadata)
- id SERIAL PRIMARY KEY
- tmdb_id INTEGER UNIQUE NOT NULL
- title TEXT NOT NULL
- release_date DATE NULL
- raw_json JSONB (full TMDb payload)
- updated_at TIMESTAMP WITH TIME ZONE DEFAULT now()

watchlists
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- owner_user_id UUID NOT NULL REFERENCES users(id)
- kind TEXT NOT NULL CHECK kind IN ('personal', 'shared')
- name TEXT NOT NULL
- created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
- updated_at TIMESTAMP WITH TIME ZONE DEFAULT now()
- UNIQUE(owner_user_id) WHERE kind = 'personal'

watchlist_memberships
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- watchlist_id UUID NOT NULL REFERENCES watchlists(id)
- user_id UUID NOT NULL REFERENCES users(id)
- role TEXT NOT NULL CHECK role IN ('owner', 'editor')
- invited_by_user_id UUID NULL REFERENCES users(id)
- created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
- accepted_at TIMESTAMP WITH TIME ZONE NULL
- UNIQUE(watchlist_id, user_id)

watchlist_invite_links
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- watchlist_id UUID NOT NULL REFERENCES watchlists(id)
- created_by_user_id UUID NOT NULL REFERENCES users(id)
- token_hash TEXT NOT NULL UNIQUE
- created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
- expires_at TIMESTAMP WITH TIME ZONE NULL
- revoked_at TIMESTAMP WITH TIME ZONE NULL

watchlist_items
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- watchlist_id UUID NOT NULL REFERENCES watchlists(id)
- user_id UUID NULL REFERENCES users(id)
- movie_id INTEGER REFERENCES movies(id)
- added_at TIMESTAMP WITH TIME ZONE DEFAULT now()
- UNIQUE(watchlist_id, movie_id)

watched_movies
- user_id UUID NOT NULL REFERENCES users(id)
- movie_id BIGINT NOT NULL REFERENCES movies(id)
- watched_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
- PRIMARY KEY (user_id, movie_id)

friend_circles
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- name TEXT NOT NULL (trimmed, 1–80 characters)
- created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()

friend_circle_members
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- circle_id UUID NOT NULL REFERENCES friend_circles(id)
- user_id UUID NOT NULL REFERENCES users(id) UNIQUE
- display_name TEXT NOT NULL (trimmed, 1–40 characters)
- joined_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp()

friend_circle_invite_links
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- circle_id UUID NOT NULL REFERENCES friend_circles(id)
- token_hash TEXT NOT NULL UNIQUE (SHA-256, lowercase hex)
- created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
- expires_at TIMESTAMP WITH TIME ZONE NOT NULL (at most seven days after created_at)
- revoked_at TIMESTAMP WITH TIME ZONE NULL
- UNIQUE(circle_id) WHERE revoked_at IS NULL

calendar_tokens
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- user_id UUID REFERENCES users(id) UNIQUE
- token TEXT NOT NULL UNIQUE
- created_at TIMESTAMP WITH TIME ZONE DEFAULT now()

Notes
- `watchlists` is the durable ownership boundary. Personal and shared watchlists use the same table; current sharing uses memberships and hashed invite links, while further collaboration work may add schema constraints where needed.
- Every user can own exactly one `personal` watchlist. Shared watchlists use the same owner field, but they do not inherit any friend or contact model assumptions.
- `watchlist_memberships` is the authorization primitive for access. Accepted membership rows unlock read/write access through RLS; this is intentionally separate from any future social graph.
- `watched_movies` is private to each person. RLS lets a signed-in user read, add, and delete only their own rows; other members of a shared list can never see them. A mark is tied to the movie rather than to a `watchlist_items` row, so it applies on every list the person can see and survives removing the movie from one. There is no update privilege: a mark is added or removed, and adding it again keeps the first `watched_at`.

Ownership invariants (enforced in the database by `20260924000000_mov_330_watchlist_ownership_invariants.sql`, not only in application code):

- `watchlists.kind` is immutable after creation, and so is `watchlists.owner_user_id` while the owner has an account, for every role including `service_role`. There is one exception, the account-deletion handover below. Nobody can transfer a list while keeping their account.
- **Account-deletion handover (MOV-613, `20261226160000_mov_613_shared_list_handover.sql`).** When an `auth.users` row is deleted, each shared list it owned passes to the accepted member with the earliest `accepted_at`, ties broken by membership id. Pending members are never chosen. The new owner's membership becomes `role = 'owner'`, the departing one is removed, and the name, movies, and other members stay. A shared list with no other accepted member and the personal list are deleted, and so are the departing person's invite links.
  - Whatever tells people who the next owner will be must use this same rule.
  - It is an `AFTER DELETE` trigger, so it is part of the deletion: if it fails, the account and everything in it remain. The update trigger allows the new owner only because the old owner's `auth.users` row is already gone, which no caller can fake.
  - Its name, `"Hand_over_shared_watchlists"`, matters. Postgres fires triggers in name order, and this one must come before the foreign keys' `RI_ConstraintTrigger_a_…` cascades, which would otherwise delete the lists first. The migration refuses to install if it does not.
  - It locks the list first, like invite rotation and acceptance, then the next owner's account, then their membership. If two operations still deadlock, Postgres cancels one; nothing is half done, and it can be tried again.
  - To turn it off, replace the body of `hand_over_shared_watchlists()` with `return null` in a new migration. The role that runs migrations can create a trigger on `auth.users` but not drop one.
- A personal watchlist cannot be deleted. It disappears only with its owner's account, which the delete trigger recognises because the `auth.users` row is already gone from the transaction's snapshot by the time the cascade fires. The `authenticated` DELETE policy is also narrowed to `kind = 'shared'`, so an interactive attempt is filtered rather than raised.
- The owner's own `watchlist_memberships` row is permanent, always `accepted`, always `role = 'owner'`, and cannot be moved to another user or another watchlist. It is also the only row for that watchlist permitted to hold `role = 'owner'`. This matters because `can_edit_watchlist()` reads memberships: deleting or demoting that row used to silently revoke the owner's own edit access.
- `authenticated` holds `UPDATE (name)` on `watchlists` and nothing more, so the only column any interactive caller can name in an update is `name`. `updated_at` is stamped by the update trigger, which is unaffected by column privileges. An accepted editor reaches that column through a rename-only RLS policy on shared watchlists; the trigger additionally compares whole rows, so a column added later stays closed until it is deliberately opened.
- Shared-list rename has one domain entry point, `renameSharedWatchlist` (`src/lib/watchlist/shared.ts`), for every transport (cookie and bearer routes call it; neither re-implements the rule). It authorizes the owner or an accepted editor, refuses pending invitees, outsiders, and personal lists, normalizes the name (trimmed, whitespace collapsed, 1–80 characters), and then calls `WatchlistRepository.renameWatchlist`. That repository method writes with the acting user's client, never the service role, so RLS and the update trigger remain a second gate. Concurrent renames are one `UPDATE` each: the last successful write wins, and list reads and invite previews read the stored name.
- `ensure_personal_watchlist_for_user()` refuses an authenticated caller that passes anyone else's id. A null `auth.uid()` — service role, cron, migrations, psql — remains the trusted server-only path.
- The authenticated RPC helpers `is_watchlist_owner()`, `is_active_watchlist_member()`, and `can_edit_watchlist()` bind their user argument to `auth.uid()`, so callers cannot probe another user's ownership or membership.
- `watchlist_invite_links` stores hashed invite tokens, not raw tokens. Links expire within seven days of creation. A partial unique index permits one unrevoked row per list; the authenticated-owner `rotate_watchlist_invite_link` RPC locks the parent list and atomically revokes/replaces or revokes only. Invite links are bearer credentials and must not expose broader user or watchlist discovery.

Friends circles (MOV-636, `20261227040000_mov_636_friend_circles.sql`):

- A circle is separate from watchlists: it gives nobody access to a list. Interest in a movie is having it on your personal list, unwatched, so nothing about interest is stored here.
- The unique `user_id` is what keeps a person in one circle, also when they join two at once.
- The person in charge is the member with the earliest `joined_at`, ties broken by `friend_circle_members.id`. It is never stored. Anything that says who is in charge must use this same rule.
- Signed-in clients write only through these functions. Each acts as the JWT subject, on that person's own circle:

  | Function | Who | Returns |
  | --- | --- | --- |
  | `create_friend_circle(circle_name, member_name)` | anyone in no circle | the circle's id |
  | `rotate_friend_circle_invite_link(new_token_hash)` | person in charge | when the new link expires; a null hash only revokes, and returns null |
  | `join_friend_circle(invite_token_hash, member_name)` | anyone in no circle, or already in this one | `joined`, `circle_id`, `circle_name`; no row for an unavailable link |
  | `leave_friend_circle()` | any member | false if they were in no circle |
  | `remove_friend_circle_member(target_member_id)` | person in charge | false if nobody in the circle has that id |
  | `friend_circle_shared_movies()` | any member | `movie_id` and the `member_ids` who also want to see it |
  | `current_friend_circle_id()` | anyone | their circle, or null; the read policies use it |

- No function renames a circle, changes a member's name, or previews a link, and signed-in clients can't do these directly. The server does them with the service role, after checking the caller (`src/lib/friends`).
- Refusals: `42501` not allowed (the same for someone in no circle), `22023` a bad name or hash, `MC001` already in a circle, `MC002` the circle has its 20 people.
- Every function that writes to an existing circle locks its row `FOR UPDATE` first, so changes to one circle happen one at a time. Joining rechecks the link and counts the members under that lock.
- Replacing the link does not remove anyone. Removing someone does not replace the link, so a person who still has a live link can join again until it is replaced. The API replaces it first when it removes someone.
- An `AFTER DELETE` trigger on `friend_circle_members` deletes a circle with nobody left, and its link goes with it. It takes the same lock, so two last people going at once can't leave an empty circle. It also covers account deletion, which removes the membership through the foreign key.
- If an account deletion and another change to its circle deadlock, Postgres cancels one; nothing is half done, and it can be tried again.
- To undo it, a new migration drops the three tables and these functions. No other table refers to them.

Shared-list creation and RETURNING policy audit (MOV-407):

- `createSharedWatchlist` calls the real repository's `createWatchlist`, which uses the actor's authenticated client for `INSERT ... RETURNING` (`insert().select().single()`). The `watchlists` SELECT policy checks `owner_user_id = auth.uid()` directly so a just-inserted owner row passes without a self-referential table scan. The accepted-member branch remains `is_active_watchlist_member(id, auth.uid())`; owner UPDATE/DELETE policies and ownership invariants are unchanged.
- A STABLE helper querying `watchlists` cannot see the new row within the INSERT command's snapshot. The owner-membership AFTER trigger cannot make that row visible to RETURNING's earlier policy check either. Keep ownership checks on the returned row's columns for creation.
- `watchlist_memberships` SELECT checks its own `user_id` directly or calls `is_watchlist_owner(watchlist_id, auth.uid())` against the already-existing parent watchlist. It never scans the membership being inserted or updated. Invite acceptance writes through the `accept_watchlist_invite` SECURITY DEFINER RPC (MOV-332), executable only by `authenticated`. It joins the JWT subject, locks the parent list `FOR SHARE` (the rotation RPC takes `FOR UPDATE` on the same row), rechecks the link under that lock, and inserts or accepts a pending membership with `ON CONFLICT … WHERE accepted_at IS NULL`, so an accepted membership is never rewritten. Authenticated owner insert/update RETURNING is also covered by the real-stack test.
- `watchlist_invite_links` SELECT calls `is_watchlist_owner(watchlist_id, auth.uid())` against that same existing parent, with no scan of the new/updated invite row. Creation and revocation use a caller-scoped RPC so RLS and its owner check both apply; authenticated owner insert/update RETURNING is tested too.
- `test/shared-watchlist-creation.real-stack.test.ts` creates disposable signed-in accounts and drives both the domain/repository and `POST /api/watchlist/shared` without mocks. It asserts returned rows, fresh-client persistence, owner membership, rename, accepted versus pending membership reads, and cross-user refusals. Run with the real-stack lane against local Supabase or the documented `moviecal-ci-dev` project. A target allowlist refuses any other endpoint before creating clients; missing infrastructure fails this regression instead of silently skipping it.

Shared-list deletion persistence contract (relied on by `deleteSharedWatchlist`, MOV-373):

- Permanent deletion of a shared list is a **single** `DELETE` against `watchlists`. `watchlist_items`, `watchlist_memberships`, and `watchlist_invite_links` all reference `watchlists (id) ON DELETE CASCADE`, so items, memberships, and stored invite-token hashes are removed in the same transaction. There is no application-level multi-step teardown to leave half-finished, and no orphaned access can survive a partial failure.
- The delete runs through the **RLS-scoped user client**, never the service-role client, so the `owners can delete shared watchlists` policy is an independent second refusal behind the domain's ownership check. `authenticated` keeps its `DELETE` privilege on `watchlists`; MOV-330 narrowed only `UPDATE`.
- The statement additionally pins `owner_user_id` and `kind = 'shared'`, so it stays owner-scoped and personal-list-safe even when the repository was built with an elevated client — the calendar-feed and cron paths do exactly that for their read-only work.
- A cascade is a referential action, not a user statement: it is not filtered by the child tables' RLS policies, and the membership-invariant trigger recognises it because the parent `watchlists` row is already gone from the transaction's snapshot when the child trigger fires. That is the same discriminator the account-deletion case uses.
- A delete that matches no row (wrong owner, personal list, already deleted) affects nothing and is reported to the caller as not-found, never as a second success.
- `watchlist_items.watchlist_id` is the real ownership link. `watchlist_items.user_id` remains as a temporary compatibility bridge for the current personal-watchlist app path and is null for shared rows.
- Existing personal watchlist rows migrate by creating one owned personal watchlist per current user row set, then backfilling `watchlist_items.watchlist_id` without changing saved movies.
- Store `release_date` on `movies` to make feed generation fast.
- Use an index on `movies.tmdb_id`, `watchlist_items.watchlist_id`, `watchlist_memberships.user_id`, and `watchlist_invite_links.watchlist_id` for efficient joins.
