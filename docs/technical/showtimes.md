# Showtimes

The Showtimes button on a list shows when a movie plays nearby, with links to the theater's booking pages. Web only.

- `GET /api/showtimes?tmdb_id=&zip=&date=` needs a signed-in session. It asks every configured source and returns `{ sources: [{ source, status, theaters }] }`. The shapes are in `src/lib/showtimes/shared.ts`.
- One source failing (`status: "unavailable"`) does not hide the others.
- With no source configured, the button is hidden and the route answers 503.
- The ZIP code stays in the browser's local storage. It is sent with each search and is not saved on the server beyond the cached lookup of its coordinates.
- The button shows for movies released in the last 90 days or due within 30 (`mayBeInTheaters`). Nothing is looked up before it is pressed.

## Adding a source

Write a `find` function that returns the shared shapes, add its id and name in `shared.ts`, and list it in `src/lib/showtimes/sources.ts`. The screen needs no change unless the source requires a credit.

## AMC

- Uses AMC's catalog API with the server-only `AMC_API_KEY`, sent as `X-AMC-Vendor-Key`. The key is for non-commercial use. Ordering and seats need a contract with AMC and are not used.
- Steps: `/v2/location-suggestions` turns the ZIP code into coordinates, `/v2/locations` gives the five nearest open theaters within 30 miles, and `/v2/theatres/{id}/showtimes/{M-D-YYYY}` gives each one's day.
- A showing matches by IMDb id when AMC lists one for the movie (`/v2/movies/views/now-playing` and `/advance`), and otherwise by title.
- Answers are kept in the Next.js data cache: showtimes 30 minutes, movies 6 hours, theaters a day, ZIP codes a week. Errors are not cached.
- AMC's developer site refuses automated visitors, so this was built from search excerpts of its documentation and from public client code. Check it against live answers when the key first works.
