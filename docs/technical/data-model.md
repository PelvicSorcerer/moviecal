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
- only_owner_orders BOOLEAN NOT NULL DEFAULT false (always false on a personal list)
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
- position INTEGER NULL (place in the list order; null means not placed yet)
- placed_at TIMESTAMP WITH TIME ZONE NULL (set and cleared with position)
- placed_roughly BOOLEAN NOT NULL DEFAULT false (only with a position)
- UNIQUE(watchlist_id, movie_id)
- UNIQUE(watchlist_id, position), deferrable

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
- user_id UUID NOT NULL REFERENCES users(id)
- display_name TEXT NOT NULL (trimmed, 1–40 characters)
- joined_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp()
- UNIQUE(circle_id, user_id)

friend_circle_invite_links
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- circle_id UUID NOT NULL REFERENCES friend_circles(id)
- token_hash TEXT NOT NULL UNIQUE (SHA-256, lowercase hex)
- created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
- expires_at TIMESTAMP WITH TIME ZONE NOT NULL (at most seven days after created_at)
- revoked_at TIMESTAMP WITH TIME ZONE NULL
- UNIQUE(circle_id) WHERE revoked_at IS NULL

friend_circle_counted_lists
- member_id UUID NOT NULL REFERENCES friend_circle_members(id)
- membership_id UUID NOT NULL REFERENCES watchlist_memberships(id) ON UPDATE CASCADE
- watchlist_id UUID NOT NULL (the list that was chosen)
- PRIMARY KEY (member_id, membership_id)

push_devices
- token TEXT PRIMARY KEY (Apple's device token, lowercase hexadecimal, up to 512 characters)
- user_id UUID NOT NULL REFERENCES users(id)
- created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
- confirmed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()

theater_checks
- id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id) (so one row at most)
- checked_at TIMESTAMP WITH TIME ZONE NOT NULL
- playing_tmdb_ids INTEGER[] NOT NULL
- unmatched_titles TEXT[] NOT NULL

home_zips
- user_id UUID PRIMARY KEY REFERENCES users(id)
- zip TEXT NOT NULL (five digits)

area_checks
- area TEXT PRIMARY KEY (the first three digits of a ZIP code)
- checked_at TIMESTAMP WITH TIME ZONE NOT NULL
- showings_on DATE NOT NULL (the day whose showings were read)
- theaters JSONB NULL (an array; null when the area takes too many lookups to check)

region_theaters
- region TEXT PRIMARY KEY (the first two digits of a ZIP code)
- read_at TIMESTAMP WITH TIME ZONE NOT NULL
- theaters JSONB NOT NULL (an array)

home_zip_checks
- user_id UUID PRIMARY KEY REFERENCES users(id)
- started_on DATE NOT NULL (UTC)
- checks INTEGER NOT NULL (more than 0)

seat_notes
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- user_id UUID NOT NULL REFERENCES users(id)
- theater_id TEXT NOT NULL (the showtimes source's own, no spaces, up to 100 characters)
- theater_name TEXT NOT NULL (up to 120 characters)
- auditorium TEXT NOT NULL (trimmed, single spaces, 1–40 characters)
- layout TEXT NULL (up to 1,000 characters)
- rows TEXT NOT NULL (up to 100 characters)
- best_row TEXT NULL (up to 40 characters)
- UNIQUE(user_id, theater_id, lower(auditorium))

vote_theater_lookups
- user_id UUID PRIMARY KEY REFERENCES users(id)
- looked_up_on DATE NOT NULL (UTC)
- lookups INTEGER NOT NULL (more than 0)

showtimes_lookups
- id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id) (so one row at most)
- read_at TIMESTAMP WITH TIME ZONE NOT NULL
- left_this_week INTEGER NOT NULL

friend_plans
- id UUID PRIMARY KEY (chosen by the caller)
- circle_id UUID NOT NULL REFERENCES friend_circles(id)
- movie_id BIGINT NOT NULL REFERENCES movies(id)
- started_by UUID NULL REFERENCES friend_circle_members(id) ON DELETE SET NULL
- picked_time_id UUID NULL, with id REFERENCES friend_plan_times(plan_id, id)
- created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()

friend_plan_people
- plan_id UUID NOT NULL REFERENCES friend_plans(id)
- member_id UUID NOT NULL REFERENCES friend_circle_members(id)
- answer TEXT NOT NULL DEFAULT 'none' ('none', 'times' or 'not_this_time')
- going BOOLEAN NULL (null until a time is picked)
- PRIMARY KEY (plan_id, member_id)

