# Showtimes

The Showtimes button on a list shows when a movie plays nearby, with links to the theater's booking pages. The website and the iOS app both have the screen.

- `GET /api/showtimes?tmdb_id=&zip=&date=` needs a signed-in session. It asks every configured source and returns `{ sources: [{ source, status, theaters }] }`. The shapes are in `src/lib/showtimes/shared.ts`.
- `GET /api/v1/showtimes` is the same lookup for the iOS app, with a bearer token. The app's screen is `ios/Moviecal/Features/Showtimes`, and its copy of the rules below is `ShowtimesRules`. Both routes go through `src/lib/showtimes/lookup.ts`, so they share the cached answers. See `docs/api/v1-contract.md`.
- One source failing (`status: "unavailable"`) does not hide the others.
- A service's limit has its own status, so a screen never passes it off as "no showtimes" or an outage: `limit-reached` for a long one, with `resetsAt`, and `busy` for one that passes within minutes. A source throws `ShowtimesBusyError` for the second.
- With no source configured, the button is hidden and both routes answer 503.
- A ZIP code used for a search stays in the browser's local storage, or in the app's preferences until sign-out. It is sent with each search and is not saved on the server beyond the cached lookup of its coordinates. A home ZIP is saved with the account; see below.
- Both show the button for movies that are playing, by the server's own checks. On lists, a home ZIP narrows that to movies playing nearby. Showing a list or a movie looks nothing up. See below.
- The app keeps each day's answer while its screen is open, so going back to a day asks nothing. Try Again asks again.

## Home ZIP and current location

The server part is MOV-763. The website's screens are MOV-765, and the app's are MOV-766 and MOV-770.

