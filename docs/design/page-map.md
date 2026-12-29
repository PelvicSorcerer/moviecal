# Page map

Key pages and API routes in the current web app. The shared-list operations below use the signed-in browser session; the additive bearer API is documented in `docs/api/v1-contract.md`.

## Frontend pages

A shared link to any page shows one preview, set in `src/app/layout.tsx` with the picture `src/app/opengraph-image.png`. Only a movie's page has its own, with its title and poster. Invite links must keep the shared one: never put a circle, list or person's name in a preview.

- `/` — product overview with sign-up (while new accounts are open), sign-in and movie search links for signed-out visitors; a welcome with direct Search, Watchlists, Friends, and Calendar settings links for signed-in visitors.
- `/privacy` — public privacy policy, linked from the footer of every page. Change it, and its date, whenever what the app stores or shares changes.
- `/sign-in` — sign-in with email and password, or with Apple or Google when they are available. `?connect=apple` or `?connect=google` signs in and connects that account.
- `/sign-up` — create an account with Apple, Google or an email address. Goes to `/sign-in` while new accounts are closed. The iPhone app opens it without `?next=`, and the sign-up then ends on `/open-app`; every link on this site must carry `?next=`.
- `/open-app` — where a sign-up that began in the iPhone app ends, in whichever browser the emailed link was opened. Says to sign in to the app, with a button that opens it on an iPhone. Asks someone signed out to sign in.
- `/auth/sign-up/check-email` — shown after every email sign-up, the same whether or not the address already has an account. Sends the confirmation email again. Only reachable right after signing up.
- `/auth/sign-up/confirm` — where the emailed link leads: choose a password to finish creating the account.
- `/forgot-password` — ask for a link to choose a new password. Goes to `/sign-in` unless `PASSWORD_RESET_EMAILS` is `on`.
- `/auth/reset-password/check-email` — shown after every request, the same whether or not the address has an account. Sends the email again.
- `/auth/reset-password/confirm` — where the emailed link leads: choose a new password.
- `/auth/apple/new`, `/auth/google/new` — asks someone whose Apple or Google account is new to moviecal whether to create an account or connect the one they have. Only reachable right after that sign-in.
- `/search` — movie search UI. Each result shows which of the visitor's lists it is on, and adds it to or takes it off any list they can edit. A result opens the movie's page. `?list=` holds the list it was opened from: each result then adds to that list in one press, and the page links back to it.
- `/movies/[tmdbId]` — public page for one movie: details, cast, trailer, and IMDb and Letterboxd links. Signed-in visitors also get showtimes, the lists it is on and their watched mark. Someone in a friends circle also sees which friends want to see it. `?from=` holds the list, search or Friends page that the back link returns to. Someone whose friends want to see the movie can plan a time with them there, from showtimes or typed in, or opens the plan that is already running. Someone in several circles gets a row for each circle in which a friend wants to see it, with that circle's friends and its own plan; the form asks only that circle's people, and only one is open at a time.
- `/watchlist` — authenticated index of the signed-in user's personal watchlist and the shared watchlists they belong to. Each row opens a list and says how many movies are left to watch and which comes out next. Shared lists are created here. It shows no list's movies. Someone new sees a welcome with ways to start until they have a movie or a second list, then a tip about the calendar that they can close.
- `/watchlist/[watchlistId]` — authenticated page for one personal or shared watchlist the acting user is authorized to access. The only place a list's movies are shown, sorted and filtered. Each opens the movie's page. `?show=`, `?sort=` and `?filter=` hold the view. With no `?sort=`, or one that names an order that doesn't exist, a list someone has arranged opens on its own order ("Custom order", or "List order" on a shared list), then on the visitor's own order of a shared list, and any other on soonest first, which ends with the movies that are no longer playing in US theaters, most recent first, under "Left theaters". In an order that people made there is no such heading: movies without a place wait at the end under "Not placed yet". "Change order", for anyone who can change the order, turns the list into short rows to drag or move with buttons, where the order can also be cleared. On a list that isn't shared, choosing "Custom order" before there is one opens those rows. A shared list can also have "My order", which only the person who made it sees, and "Everyone's order", which puts people's own orders together, says only how many it is made from, and can't be changed by hand. The sort menu lists each once it exists. "Arrange this list…" there asks "Who is this order for?" ("Make my order", without a question, for someone who can't change the list order). "Help me order", for anyone who can change an order of two or more movies, or place the only one, asks the same question unless one of the person's orders is on screen, then goes in rounds of up to five movies without a place. A round opens on a grid of posters with its suggestions picked: up to two movies that are in theaters or out within two weeks, up to one added in the last two weeks, and the rest at random. It then asks "Which would you rather watch?", at most three times for each. "Skip" leaves a movie without a place, and it isn't suggested again until the page is reloaded. Each movie is saved as soon as it has a place. A round ends with the order so far, with the new ones marked, and "Another 5" or "That's enough for now". Once every movie has a place, a round checks up to five pairs of neighbours instead, close calls first and then the ones placed longest ago, with "Still the right way round?". On a shared list the owner also finds "Who can change the list order", "Everyone on the list" or "Only me", below the members and the invite link. With "Only me", everyone else sees the list order with a line that only the owner can change it, and a move they had already started is refused with the same reason.
- `/watchlist/import` — authenticated page for pasting a plain-text list, reviewing the matched movies, and saving them to an editable watchlist (`?list=` preselects one). An arranged list keeps the pasted order under "Not placed yet".
- `/watchlist/invite/[token]` — authenticated preview and acceptance page for a valid shared-list invitation. On an iPhone or iPad, it and the sign-in page before it also say how to join in the app.
- `/friends` — authenticated start of a friends circle: what friends will and won't see, and the form to start one. Someone in a circle instead gets a row for each of their circles, in the order they joined them, that opens its page, a button to start another (up to 10), their current movie plans, marked New or Updated until opened in that browser, the movies they and their friends in any circle all want to see, each movie once, and, once for each circle, a question about which lists to compare there. Someone in several circles sees which circle each plan and movie is with. `?notice=left` or `?notice=gone` says why they were brought here from a circle's page.
- `/friends/circles/[circleId]` — authenticated page for one of the visitor's circles: who is in it, which of the visitor's shared lists to compare ("Lists to compare"), changing their name and leaving. `#lists-that-count` leads to the lists. The person in charge also gets the invite link, renaming and removing. Goes to `/friends?notice=gone` for a circle the visitor isn't in, which looks the same as one that doesn't exist.
- `/friends/circle` — the address from when people had one circle. Goes to the page of the one the visitor joined first, or to `/friends` for someone in none.
- `/friends/plans/[planId]` — authenticated page for one movie plan, for the people in it. Someone in several circles sees which one it is with. Before a time is picked: the times, who marked each, and the visitor's answer. After: the time, who is going, dropping out or joining, and the ticket link. Anyone in it can add times until it is over, and whoever runs it can pick, change the time and cancel. `?notice=asked` shows whoever just started it a message for the group chat. The same page says a plan isn't available, whether it was cancelled, never existed or isn't the visitor's to see. It looks up showtimes only once someone opens Add times.
- `/friends/join/[token]` — public page a friends circle's invite link opens in a browser. Signed in, it shows the circle's name, who is in it and what friends see, and joins with a name. Someone in other circles can join too, and someone in 10 is told to leave one first. For a circle the visitor is in already, it goes to that circle's page. It gives one answer for every link that doesn't work. Signed out, it offers signing in or creating an account and coming back, and is the same for any link. Also says how to join in the app and copies the link. Opening it never joins.
- `/settings/calendar` — calendar token management and subscription URL.
- `/settings/account` — authenticated page showing the account's email address and what deleting it does, naming each owned shared list and its next owner, with the delete button. Linked beside Sign out.
- `/account-deleted` — public confirmation after deleting an account, with how to remove moviecal from an Apple or Google account when needed. Goes to `/settings/account` for someone signed in.