friend_plan_times
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- plan_id UUID NOT NULL REFERENCES friend_plans(id)
- theater_name TEXT NOT NULL
- starts_at_local TIMESTAMP WITHOUT TIME ZONE NOT NULL (the theater's clock)
- time_zone TEXT NOT NULL
- format, city, source, booking_url, tickets_url TEXT NULL (links need a source)
- auditorium TEXT NULL (1–40 characters; needs a source)
- created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
- UNIQUE(plan_id, lower(theater_name), starts_at_local, lower(coalesce(format, '')))

friend_plan_marks
- plan_id UUID NOT NULL
- time_id UUID NOT NULL, with plan_id REFERENCES friend_plan_times(plan_id, id)
- member_id UUID NOT NULL, with plan_id REFERENCES friend_plan_people(plan_id, member_id)
- PRIMARY KEY (time_id, member_id)

watchlist_member_names
- membership_id UUID PRIMARY KEY REFERENCES watchlist_memberships(id)
- watchlist_id, user_id UUID NOT NULL (whose place it was when they chose the name)
- display_name TEXT NOT NULL (trimmed, 1–40 characters)

watchlist_votes
- id UUID PRIMARY KEY DEFAULT gen_random_uuid()
- watchlist_id UUID NOT NULL UNIQUE REFERENCES watchlists(id)
- item_ids UUID[] NOT NULL (the `watchlist_items` offered, in order)
- started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp()
- place TEXT NOT NULL DEFAULT 'home' (`home` or `theater`)
- zip TEXT NULL (private; five digits; this and the next two only with `theater`, and required then)
- day DATE NULL (the starter's calendar day)
- showings JSONB NULL (private: item id to that movie's showings)

watchlist_vote_people
- vote_id UUID NOT NULL REFERENCES watchlist_votes(id)
- membership_id UUID NOT NULL REFERENCES watchlist_memberships(id)
- user_id UUID NOT NULL (whose place it was when they were asked)
- answers JSONB NOT NULL DEFAULT '{}' (private: item id to `yes`, `fine` or `no`)
- finished_at TIMESTAMP WITH TIME ZONE NULL
- PRIMARY KEY (vote_id, membership_id)

watchlist_own_places
- item_id UUID NOT NULL REFERENCES watchlist_items(id)
- user_id UUID NOT NULL (private: each person's own order)
- watchlist_id UUID NOT NULL
- position INTEGER NOT NULL
- placed_at TIMESTAMP WITH TIME ZONE NOT NULL
- placed_roughly BOOLEAN NOT NULL DEFAULT false
- PRIMARY KEY (item_id, user_id)
- FOREIGN KEY (watchlist_id, user_id) REFERENCES watchlist_memberships(watchlist_id, user_id)
- UNIQUE(watchlist_id, user_id, position), deferrable

watchlist_picks
- watchlist_id UUID PRIMARY KEY REFERENCES watchlists(id)
- item_id UUID NOT NULL
- picked_by UUID NULL REFERENCES watchlist_memberships(id) ON DELETE SET NULL
- picked_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp()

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

- A circle is separate from watchlists: it gives nobody access to a list. Interest in a movie is having it, unwatched, on your personal list or on a shared list you chose to count (MOV-657, below).
- A person can be in up to 10 circles since MOV-691 (below). The migration's own comments still say one, because an applied migration is never edited.
- The person in charge is the member with the earliest `joined_at`, ties broken by `friend_circle_members.id`. It is never stored. Anything that says who is in charge must use this same rule.
- Signed-in clients write only through these functions, those that name a circle (MOV-690, below) and those for one more circle (MOV-691, below). Each acts as the JWT subject. Those that work on an existing circle use that person's first one:

  | Function | Who | Returns |
  | --- | --- | --- |
  | `create_friend_circle(circle_name, member_name)` | anyone in no circle | the circle's id |
  | `rotate_friend_circle_invite_link(new_token_hash)` | person in charge | when the new link expires; a null hash only revokes, and returns null |
  | `join_friend_circle(invite_token_hash, member_name)` | anyone in no circle, or already in this one | `joined`, `circle_id`, `circle_name`; no row for an unavailable link |
  | `leave_friend_circle()` | any member | false if they were in no circle |
  | `remove_friend_circle_member(target_member_id)` | person in charge | false if nobody in the circle has that id |
  | `friend_circle_shared_movies()` | any member | `movie_id`, the `member_ids` who also want to see it, and `already_known` (below) |
  | `current_friend_circle_id()` | anyone | their first circle, or null |

- No function renames a circle, changes a member's name, or previews a link, and signed-in clients can't do these directly. The server does them with the service role, after checking the caller (`src/lib/friends`).
- Refusals: `42501` not allowed (the same for someone in no circle), `22023` a bad name or hash, `MC001` already in a circle, `MC006` already in 10 (MOV-691, below), `MC002` the circle has its 20 people.
- Every function that writes to an existing circle locks its row `FOR UPDATE` first (joining locks the person before it, see MOV-691), so changes to one circle happen one at a time. Joining rechecks the link and counts the members under that lock.
- Replacing the link does not remove anyone. Removing someone does not replace the link, so a person who still has a live link can join again until it is replaced. The API replaces it first when it removes someone.
- An `AFTER DELETE` trigger on `friend_circle_members` deletes a circle with nobody left, and its link goes with it. It takes the same lock, so two last people going at once can't leave an empty circle. It also covers account deletion, which removes the membership through the foreign key.
- If an account deletion and another change to one of its circles deadlock, Postgres cancels one; nothing is half done, and it can be tried again. That includes two accounts that share two circles and are deleted at once.
- To undo it, a new migration drops the three tables and these functions. Undo everything below that refers to circles or members first.

Counted lists (MOV-657, `20261227150000_mov_657_counted_lists.sql`):

- The personal list always counts and is never stored. A row in `friend_circle_counted_lists` means that one person counts one shared list; no row means off, which is how every shared list starts.
- A choice belongs to a place in the circle and a membership of the list. Leaving or being removed from either, deleting the list and deleting the account all delete it through the foreign keys, so joining again starts off. The account-deletion handover keeps the memberships of those who stay, and so their choices.
- Signed-in clients can't touch the table. They use two functions, which act as the JWT subject in their first circle:

  | Function | Who | Does |
  | --- | --- | --- |
  | `set_friend_circle_list_counts(target_watchlist_id, counts)` | anyone in a circle, for a shared list they are an accepted member of | Turns the list on or off for them. Repeating it changes nothing. |
  | `current_friend_circle_counted_list_ids()` | anyone | The shared lists they count. |

- Shared movies use the same conditions (`shared_movies_in_friend_circles()`): the membership is accepted, is still theirs and is still for the list that was chosen. A friend is named once for a movie, however many of their lists have it.
- **`already_known`** is true when, for every friend named on the movie, some shared list with that movie is counted by both that friend and the caller. Those movies are no news to the caller, so the Friends tab leaves them out; a movie's own page still names everyone.
- Refusals: `42501` for no circle, a personal list, a list they aren't an accepted member of and one that doesn't exist, all alike, so a caller that must tell these apart also reads the circle; `22023` when `counts` is null; `55P03` when they are leaving the list or the circle at this very moment, so nothing changed and it can be tried again.
- Choosing waits for the circle's lock only, and takes the member and the membership with `NOWAIT`, for the reason given under movie plans. If deleting an account and removing the same person from the circle deadlock, Postgres cancels one, as above.
- To undo it, a new migration drops the two functions and the table, and puts back `friend_circle_shared_movies()` from MOV-636.

Naming the circle (MOV-690, `20261228210000_mov_690_name_the_circle.sql`):

- This prepared for several circles per person (MOV-688). Since MOV-704 the server uses the ones that name a circle for everything in the table, also for someone's first circle. It no longer calls the ones beside them.
- **The first circle** is the one a person joined earliest, ties broken by member id. In the database `current_friend_circle_id()` alone decides it, and every function without a circle acts on it. The server orders a person's circles by the same rule (`listOwnCircles` in `src/lib/supabase/friends.ts`), so change both together. App builds up to 17 can't name a circle, so those functions stay.
- These name the circle, and do in it what the function without one does. They have names of their own because, as overloads, a call that lost its circle would act on the first one instead of failing.

  | Function | Beside | Difference |
  | --- | --- | --- |
  | `current_friend_circle_ids()` | `current_friend_circle_id()` | every circle, in the order they joined; the read policies use it |
  | `rotate_named_friend_circle_invite_link(target_circle_id, new_token_hash)` | `rotate_friend_circle_invite_link` | none |
  | `remove_named_friend_circle_member(target_circle_id, target_member_id)` | `remove_friend_circle_member` | none |
  | `leave_named_friend_circle(target_circle_id)` | `leave_friend_circle` | returns nothing, and refuses where the other returns false |
  | `set_named_friend_circle_list_counts(target_circle_id, target_watchlist_id, counts)` | `set_friend_circle_list_counts` | none |
  | `named_friend_circle_counted_list_ids(target_circle_id)` | `current_friend_circle_counted_list_ids` | refuses where the other returns nothing |
  | `all_friend_circles_shared_movies()` | `friend_circle_shared_movies` | every circle: `circle_id` as well, one row for each circle and movie, matched and `already_known` inside that circle |

- A circle the caller isn't in and one that doesn't exist get the same `42501`, without a lock or a wait, so neither the answer nor its timing tells them apart.
- `start_friend_plan()` finds the circle itself: that of the plan if the id is already in use, else that of the people asked, because a member id belongs to one circle. The other plan functions find the caller's member through the plan's own circle, and `current_friend_plan_ids()` goes through every place the caller has.
- The locks are those described for each function above and below. Old and new share one body, except for starting a plan, which has one function.
- To undo it, a new migration puts back the functions and the two policies from MOV-636, MOV-643 and MOV-657, and drops the ones added here. No data is involved. Undo MOV-691 first.

Several circles (MOV-691, `20261228220000_mov_691_several_circles.sql`):

- A person can be in up to 10 circles, once in each. Circles know nothing of each other: someone in two is two members with two ids, names, sets of counted lists and sets of plans, and nothing a friend can read says that they are the same person.
- These let a person into one more circle:

  | Function | Beside | Difference |
  | --- | --- | --- |
  | `create_another_friend_circle(circle_name, member_name)` | `create_friend_circle` | works for someone in fewer than 10 circles, and refuses with `MC006` at 10 |
  | `join_another_friend_circle(invite_token_hash, member_name)` | `join_friend_circle` | the same |

- `create_friend_circle()` and `join_friend_circle()` still refuse anyone who is in any circle, with `MC001`, because app builds up to 17 know one circle.
- Joining a circle they are already in changes nothing and returns `joined` false, also at 10. An unavailable link gives no row, also at 10. At 10, a full circle gives `MC006`, not `MC002`.
- **All four take a lock on the person before they count that person's circles**, so a person's own creates and joins happen one at a time, whichever functions they use. It is an advisory transaction lock on the account id (`lock_friend_circle_actor()`), because someone in no circle has no row to lock. It comes before the circle's lock, always: nothing that holds a circle may wait for it. Leaving, removing and deleting an account don't take it, because they only make room.
- To undo it, a new migration puts back `create_friend_circle()` and `join_friend_circle()` from MOV-636 and the unique `user_id`, and drops the rest. The constraint can't come back while anyone is in two circles, so decide first which of their places to delete.

Movie plans (MOV-643, `20261227050000_mov_643_movie_plans.sql`):

- A plan is for one movie and some of one circle. The people in it are circle members, so leaving, being removed and deleting an account clear someone's place, answer and marks from every plan through the foreign keys. Times they added stay. A plan goes when it is cancelled or its circle ends.
- Whoever started a plan manages it. Once they are gone, `started_by` is null and the person in charge of the circle, by the rule above, can see and manage it. That alone doesn't put them in the plan, so they can't answer or go unless they were asked.
- Signed-in clients read the four tables through row level security, and write only through these functions. Each acts as the JWT subject:

  | Function | Who | Does |
  | --- | --- | --- |
  | `start_friend_plan(new_plan_id, target_movie_id, asked_member_ids, new_times)` | anyone in a circle | Asks one or more others, all in one circle of the caller's, and returns the times' ids. The caller makes up the plan's id. Sending the same request again returns the same ids and makes no second plan. |
  | `add_friend_plan_times(target_plan_id, new_times)` | anyone in the plan | Returns their ids in the order given, also after a pick. |
  | `answer_friend_plan(target_plan_id, marked_time_ids, not_this_time)` | anyone in the plan | Replaces their whole answer. No times and false takes it back. |
  | `pick_friend_plan_time(target_plan_id, target_time_id)` | who manages it | Picks or changes the time. Exactly those who marked it are going. Picking the same time again changes nothing. |
  | `set_friend_plan_going(target_plan_id, target_time_id, is_going)` | anyone in the plan | Drops out or joins. Names the time the person saw, so that it can't count for another one picked meanwhile. |
  | `cancel_friend_plan(target_plan_id)` | who manages it | Deletes the plan. |
  | `current_friend_plan_ids()` | anyone | The plans they can see; the read policies use it. |

- `new_times` is an array of 1 to 50 objects with `theater_name`, `starts_at_local` (`YYYY-MM-DDTHH:mm`, no offset), `time_zone` (a name Postgres knows) and optionally `format` and `city`. A plan holds 50 times. The same theater, time and format is one time, whatever its capitals; the city doesn't count, because a typed-in time has none.
- **Links and the source are refused there.** The server writes `source`, `booking_url`, `tickets_url` and `auditorium` itself, with the service role, on the ids it got back, after finding the showing in its own lookup. If that second step fails, the time is simply without them.
- Refusals: `42501` not allowed, also for a plan that doesn't exist; `22023` bad input, including someone outside the circle, people from two circles or a time of another plan; `MC003` more than 50 times; `MC004` a time is picked, so answers are closed; `MC005` that isn't the picked time; `55P03` someone in the plan is leaving at this very moment, so nothing changed and it can be tried again.
- The database doesn't know when a time is past or a plan is over. Whoever calls the functions checks that.
- Each function locks the plan first (`start_friend_plan` the circle), so a mark is either counted by a pick or refused with `MC004`. **After that first lock a function must not wait for anything.** Leaving locks the circle and then the member's rows, and deleting an account does it the other way around, so a function that held a plan and waited could deadlock with either and make it fail. Rows of people are taken with `NOWAIT`, which is where `55P03` comes from.
- To undo it, a new migration drops the four tables and these functions. No other table refers to them.

Phones that get notifications (MOV-661, `20261227180000_mov_661_push_devices.sql`):

- A row in `push_devices` means that a phone gets one account's notifications. A phone has one signed-in person, so it belongs to the account that registered it last. The rows go with the account.
- `confirmed_at` is when the app last said that the phone still wants them. `created_at` starts again when the phone moves to another account.
- Only the service role can touch the table or call its functions. **It must always pass the account of the caller it checked.**

  | Function | Does |
  | --- | --- |
  | `register_push_device(target_user_id, device_token)` | Adds the phone, moves it from another account, or confirms it again. Then drops the account's phones confirmed longest ago, beyond 10. `23503` when the account is gone. |
  | `forget_push_device(target_user_id, device_token)` | Deletes the phone if it is that account's. Does not say whether it was. |

- Name a token only in a function call, never in a PostgREST filter: a filter puts it in the request's address, and addresses are logged. To delete a phone only if it wasn't confirmed again meanwhile, filter by `user_id` and the exact `confirmed_at` that was read.
- One account's registrations take turns, by an advisory lock, so two new phones at once can't leave 11.
- To undo it, a new migration drops the two functions and the table. Nothing refers to them.

Which movies are playing (MOV-685, `20261228200000_mov_685_theater_checks.sql`):

- `theater_checks` holds the latest complete answer to which movies have showtimes ahead in US theaters. Only the service role can touch it. See `docs/technical/showtimes.md`.
- To undo it, a new migration drops the table. Nothing refers to it.

Home ZIP codes and what plays near them (MOV-762, `20261230020000_mov_762_home_zips.sql`):

- A row in `home_zips` is the home ZIP code a person saved. No row means none. Row level security gives a signed-in person their own row and nobody else's, so routes read and change it with the caller's own client. The row goes with the account.
- The service role can only read `home_zips`, to know which areas to check. Whether a ZIP code exists is for the server to check; the database only wants five digits. A refused row's values can be in a database error, so never log its text.
- `area_checks` has the latest check of each area. Each theater in `theaters` is `{ latitude, longitude, tmdb_ids, unmatched_titles }`, with what it shows on `showings_on`. An empty array means that nothing plays there that day. Null means that the area takes too many lookups to check, so nothing is known.
- `region_theaters` has the theaters that exist in each region, as `{ zip, latitude, longitude }` with the theater's own ZIP code.
- Only the service role can touch those two tables, and they say nothing about who asked. An area or region is one row: replace it with one upsert, so that a reader never sees half of it. The database checks that `theaters` is an array, not what is in it.
- To undo it, a new migration drops the three tables. That deletes every saved home ZIP. Nothing refers to them.

Checks started by a new home ZIP code (MOV-771, `20261230170000_mov_771_home_zip_checks.sql`):

- `home_zip_checks` has one row for each person who started a check, with the latest day and how many that day. `claim_home_zip_check(person, limit)` counts one more, or returns false at the limit; it is one statement, so requests at once can't pass it together. The row goes with the account.
- `showtimes_lookups` has how many of the week's API Cinéma lookups were left when a check last asked. A row from before this Monday (UTC) says nothing.
- Only the service role can touch either.
- To undo it, a new migration drops the function and both tables. Nothing refers to them.

Best seats (MOV-792, `20270101060000_mov_792_seat_notes.sql`):

- A row in `seat_notes` is what one person wrote down about one auditorium of a theater. Row level security gives a signed-in person their own rows and nobody else's, so routes read and change them with the caller's own client. The service role can't touch the table. The rows go with the account.
- A person can have 200 notes. One more is refused with `MC014`, and a second one for the same auditorium of a theater, whatever its capitals, with `23505`. Anything else that doesn't fit is `23514`, or `23502` if it is missing. Only an update by `id` changes a note: an upsert can't name the unique index, and `id` and `user_id` can't change. An error can hold what the person wrote, so never log its text.
- Store the auditorium without the word "Auditorium", or "11" and "Auditorium 11" are two. The database doesn't drop it; the server does (MOV-793). Extra spaces are refused.
- `theater_id` is the `id` of a theater in the showtimes answer, such as `api-cinema-123`. Another source has another id for the same theater, so AMC's theaters change when AMC's own times take over.
  - To move the notes, a migration sets `theater_id` from the old id to the new one; `theater_name` helps to match the two. Where a person already has a note for that auditorium under the new id, the unique index refuses the move, so leave that row as it is or merge the two. Never delete it unseen.
- `friend_plan_times.auditorium` is what the showtimes source gives for a plan's time. Only the service role can write it, together with `source`, as it does the links. The functions for plans refuse it from a client.
- To undo it, first put back server code that doesn't use it. Then a new migration drops the table, `limit_seat_notes()` and the column. That deletes every note. Nothing refers to them.

Tonight's vote (MOV-714, `20261229010000_mov_714_tonights_vote.sql` and `20261229020000_mov_714_vote_places_unchanged.sql`):

- People on a shared list each answer yes, fine or no for some of its movies. Clients can't touch the four tables. They use these functions, which act as the JWT subject and need an accepted membership of the shared list:

  | Function | Does |
  | --- | --- |
  | `set_watchlist_member_name(target_watchlist_id, member_name)` | Sets the caller's own name on the list. |
  | `shared_list_people(target_watchlist_id)` | Everyone on it: `membership_id`, `display_name` or null, `is_you`. |
  | `start_watchlist_vote(target_watchlist_id, asked_membership_ids, target_movie_ids)` | Starts a vote with the caller and one or more others, and ends the last pick. If one is open, returns that instead, with `started` false. |
  | `read_watchlist_vote(target_watchlist_id)` | The open vote or null (`WatchlistVote` in `database.ts`). A member who wasn't asked sees who was, and no movies. |
  | `save_watchlist_vote_answers(target_vote_id, new_answers)` | Saves `{"<movie id>": "yes"}` and so on. Movies not named keep their answer; ones not in the vote are skipped. |
  | `finish_watchlist_vote(target_vote_id)` | Needs an answer for every movie. |
  | `add_watchlist_vote_movies(target_vote_id, target_movie_ids)` | Once everyone has finished, adds movies and opens the vote again for all. Earlier answers stay. |
  | `end_watchlist_vote(target_vote_id)` | Deletes the vote and its answers. False if the caller has no such open vote. Leaves the pick. |
  | `set_watchlist_pick(target_watchlist_id, target_movie_id)`, `read_watchlist_pick(target_watchlist_id)` | Tonight's pick, with or without a vote, by any member. |

- Only people in the vote can save, finish, add or end. Which movies to offer, how to rank them and whether people have names is up to the server (`src/lib/watchlist-vote`, MOV-715).
- Answers are never returned to anyone else, and the service role can't read them. Totals come once everyone has finished. If someone leaves or is removed, their answers go and the vote stops waiting for them, so whoever saw the totals before and after can work out what they said. Removing the people who haven't finished opens the totals of those who have. With two people left, each can always work out the other's.
- A vote is over 12 hours after it started, when it is ended, or with fewer than two people left. A pick is over after 12 hours or when a new vote starts. Rows that are over stay, unread, until the next vote or pick, or until the list goes.
- A place counts only while the membership is accepted and still for the same account and list, because a list's owner can update memberships. While someone in a vote has a place that doesn't count, the vote is over, so changing one for a moment opens no totals.
- Refusals: `42501` not allowed, also for a list or vote that doesn't exist; `22023` bad input, or a person or movie not on the list; `MC007` the vote is over; `MC008` everyone has finished, so answers are closed; `MC009` not everyone has, so no movies can be added; `MC010` a movie has no answer yet; `55P03` someone is leaving at this moment, so try again.
- Each function waits only for its first lock, the list or the vote, and takes rows of people with `NOWAIT`, for the reason given under movie plans.
- To undo it, a new migration drops the four tables and the functions the migration names in its last section. Nothing else refers to them but MOV-775, below, whose helpers go too.

Votes for a theater (MOV-775, `20261231010000_mov_775_home_or_theater_vote.sql` and `20261231020000_mov_775_vote_gaps.sql`):

- A vote is for `home` or for a `theater`. Every vote from before is for home, and so is one started without saying. A vote for home reads and works as described above.
- Two functions take more, all optional, so calls without it still work:

  | Function | Also takes |
  | --- | --- |
  | `start_watchlist_vote` | `vote_place` (`home` or `theater`), and for a theater `near_zip` (five digits), `vote_day` (the starter's day, at most one from today in UTC) and `movie_showings` |
  | `add_watchlist_vote_movies` | `movie_showings`, needed in a theater vote |

- `movie_showings` is `{"<movie id>": [showing, ...]}`, at most 1,000 a movie. A showing is a `WatchlistVoteShowing` in `database.ts`. `starts_at` is the moment and needs an offset; `starts_at_local` is what the theater's clock shows, and nothing is decided by it. Unknown fields are refused. Showings of movies not asked for are skipped.
- **Every movie needs a showing ahead**, or the whole call is refused with `22023`. So are a ZIP code, a day or showings with a vote for home.
- **Running out.** Once a movie's last showing has started, by the database's clock, it counts like one taken off the list: not returned, not in the totals, not needed to finish, and an answer for it is skipped. `offered_watchlist_vote_movies()` alone decides that. Any new function about a vote's movies must go by it.
- `read_watchlist_vote()` adds to a theater vote: `place`, `zip`, `day`, `ran_out` (how many movies ran out and are still on the list) and each movie's `showings` that are still ahead, soonest first. Someone on the list who wasn't asked gets only `place`. A vote for home has none of these keys.
- `set_watchlist_pick()` refuses a movie that ran out in the list's open vote with `MC013`, for everyone on the list.
- When every movie ran out, the vote can still be read, finished, extended and ended. Starting a vote then replaces it, also by someone who wasn't asked. The server learns that without changing anything (`isUnderWay`): it calls `start_watchlist_vote()` for a theater without a ZIP code, which returns a vote under way and otherwise refuses with `22023`. Keep that order.
- **The ZIP code can be someone's home.** Only `read_watchlist_vote()` returns it, to the people asked. The service role can read the other columns, by name, so `select *` is refused. No refusal repeats it. It goes when the vote is ended or replaced or the list is deleted. Like all of a vote, it stays stored, unread, after the 12 hours until one of those happens.
- Anyone on the list can call these functions with showings of their own, as they can with any movie on the list. The database bounds the words and wants `https` links; escape both wherever they are shown.
- `vote_theater_lookups` counts the lookups each person caused, on the latest day (UTC) they did, never where. `claim_vote_theater_lookup(person, limit)` works like `claim_home_zip_check()`, with a limit of five (MOV-778). Only the service role can touch either, and the row goes with the account.
- To undo it, first put back server code that doesn't use it. Then a new migration deletes the votes that are for a theater, gives `save_watchlist_vote_answers()`, `finish_watchlist_vote()`, `read_watchlist_vote()` and `set_watchlist_pick()` their bodies from MOV-714, drops the two changed functions and creates them again as in MOV-714 with their grants, drops the five private helpers, the four columns, `claim_vote_theater_lookup()` and `vote_theater_lookups`, and grants `select` on `watchlist_votes` to the service role. Other votes stay.

List order (MOV-706, `20261229030000_mov_706_custom_list_order.sql`):

- Each list, personal or shared, can have one order, the same for everyone on it. A movie has a place only once someone places it, and placing one never places another. A list is arranged while at least one of its movies has a place. New movies are not placed.
- Sort by `position`, lowest first. The numbers have gaps, so never show them.
- `placed_at` is when someone last placed the movie, also in the spot it already had. `placed_roughly` marks a close call, and any later placement that doesn't say so clears it. Movies shifted by another's move keep both. Nothing records who placed a movie.
- Signed-in clients change the order only through these functions, which act as the JWT subject. The service role can't call them:

  | Function | Does |
  | --- | --- |
  | `place_watchlist_item(target_watchlist_id, target_item_id, after_item_id, roughly)` | Puts one movie right after another placed one, or first when `after_item_id` is null. `after_item_id` must always be sent; `roughly` is false when left out. |
  | `place_watchlist_items_last(target_watchlist_id, target_item_ids)` | Places movies after the last placed one, in the order given, and returns how many. Skips ids that aren't on the list, repeats, and movies that already have a place. |
  | `unplace_watchlist_item(target_watchlist_id, target_item_id)` | Puts one movie back to not placed. Safe to repeat. |
  | `clear_list_order(target_watchlist_id)` | Puts every movie back to not placed, for everyone. Safe to repeat. |
  | `can_change_list_order(target_watchlist_id)` | Whether the caller may use the others. |

- **`can_change_list_order()` alone decides who may.** That is whoever can edit the list, unless its owner chose "only me" (MOV-733, below).
- Refusals: `42501` not allowed, the same for a list the caller isn't on and one that doesn't exist, and without waiting for a lock; `MC011` the movie isn't on the list; `MC012` the movie to go after is gone or has no place; `22023` a movie after itself, or no array. A refused call changes nothing.
- `authenticated` may insert and update only the columns of `watchlist_items` that existed before, by name. **A column added later is closed to clients until a migration grants it.** The service role can still write all of them; server code must use the functions, with the caller's own client.
- A row that is changed to another movie or moved to another list loses its place, by the trigger `unplace_changed_watchlist_item`, so that isn't a way around the functions.
- Each function locks the list's row first, so changes to one order happen one at a time. Adding a movie doesn't wait for it. Removing one doesn't take it, so placing also locks the movie and its neighbour. If a move and a deletion of several of the list's movies at once deadlock, for example with an account, Postgres cancels one; nothing is half done, and it can be tried again.
- The unique position is deferrable, so an insert with `ON CONFLICT` on this table must name its columns.
- To undo it, a new migration drops the five functions, `lock_list_order()`, the trigger and its function, and the three columns, and grants `insert` and `update` on the whole table to `authenticated` again. That deletes every order.

Who can change the list order (MOV-733, `20261229050000_mov_733_order_owner_choice.sql`):

- `watchlists.only_owner_orders` is the owner's choice for a shared list. False, the start for every list, lets everyone who can edit the list change its order. True lets only the owner. `can_change_list_order()` follows it, so it covers placing, unplacing, the first arrangement and clearing.
- Only the owner can change it, through `set_only_owner_orders(target_watchlist_id, only_owner)`, which acts as the JWT subject. Safe to repeat, and it never changes the order. The service role can't call it. Clients still have no update right on the column, and the update trigger refuses it to anyone but the owner as well. A person creating a shared list can set it on the new row, as its owner.
- Refusals: `42501` not the owner, the same for a list that doesn't exist, and without waiting for a lock; `22023` a personal list, or null. A person the choice keeps out gets `42501` from the functions that change the order, as an outsider does, so the server has to look up why.
- It takes the lock that changes to the order take. A move that waited while the owner chose "only me" is refused.
- It doesn't affect anyone's own order, or adding, removing and importing movies. Someone who can edit the list can still remove a movie and add it again, which leaves it without a place.
- When the list passes to a new owner, the choice stays and is theirs.
- Everyone on the list can read the column.
- To undo it, a new migration gives `can_change_list_order()` its earlier body, from MOV-706, and then drops `set_only_owner_orders()` and the column. Everyone who can edit a list can then change its order again.

My order and everyone's order (MOV-728, `20261229040000_mov_728_own_list_order.sql`):

- On a shared list each person can have an order of their own, separate from the list order and from other people's. A row in `watchlist_own_places` is one movie one person placed. No row means not placed yet. `position`, `placed_at` and `placed_roughly` follow the list order's rules above.
- **Nobody can read another person's places.** Row level security gives a signed-in person their own rows, while they are an accepted member. The service role can't read the table, so server code must use the caller's own client.
- Changes go only through these functions, which act as the JWT subject. The service role can't call them:

  | Function | Does |
  | --- | --- |
  | `place_own_watchlist_item(target_watchlist_id, target_item_id, after_item_id, roughly)` | Puts one movie right after another one the person placed, or first when `after_item_id` is null. `after_item_id` must always be sent; `roughly` is false when left out. |
  | `place_own_watchlist_items_last(target_watchlist_id, target_item_ids)` | Places movies after the person's last one, in the order given, and returns how many. Skips ids that aren't on the list, repeats, and movies that already have a place. |
  | `unplace_own_watchlist_item(target_watchlist_id, target_item_id)` | Puts one movie back to not placed. Safe to repeat. |
  | `clear_own_list_order(target_watchlist_id)` | Removes the person's own order. Safe to repeat. |
  | `read_everyones_list_order(target_watchlist_id)` | Everyone's order, or null when there is none. |

- Refusals: `42501` not allowed, the same for a personal list, a list the caller isn't on and one that doesn't exist, and without waiting for a lock; `MC011`, `MC012` and `22023` as for the list order; `55P03` a movie is being removed at this very moment, so nothing changed and it can be tried again.
- Everyone's order has `item_ids`, the movies at least one person placed, in order; `not_placed_item_ids`, the rest, longest on the list first; `order_count`, how many people's orders are in it; and `people_count`, how many people are on the list. It never has places, averages or names. The function reads nobody's watched marks, so the caller hides their own watched movies afterwards.
  - Lowest average place first. A movie someone didn't place counts for them as one below their last one. A tie goes to the movie whose worst place is better, then to the one longest on the list.
  - It is null with fewer than two people's orders, and also while someone with an order is on the list but not accepted. Otherwise a list's owner could unaccept someone for a moment and compare.
- A person's order goes when they leave, are removed or delete their account, and when the list is deleted. A place goes when its movie leaves the list. Foreign keys do all of that. Two triggers cover a membership that is handed to another account or list (`remove_own_places_of_changed_membership`) and a row that becomes another movie or moves to another list (`unplace_changed_watchlist_item_for_people`).
- Each change waits only for the list's row (`FOR SHARE`) and then the caller's membership, so one person's changes happen one at a time and don't hold up other people's. It takes everything else with `NOWAIT`, for the reason given under movie plans. A change to the list order and one to an own order wait for each other.
- To undo it, a new migration drops the two triggers, the table and the functions the migration names in its last section. That deletes every own order. Nothing else refers to them.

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