On the website (`src/app/watchlist/showtimes-panel.tsx`, `src/app/home-zip-client.ts`, and the Account page's `home-zip.tsx`):

- The Account page sets, changes and removes the home ZIP. A ZIP the browser remembers is offered as the value, and saved only when the person saves it.
- The showtimes panel, on lists, the movie page and movie plans, asks for the home ZIP each time it opens, so it never starts from an old one. If that fails, it works as without a home ZIP, but doesn't offer to save one.
- With a home ZIP, another ZIP or the current location lasts until the panel closes, and nothing is written to the browser's storage. Without one, the last ZIP is remembered in the browser, and the panel offers to save it as home.
- The browser is asked for the location only when "Use my current location" is tapped. Every failure opens the ZIP field with a message.

- `GET`, `PUT` and `DELETE /api/home-zip` read, save and remove the signed-in person's home ZIP. `/api/v1/home-zip` is the same for the app. They share `src/lib/api/home-zip.ts`, and the bodies and refusals are in `docs/api/v1-contract.md`.
- A page reads it with `readHomeZip` in `src/lib/supabase/home-zips.ts`, with the person's own client.
- A ZIP code has to be in the `us-zips` package, which also gives the coordinates API Cinéma lookups use. It has the ZIP codes of areas, so one for a single company or for PO boxes can be missing.
- `POST /api/nearest-zip` and `/api/v1/nearest-zip` turn a latitude and longitude into the closest ZIP code by the middle of its area (`findNearestZip` in `src/lib/showtimes/zip-codes.ts`). No other service sees the location, and it is neither saved nor logged.
- With no ZIP code's middle within 30 miles, the answer is a refusal. That covers Toronto, and also a few empty places such as parts of Nevada and Alaska, so the message doesn't claim that the person is abroad. A place just across the border, such as Tijuana or Vancouver, gets the closest US ZIP code.
- Screens never put a location in an address, because addresses are logged, and round it to about a kilometer (two decimals) before sending it.

## Best seats in the iOS app

A person's own notes about where to sit in each auditorium (MOV-795). What is saved and the rules for matching are under "Best seats" in `docs/api/v1-contract.md`.

- `BestSeats` holds all of them in memory, never on disk, and sign-out clears it. The showtimes sheet reads them once when it opens, and Settings when its page opens.
- Each time shows its auditorium when the source gives one, and the person's rows there. Every theater has "Best Seats", with the layouts on top, for theaters that give no number.
- A time stays one link. Its number can't be tapped by itself, because that would be too easy to hit instead of the time. The theater's "Best Seats" offers to add the auditoriums in those showtimes that have no note.
- A movie plan's page shows the picked time's auditorium, and the person's rows there (MOV-796). When the auditorium isn't known and they have notes for the theater, it offers "Best Seats" with the layouts. Both say that only they can see them, because the rest of the page is shared. A plan has only the theater's name, so the notes are found by name. The notes are read when the page opens with a picked time, when a time is picked, and on pull to refresh.
- Tonight's vote shows neither. It shares the theater view, without the notes.

## Best seats on the website

The same notes and words as in the app (MOV-797), in `src/app/best-seats`. The rules for which rows a showing gets are in `src/lib/seat-notes.ts`.

- `useBestSeats` reads all notes once when the showtimes panel, a plan's picked time or the Account page is on screen, and keeps them only there. Two of them on one page share each change.
- The panel shows each time's auditorium and the person's rows under it, and "Best seats" under every theater, on lists, the movie page and plans. Tonight's vote shows neither.
- A plan's picked time shows its auditorium and, only to this person, their rows. When the auditorium isn't known, it offers their notes for that theater. A plan's time has no theater id, so the theater is found by name, and nothing is shown when two have that name.
- When the notes can't be read, the showtimes stay, with a message and a way to try again.
- The Account page lists every theater with notes. A new theater is added from showtimes only, because that is where its id comes from.

## Which movies are playing

Each movie is sent with a `theaterStatus` (`readTheaterStatus` in `src/lib/showtimes/theater-status.ts`, MOV-685). The website and the iOS app offer Showtimes by it and `nearHome`, below, and put movies under "Left theaters" by it. On the Friends page and tab, "In theaters now" is for `playing` movies that are out:

| Status | Meaning | Showtimes | "Left theaters" |
| --- | --- | --- | --- |
| `playing` | showtimes ahead somewhere in the US, advance sales included | yes | no |
| `upcoming` | not out yet or undated, and nothing on sale | no | no |
| `left` | out, and a check since then found no showtimes | no | yes |
| `unknown` | out, but no check can tell | by `showtimesDates`, below | no |

- The answer covers the whole US. A movie can be `playing` with no theater near the person; `nearHome`, below, tells.
- `GET /api/cron/refresh-theaters` asks API Cinéma for every movie with showtimes ahead (`/v1/movies?playing=true`) and replaces the one row in `theater_checks`. That takes a request for each 200 movies, an estimated 10 in December 2026. TMDb's "now playing" is no use here: it goes by release dates.
- Vercel calls it daily at 06:00 UTC, on production only. It asks when there has been no check since the last Monday or Thursday, so a failed check is tried again the next day.
- It gives up, and keeps the last answer, when a page is missing or short, when the total is missing or changes between pages, or when fewer than 40 of the week's 100 requests would be left for people.
- After eight days without a check, `playing` becomes `unknown`. `left` stays, because movies rarely come back.
- A few movies at the source have no TMDb id yet. A released movie with the same title is `unknown`, not `left`.
- On the free plan, theaters are read again every one to three days, so the answer can lag by about that long, plus the time since the check.

## Which movies play near home

Each movie that has a `theaterStatus` also has `nearHome` (`readNearHome` in `src/lib/showtimes/near-home.ts`, MOV-769): whether it plays within 30 miles of the home ZIP code of the person asking, and the day of the check that says so. On the website (MOV-767) and in the iOS app (MOV-768):

- A list leaves Showtimes out for a `no`. `yes` and `unknown` go by `theaterStatus` alone.
- The movie page of a `no` says "No showtimes found near 72712", when that was checked, and that the movie is playing elsewhere in the US. "Check showtimes" opens the usual panel, with another ZIP and the current location in it. When the home ZIP can't be read, the page is as for `unknown`; the app first falls back to the one it last knew.
- A new home ZIP reloads the list or movie page that is open. It shows the US-wide answer until the area's check is done, and the new one the next time it loads.
- Siri's Find Showtimes looks up any movie playing in the US, because the person asked for it by name.
- "Release date: soonest" (MOV-772, and MOV-773 in the app) puts a `no` that is out by today, on the person's own clock, under "No showtimes found nearby", most recent first. That is below everything that plays nearby, is coming or has no date, and above "Left theaters". A `no` that isn't out yet, with tickets on sale elsewhere, stays among what is coming.
- A `no` whose run is over goes under "Left theaters" instead (MOV-786), because a theater too far away to go to doesn't matter. A list's answer (`getWatchlistDetail`) then has `theaterStatus` `left` beside the `no` (`hasLeftNearHome`), so the app needs no rule of its own. It is over once its first US home release has come, or today is past its `showtimesDates`. A newer one may still come near, so it stays under "No showtimes found nearby". The movie page and everything else keep the US-wide status.
- "Start with all, soonest first" saves that same order, except in a shared list's own order. There `nearHome` is left out, and a `left` with a `no` counts as `playing`, because everyone on the list sees the result (MOV-787 in the app).
- The other sorts, the Friends page, votes and movie plans never look at `nearHome`.

| Status | Meaning |
| --- | --- |
| `yes` | A theater within 30 miles shows it on the day that was read. |
| `no` | It is `playing` in the US, or `unknown` only because a movie with its title is playing and the source doesn't say which one, and was out by the day that was read, every area with a theater within 30 miles has a check no older than eight days, at least half of the theaters within 30 miles have showings stored, and none of them lists it, by TMDb id or by the title of a movie without one. |
| `unknown` | Anything else: no home ZIP, an old or missing check, an area that is too big, showings missing for most theaters nearby, a movie that isn't out yet. Go by `theaterStatus` then. |

A theater without stored showings may be closed for the season or for good, or its chain's program may be late. One of those can't block a `no`, or a closed drive-in would keep every movie nearby `unknown` for good. When most are missing, late programs are the likely reason, and the answer is `unknown`.

**The check** (`src/lib/showtimes/check-areas.ts`) runs in the same daily cron call, after the US check, and when someone saves a new home ZIP code.

- An area is the first three digits of a ZIP code, and a region the first two. `/v1/movies` can't be asked about a place, so a check reads every showing in an area on one day (`/v1/showtimes`, 50 per lookup). People in one area share its check.
- Theaters across an area's edge count. The theaters of each region around a home ZIP (`/v1/cinemas`) are read at most once in 30 days, and say which areas have one within 30 miles. A region the source has no theaters for says nothing, so it gives `unknown`.
- An area is due when it has had no check since the last Monday or Thursday, so a new or failed one is read the next day. It reads the next Tuesday or Saturday, today included: Tuesday on Mondays, Saturday on Thursdays. From 12:00 UTC on, today doesn't count, because its first showings may be over and not listed.
- An area that needs more than 10 lookups is given up after its first one, and left alone for 30 days. A home ZIP near it can't get a `no`, so other areas that only matter to such home ZIPs aren't read either. Big metros therefore stay `unknown`.
- **Lookups.** The US check goes first, and on a day it is due and fails, no area is read. Areas checked longest ago go first. A check that would leave people fewer than 40 lookups of the week's 100 isn't made. Area checks stop 6 earlier, because on a day without a US check only a lookup tells how many are left, and Monday to Wednesday another 15 earlier, for Thursday's US check.
- **On a new home ZIP** (MOV-771). When `PUT home-zip` changes the ZIP code, the server answers, then reads the areas near it (`checkAreasNearNewHome`, in `after`). It only reads what no stored check can answer: an area checked within eight days, a region read within 30, and an area known to be too big are reused. Whatever it leaves out, the daily run covers.
  - Each person can start three such checks a day (UTC). One that needs no lookup doesn't count. `claim_home_zip_check` counts them.
  - The same lookups are kept as in the daily run, and 15 more while today's US check is due and not made yet. Every check stores how many lookups it was told are left (`showtimes_lookups`), so that once there are too few, saves stop asking until the next week.
  - Only in production. Previews and local servers share the lookups, but have their own database.
  - Its log lines say `Area near a new home ZIP: 5 lookup(s), …` without the area, because they stand beside the person's request.
- An incomplete check changes nothing stored. The log has one line for each region and area with its lookups, such as `[showtimes] Area 727: 5 lookup(s), 6 theaters on 2027-01-02.`, and never a ZIP code or a person. Vercel's free plan keeps logs for an hour.
- AMC theaters in this source count, whether or not `AMC_API_KEY` is set. A theater whose place the source doesn't know counts as being in the middle of its ZIP code.
- Requests to API Cinéma hold the area or region and the day, and nothing about a person.
- An answer never says whose check it came from. Someone who saves a ZIP code and gets an answer before the next check can still tell that its area was already being checked for somebody.

The home ZIP is read with the person's own client. The calendar feed and the nightly refresh have no signed-in person, so they never read one.

## Which movies still play tonight

`findStillPlaying` in `src/lib/showtimes/tonight.ts` (MOV-777) takes a ZIP code, a day and movies, best first. It gives those that still have a showing to come that day, with theaters and times. It is for picking a movie to go out for, so it never goes by `theaterStatus` or `nearHome`, which can be days old. Tonight's vote for a theater uses it (MOV-778, `src/lib/watchlist-vote/theater.ts`).

- **A showing counts** when the source lists it as this movie, at a theater within 30 miles by the theater's own place, and it starts in 15 minutes or later. Removed showings, and theaters without a place or a time zone, are left out. Each showing has the local time and the exact moment.
- **Movies without a TMDb id** (MOV-789). A movie not found by its TMDb id can still be listed nearby by title only. A title alone never counts, because another movie can have it: the title is looked up (one lookup, kept 12 hours), and the rules of the showtimes screen decide (`judgeListings` in `title-listings.ts`; see "API Cinéma" below). When they can't, the movie is in `notChecked`.
  - Where the areas were read, only a title that a theater nearby lists, with a showing to come, is looked up. At most three titles a question, best movies first.
  - In a big metro, the stored US check says which titles to look up. That comes after every movie was asked for by TMDb id, within the same 16 lookups, and takes one more for each of up to three listings. Without a check from the last eight days, a movie not found is in `notChecked`.
  - A movie more than 90 days from its release isn't looked up, because its title could never decide. It is in `notChecked`.
  - A movie found by TMDb id isn't looked up either, so a theater that only lists it by title is missing from its times.
- **The day** is a calendar day on each theater's clock, so a showing at 12:30 AM belongs to the next one.
- **Areas are read, not movies.** It reads the rest of the day for every area (three ZIP digits) with a theater within 30 miles, 50 showings per lookup. It asks from an hour before the time by the sun, which is never later than a clock in the US, because the source doesn't say a theater's time zone beforehand. For 72712 a whole day took 5 lookups and an evening 3 (2026-12-31).
- The theaters around come from the stored region lists. One that is missing or a month old is read and stored.
- **When the areas take more than 10 lookups together** (big metros), it asks for each movie instead, in the order given, and only for those that are `playing` or `unknown`. It searches like the showtimes screen: the first two ZIP digits, or 10 km around when there are more than 400 showings. It stops at eight movies found or 16 lookups. A theater within 30 miles in another region (two ZIP digits), such as Manhattan from Jersey City, isn't searched, so a movie not found then is in `notChecked`. An area the home ZIP checks know to be too big isn't tried. With only one or two movies on a list it still reads areas, because that answer serves the next question too.
- **Kept for 12 hours** in the Next.js data cache, for each area and day, or each movie in a big metro (`kept-answers.ts`). More movies, a second question or a neighbor then cost nothing. What has started since is left out when the answer is used. Failed or partial reads aren't kept.
- **AMC.** With `AMC_API_KEY`, AMC's own times replace the source's for AMC theaters, for movies AMC gives the same IMDb id as TMDb. That takes the same few AMC requests however many movies there are. It never adds a movie that wasn't found at API Cinéma. When AMC fails, or doesn't know the movie's IMDb id, the source's times stay. AMC is asked about its five nearest theaters, as on the showtimes screen, so a movie that only a sixth one shows is missed.
- **The answer** is `found`, `limit-reached` with `resetsAt`, `busy`, `unavailable`, `unknown-zip` or `too-many-lookups`. An empty `found` means that nothing plays for certain. `notChecked` has the movies it can't tell about, such as those after the first eight in a big metro, those not found in one that spans regions, or a title that can be another movie's. When it found nothing and something is unchecked, the answer is `unavailable` or `limit-reached`.
- **Lookups.** It may use those kept for people, except the last 10 of the week, and it stores how many are left. The showtimes screen doesn't store its own, so the stored number can be too high. One lookup then corrects it, and is the most that can come out of the last 10.
- The log has the number of lookups, never the ZIP code, area, movies or person.
- **A daily limit per person.** `mayStart` is asked once, right before the first lookup, and not when kept answers are enough or the week has none left. A no gives `too-many-lookups`, unless kept answers found something. A vote allows five such searches a day (UTC), counted by `claim_vote_theater_lookup()`. A search that then fails still counts.
- **In a vote**, the showings are stored with it: up to 100 a movie, the nearest theaters first. Opening, answering and finishing never search. Starting one, asking for more movies and a vote on one phone do. The ZIP code goes from the request to the database and nowhere else: no log, address or notification has it.

## Which movies may have showtimes

`showtimesDates` is an estimate, used while the status is `unknown` and by versions of the iOS app that don't know the status. The days run from 30 before the release date to 90 after it, cut short by what TMDb says about the movie's US releases (MOV-671):

- **Only home releases** (digital, disc or TV): never.
- **Only a limited run in theaters, and a home release:** until the home release, or for two weeks from the last limited date if that is later. Ray Gunn opened in a few theaters on 2026-12-04 and on Netflix on 2026-12-18, so its last day is 2026-12-17.
- **A wide run:** all 90 days, also after a home release. Big movies are often in theaters and for sale at home at once.
- **No US release types on TMDb:** all 90 days. Many smaller movies have none.

A premiere counts as neither. A stored movie gets its US releases when it is added and from the nightly refresh. The iOS app and Siri go by the same status and days (`TheaterRun` in `ios/Moviecal/Models/Showtimes.swift`).

## Movie plans

A friend can offer a showing as a time in a movie plan (MOV-644, `src/lib/friends/plan-times.ts`).

- The app sends which showing it was and the search it came from. The server runs that search again, normally from the cache, and copies the theater, time, format, links and auditorium from its own answer, so a link or an auditorium that an app made up never reaches anyone. A showing it can't confirm is saved as sent, without links or an auditorium.
- Only starting a plan and adding times do this, for at most 14 different days and ZIP codes per request. Opening, answering and picking never search.
- A plan with times from a source that requires a credit carries that credit. The ZIP code is not saved.
- Showings have no time zone, so the phone's is saved with the time. For a theater across a zone line the time shown is still right, but when it counts as past is off by the difference.

## Auditoriums

A showing has an `auditorium` when its source gives one (MOV-794), in the source's own words, such as "Auditorium 11". Otherwise it is `null`. Never work it out from a time, a format or a layout.

- API Cinéma gives it as `room`, in the answers the app already asks for, so it takes no extra lookup. Checked on 2027-01-01 with the first 50 of 231 showings in area 727: all 37 at the four Malco theaters had one, and all 13 at AMC Fiesta Square had `null`. Two at Malco Rogers Towne matched Malco's own schedule.
- It is always `null` for AMC's own times until MOV-798.
- A movie plan's time keeps it. One over 40 characters is left out, not cut. In a plan, the same theater, time and format is one time. When one request offers it in two auditoriums, the plan has none for it. When someone offers it again later, it keeps what it had.
- **A plan's time has no theater id, only the theater's name.** To find a person's seat notes for it, compare that name with `theater_name` of their notes, ignoring capitals. If notes of more than one `theater_id` have that name, show none of their rows with the time, because it can't be told which theater it is.
- Votes don't have it.

## Adding a source

Write a `find` function that returns the shared shapes, add its id and name in `shared.ts`, and list it in `src/lib/showtimes/sources.ts`. A source that requires a credit gets an entry in `SHOWTIMES_CREDITS`, and the screen shows it under the times.

## AMC

- Uses AMC's catalog API with the server-only `AMC_API_KEY`, sent as `X-AMC-Vendor-Key`. The key is for non-commercial use. Ordering and seats need a contract with AMC and are not used.
- Steps: `/v2/location-suggestions` turns the ZIP code into coordinates, `/v2/locations` gives the five nearest open theaters within 30 miles, and `/v2/theatres/{id}/showtimes/{M-D-YYYY}` gives each one's day.
- A showing matches by IMDb id when AMC lists one for the movie (`/v2/movies/views/now-playing` and `/advance`), and otherwise by title.
- Answers are kept in the Next.js data cache: showtimes 30 minutes, movies 6 hours, theaters a day, ZIP codes a week. Errors are not cached.
- AMC's limits are not known. A `429` is answered as `busy`.
- AMC's developer site refuses automated visitors, so this was built from search excerpts of its documentation and from public client code. Check it against live answers when the key first works.

## API Cinéma

- Covers most other US theaters, Malco included, with the server-only `API_CINEMA_KEY`. Terms: https://api-cinema.com/en/terms. The free plan is for non-commercial use, allows one account per person, and requires a visible credit with a link.
- The limit is 100 requests a week, reset on Monday at 00:00 UTC, and 50 showings per request. Every deployment shares it, previews included. Past it, the source answers `limit-reached`, with that Monday as `resetsAt`. There is also a limit of 60 requests a minute, answered as `busy`.
- Steps: one `/v1/showtimes` search by TMDb id, day and the first two digits of the ZIP code, up to eight pages. Most movies take one request; a new blockbuster around Memphis took seven. If there are more than 400 showings, it searches 10 km around the ZIP code instead, the widest circle the free plan allows, up to four pages, and the screen says that some theaters are missing. Theaters more than 30 miles away are left out.
- **Movies without a TMDb id.** Some theaters list a movie under a title that the source hasn't matched to TMDb, and a search by TMDb id misses them. When the latest US check has the movie's title among those, the search also looks the title up (`/v1/movies`, one request, kept 12 hours for everyone) and then asks for the showings of up to three such entries, one request each. A title alone can be another movie, so it only counts when the movie also plays under its own TMDb id, no other movie with that title is playing, its release is within 90 days, and the year and length the theater gives fit. Next to another movie with the title, told by its year, a listing that gives neither doesn't count.
- **`isUncertain`.** With no theater nearby, the answer says so when it can't be sure: a title that may be this movie, a listing ruled out only by its length, a title the US check has but the search doesn't, or a search that only looked close by. The website, the iPhone app and Siri then say that the movie may still be playing. If the search by title fails and nothing was found, the whole source counts as failed.
- With no theater within 30 miles, the closest one in that answer is returned as `nearestFarther`, which costs no request. The screen shows it when no source has a nearby theater. It is the nearest within the two-digit ZIP area only, and there is none after a too-wide search. AMC itself is only asked about theaters within 30 miles.
- Theaters just across a two-digit ZIP boundary are missed: a search from Memphis (38) does not find West Memphis (72).
- ZIP code coordinates come from the `us-zips` package, so no other service sees the ZIP code.
- AMC theaters are left out when `AMC_API_KEY` is set, because AMC's own times are fresher.
- Answers are kept for 12 hours. Theaters themselves are read again every one to three days.
- Checked on 2026-12-24: 31 Malco theaters are listed, and the times sampled matched another listing. Malco showings have no booking page of their own, so the screen links to the theater's ticket page instead.