## Sign-in routes

- `/auth/sign-in` and `/auth/sign-out` — form `POST` endpoints that set and clear the session cookies.
- `/auth/sign-up` — form `POST` that asks for a new account and its confirmation email.
- `/auth/sign-up/resend` — form `POST` that sends the confirmation email again.
- `/auth/sign-up/finish` — form `POST` that confirms the address, sets the password and signs in.
- `/auth/reset-password` — form `POST` that asks for the reset email.
- `/auth/reset-password/resend` — form `POST` that sends it again.
- `/auth/reset-password/finish` — form `POST` that uses the link, saves the password and signs in.
- `/auth/apple`, `/auth/google` — form `POST` that starts signing in with that provider.
- `/auth/apple/callback`, `/auth/google/callback` — `GET` that the provider returns to. Apple's also finishes deleting an account.
- `/auth/delete-account` — same-origin form `POST` that deletes the signed-in account, by way of Apple when the account uses it. `apple=skip` leaves Apple out.
- `/auth/apple/create`, `/auth/google/create` — form `POST` that keeps the new account and signs in.

## API routes

- `/.well-known/apple-app-site-association` — public file that tells iOS which links open the app: `/watchlist/invite/…` and `/friends/join/…` only.
- `/api/movies/search?q=` — server-side movie search proxy backed by TMDb.
- `/api/watchlist` — authenticated `GET` and `POST` watchlist operations. `POST` may target a specific authorized watchlist with `watchlist_id`; otherwise it falls back to the actor's personal watchlist.
- `/api/showtimes` — authenticated `GET` for when one movie plays near a ZIP code on a day. See `docs/technical/showtimes.md`.
- `/api/watchlist/import/match` — authenticated `GET` that suggests movies for one line of a pasted list. It writes nothing.
- `/api/watchlist/shared` — authenticated `POST` endpoint for creating a shared watchlist owned by the current user.
- `/api/watchlist/shared/[watchlistId]` — `PATCH` to rename a shared watchlist, available to the owner and any accepted editor.
- `/api/watchlist/shared/[watchlistId]/invite` — owner-only `POST` to generate or rotate a secret invitation URL.
- `/api/watchlist/invite/accept` — authenticated `POST` to accept a valid invitation as an editor.
- `/api/watchlist/shared/[watchlistId]/members/[membershipId]` — owner-only `DELETE` to remove a member.
- `/api/watchlist/shared/[watchlistId]/membership` — `DELETE` for an editor to leave a shared watchlist (owners are refused).
- `/api/watchlist/shared/[watchlistId]` — owner-only `DELETE` to permanently delete a shared watchlist. Cascades its items, memberships, and invite links; refuses a personal watchlist and any non-owner caller without mutating anything.
- `/api/watchlist/shared/[watchlistId]/people`, `/people/me`, `/one-phone-vote`, `/pick`, `/vote` and what is under it — names, movies to vote on by passing one phone around, tonight's pick and tonight's vote, for anyone on the list. They give the same answers and `code`s as the routes of the same name under `/api/v1/watchlists/{id}` (`docs/api/v1-contract.md`). No page uses them yet.
- `/api/watchlist/[id]` — authenticated `DELETE` watchlist operation scoped to the requested `watchlist_id` target when present, or the actor's personal watchlist otherwise.
- `/api/watchlist/[id]/place` and `/api/watchlist/order`, both with `?watchlist_id=` — change the list's own order. `/api/watchlist/[id]/own-place` and `/api/watchlist/own-order` do the same to the visitor's own order of a shared list, and to nobody else's: `PUT` puts a movie after another or at the top, `DELETE` puts it back to not placed; `POST` places several last, `DELETE` clears the order, for everyone when it is the list's. `PATCH` on `/api/watchlist/order` is the owner's choice of who can change the list's order. The same answers and `code`s as the routes of the same name under `/api/v1/watchlists/{id}` (`docs/api/v1-contract.md`).
- `/api/friends/circles` — `GET` every friends circle the visitor is in, the one they joined first at the top, and `POST` to start one, also for someone in others. The friends routes give the same answers and `code`s as `/api/v1/friends/circles` (`docs/api/v1-contract.md`), except as said below.
- `/api/friends/circles/join` — `POST` that joins the circle behind an invite link, with the token and the visitor's name in the body.
- `/api/friends/circles/[circleId]` — `GET` one of them, or `null`, and to the person in charge whether it has a live invite link; `PATCH` to rename it (in charge only).
- `/api/friends/circles/[circleId]/me` — `PATCH` to change the visitor's name in this circle, `DELETE` to leave it.
- `/api/friends/circles/[circleId]/lists` — `GET` the visitor's shared lists, each with whether it counts in this circle.
- `/api/friends/circles/[circleId]/lists/[watchlistId]` — `PUT` to turn one on or off for the visitor in this circle.
- `/api/friends/circles/[circleId]/invite` — in-charge-only `POST` that makes the invite link, replacing any earlier one.
- `/api/friends/circles/[circleId]/members/[memberId]` — in-charge-only `DELETE` that removes someone and replaces a live invite link.
- `/api/friends/plans` — `GET` the visitor's current movie plans, `POST` to start one under an id the page made up, so that asking again makes no second plan.
- `/api/friends/plans/[planId]` — `GET` one movie plan, `DELETE` to cancel it (only whoever runs it).
- `/api/friends/plans/[planId]/answer` — `PUT` the visitor's whole answer: the times they marked, or not this time.
- `/api/friends/plans/[planId]/times` — `POST` more times, for anyone who can see the plan.
- `/api/friends/plans/[planId]/pick` — `PUT` the time, or another one (only whoever runs the plan).
- `/api/friends/plans/[planId]/going` — `PUT` whether the visitor is going to the picked time.
- `/api/calendar/[token]` — public tokenized calendar feed endpoint returning `text/calendar`.
- `/api/cron/refresh-releases` — protected scheduled release-date refresh endpoint.
