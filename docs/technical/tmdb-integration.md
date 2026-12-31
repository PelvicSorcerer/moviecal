# TMDb integration

API usage
- Use TMDb Search for discovery and TMDb Movie Details for accurate release_date data.
- Keep the TMDb API key server-side only; never publish it in the frontend or repo.
- Web search accepts `GET /api/movies/search?q=title&page=2`, with an optional integer `page` from 1 to 500 (default 1). Invalid pages return HTTP 400 with an `error` string.
- Responses contain normalized `results`, `page`, `totalPages` (capped at TMDb's 500-page limit), and `totalResults`. Missing or invalid TMDb totals fall back to the page's result count. The web UI shows the total match count, falling back to the loaded count if a response omits the total and never showing fewer than the loaded count. It explicitly loads subsequent pages, de-duplicates movies by TMDb ID, and preserves loaded results for retry after a paging failure. Legacy responses without paging metadata remain single-page results.
- `searchMoviesPage` exposes paging metadata; `searchMovies` preserves the array-only contract used by `/api/v1/movies/search`.

"and" and "&"
- TMDb ignores "&" in a search but matches "and" as a word, so "pride and prejudice" puts Pride & Prejudice (2005) on page 2 (checked live 2026-12-28).
- When a search has "and" between words, `src/lib/tmdb/client.ts` also searches without it, at the same time. Films with "&", "+" or a comma where "and" was typed are added, or moved up, to where that answer ranks them, but only when their title has the typed words side by side. Other films found for the typed text keep their order.
- This covers page 1 of `/api/movies/search`, all of `/api/v1/movies/search` (the iOS app and Siri), and matching for import when no year is given. It costs one more TMDb request, and if that request fails the typed results are returned alone.

Near-miss titles
- TMDb needs every typed word to be in the title (any order) and accepts an unfinished word only at the end. `src/lib/movie-title.ts` builds looser searches around that: one without small words and with the last ending trimmed, then up to three that each put one shortened word last.
- `GET /api/movies/search` uses them on page 1 when the typed text finds at most one page and no film with that title. Added films count in `totalResults`. A failed looser search leaves the typed results as they are.
- `GET /api/watchlist/import/match` and `GET /api/v1/movies/match` use them when no result is clearly meant (both through `src/lib/watchlist/import-match.ts`). `/api/v1/movies/search` does not use them.

Movie page
- `GET /api/v1/movies/{tmdbId}`, the website's movie page and `GET /api/movies/{tmdbId}` use `getMoviePageDetails`: details, credits, videos and release types in one call (`append_to_response=credits,videos,release_dates`), with the same cache, retries and time budget as the other requests.
- Its answer is never stored. `getMovieDetails`, whose raw answer goes into the `movies` table, asks for `release_dates` only and keeps the US ones, which decide whether a movie may have showtimes (`docs/technical/showtimes.md`).
- Directors are the `credits.crew` entries whose `job` is `Director`. The cast is the first 15 named entries of `credits.cast`.
- The trailer is the first entry in `videos.results` with `site` `YouTube`, `type` `Trailer` and an 11-character video `key`, preferring those with `official` set. The server builds the link itself.
- TMDb sends `0` or an empty string for some values it does not know; both become `null`.

Watching at home
- `getHomeViewing` asks for `release_dates` and `watch/providers` in one call (`append_to_response`). Votes use it to choose movies; the rule is in `docs/api/v1-contract.md`, "Which movies". The request names only the movie.
- `watch/providers` has `results.US` with a `link` and, only where there are any, the lists `flatrate` (subscriptions), `free`, `ads`, `rent` and `buy`. A movie nobody offers in the US has no `US`.
- **Preorders are listed under `buy`**, not marked as such. Checked live 2026-12-31: Wild Horse Nine, out at home on 2027-01-05, had one `buy` provider and nothing else. So `buy` alone doesn't count for a movie that came out within a year.
- On the same day, all 180 dated movies on people's lists were checked. 160 of the 169 that were out could be watched at home, and each had a US provider besides `buy`, also those without a stored home release. The seven that were only in theaters had none, and neither had one from 1987.
- The short answer is kept in memory for a day, because providers are updated daily. The full one, with every country, isn't kept.
- The providers come from JustWatch. TMDb's documentation requires naming JustWatch as the source and revokes access otherwise. The website's footer does.

Caching and rate limits
- Cache search results and movie details in the local movies table (raw_json + release_date) to limit TMDb calls.
- Refresh cached release_date with the refresh job (Vercel Cron) rather than on every calendar request.
- Server-side search and detail requests retry network failures, HTTP 429, and HTTP 5xx, with at most three attempts total. Other HTTP errors (including 404) and invalid JSON are not retried.
- Backoff uses equal jitter: 125–250 ms before the second attempt and 250–500 ms before the third. On 429, a non-negative integer `Retry-After` in seconds overrides backoff, capped at two seconds; invalid values fall back to backoff.
- One ten-second budget covers fetching, response-body parsing, and delays across all attempts. The deadline aborts in-flight fetches and rejects even if an injected fetch ignores abort. A retry is skipped if its delay cannot fit in the remaining budget.
- Public errors remain unchanged: 404 is `Movie not found.` (404), exhausted 429 is `TMDb is temporarily unavailable.` (503, with `"code": "rate_limited"` so that screens can say to wait a minute), and network/other HTTP failures are `TMDb request failed.` (502). Deadline exhaustion preserves the last failure, defaulting to the network error.
- Existing callers need no changes. Tests can pass optional trailing `{ sleep, random }` dependencies to `searchMovies`, `searchMoviesPage`, and `getMovieDetails` for immediate, deterministic retries.

Mapping
- Store tmdb_id, title, release_date, poster_path, and a raw JSON blob.
- Prefer release_date from TMDb movie details endpoint; fall back to search result when necessary.
