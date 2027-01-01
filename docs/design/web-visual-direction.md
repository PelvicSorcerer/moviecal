# Web visual direction

The look and wording of the moviecal web app, and how to use the shared
components that carry it. Web only: iOS has its own design.

The source is the Linear project "Web app visual refresh" (P-MOV-20). This file
is the copy that lives with the code. If you change a token or a component,
change this file in the same pull request.

## Direction: quiet and plain

The app should look like a normal, finished product. Nothing on a page should
call attention to itself except the one thing the person came to do.

- **Theme:** light only (`color-scheme: light`). The name stays "moviecal".
  No new dependencies: Tailwind v4 and React only, the system font stack, no
  icon library.
- **Type:** system sans. Page title `text-2xl`/`sm:text-3xl` semibold. Section
  title `text-lg` semibold. Body `text-sm` or `text-base`. Sentence case. No
  uppercase letter-spaced eyebrows above headings.
- **Spacing and shape:** the content column is `max-w-5xl` with
  `px-4 sm:px-6 py-8` (the root layout already does this, so pages do not add
  their own container). `gap-6` between sections. Card padding `p-4 sm:p-6`.
  Cards are `rounded-xl` with a border and at most `shadow-sm`. Controls are
  `rounded-lg` and at least 44px tall (`min-h-11`).
- **Focus:** every focusable element gets the same 3px accent outline from
  `globals.css`. It cannot be removed with `outline-none`, on purpose. Do not
  add your own focus styles.
- **Buttons:** one primary button per view. A destructive action is `quiet`
  until its confirm step, where the confirm button is `danger`.
- **Heroes:** none, except a modest one on the signed-out home page.
- **Panels:** do not put a card inside a card. Use dividers or plain spacing.

### Color tokens

Defined in `@theme` in `src/styles/globals.css`. Use the token names in markup
(`bg-surface`, `text-muted`, `border-line`), not raw palette classes such as
`bg-slate-50`.

| Token | Value | Use | Example utilities |
| --- | --- | --- | --- |
| `page` | slate-50 | Page background (set on `body`) | `bg-page` |
| `surface` | white | Cards, header, controls | `bg-surface` |
| `subtle` | slate-100 | Neutral badges, placeholders, hover fills | `bg-subtle` |
| `line` | slate-200 | Card borders and dividers | `border-line`, `divide-line` |
| `line-strong` | slate-400 | Borders of inputs and secondary buttons | `border-line-strong` |
| `ink` | slate-900 | Text | `text-ink` |
| `muted` | slate-600 | Secondary text | `text-muted` |
| `accent` | sky-700 | The one accent: primary buttons, links, focus | `bg-accent`, `text-accent` |
| `accent-hover` | sky-800 | Hover for accent; accent text on soft fills | `hover:bg-accent-hover` |
| `accent-soft` | sky-50 | Current navigation item, info alerts | `bg-accent-soft` |
| `danger` / `danger-hover` / `danger-soft` | rose-700 / 800 / 50 | Errors and destructive confirms | `text-danger`, `bg-danger-soft` |
| `success` / `success-soft` | emerald-700 / 50 | Success messages | `text-success`, `bg-success-soft` |

### Wording

Talk about movies, lists and calendars. Never mention Supabase, TMDb internals
(except the required attribution in the footer), server, route, API,
authentication or token. Say "calendar link", not "subscription URL". Keep
security warnings, in plain words.

## Page shell

`src/app/layout.tsx` renders the skip link, header, `<main>` and footer for
every page. Pages do not render their own.

- **Header:** white, one bottom border. The "moviecal" wordmark is a link to
  the home page and is **not** a heading. Then Search, Watchlists, Friends,
  Calendar, then Sign in, or Account and Sign out. No tagline and no "Home" item. Below 768px the
  wordmark, Account and Sign in/out share the first row, the four links wrap to a
  second row, and the email is hidden. That row is full at 320px, so a fifth link
  needs another layout. The current section has
  `aria-current="page"` and the soft accent fill.
- **Footer:** one quiet line, the TMDb attribution and one link, to the privacy
  policy.
- **Headings:** because the wordmark is not a heading, **each page renders
  exactly one `h1`, through `PageHeader`.** Sections under it start at `h2`.

A page is normally:

```tsx
import { Card, PageHeader } from '../ui';

export default function Page() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Watchlists" description="Your lists and the ones shared with you." />
      <Card as="section" title="My watchlist">…</Card>
    </div>
  );
}
```

## Components

Everything is exported from `src/app/ui` (`import { Button } from '../ui'`,
adjusting the relative path). Only `PasswordField` has client-side state; all of
them can be used from server and client components alike. Every component accepts
`className` for layout (width, margin, grid placement); do not use it to change
colors or shape.

If a page needs something these do not cover, compose it from the tokens in
the page's own file first. Change a shared component only when two pages need
the same thing.

### Button and ButtonLink

```tsx
<Button variant="primary" type="submit">Save</Button>
<Button onClick={cancel}>Cancel</Button>
<Button variant="quiet" onClick={askToDelete}>Delete list</Button>
<Button variant="danger" onClick={deleteList}>Yes, delete it</Button>
<ButtonLink href="/search" variant="primary">Search movies</ButtonLink>
```

- `variant`: `primary` (one per view), `secondary` (default), `quiet` (no
  border; for low-key and first-step destructive actions), `danger` (confirm
  step only).
- `fullWidth` stretches the button; useful on phones (`fullWidth` plus
  `className="sm:w-auto"`).
- `Button` defaults to `type="button"`. Pass `type="submit"` in forms.
- For a busy state, pass `disabled` and change the label ("Saving…").
- `ButtonLink` takes the same props as `next/link`. Use it when the action
  navigates; use `Button` when it does something.
- `buttonClasses({ variant })` returns the class names for the rare element
  that can be neither.

### TextLink

`<TextLink href="/settings/calendar">Calendar settings</TextLink>` is an
underlined accent link for use inside text.

### Card

```tsx
<Card as="section" title="Members" description="People who can see this list."
      actions={<Button>Invite</Button>}>
  …
</Card>
```

- `as`: `div` (default), `section`, `article`, `li`.
- `title` renders a heading (`headingLevel`, default 2); `description` and
  `actions` sit with it. All three are optional; a bare `<Card>` is just the
  surface.
- `flush` removes the padding for content that runs edge to edge, such as a
  list with dividers. Give the list its own padding:
  `<ul className="divide-y divide-line border-t border-line px-4 sm:px-6">`.

### PageHeader

```tsx
<PageHeader
  title={watchlist.name}
  description="3 movies"
  back={{ href: '/watchlist', label: 'Watchlists' }}
  actions={<ButtonLink href="/search" variant="primary">Add movies</ButtonLink>}
/>
```

Renders the page's `h1`. `description` is one line. `back` adds a link to the
parent page above the title. `titleId` sets the `h1` id for `aria-labelledby`.

### TextField and Select

```tsx
<TextField label="List name" name="name" value={name} onChange={…}
           hint="Up to 80 characters." error={nameError} />
<TextField label="Search movies" hideLabel type="search" className="flex-1" />
<Select label="Add to" value={listId} onChange={…}>
  <option value="…">My watchlist</option>
</Select>
```

- `label` is required. `hideLabel` keeps it for screen readers only; use that
  only when a visible button beside the field says the same thing.
- `hint` and `error` render under the control and are linked to it with
  `aria-describedby`; `error` also sets `aria-invalid` and the red border.
- All other props go to the `<input>` or `<select>`. `className` styles the
  wrapper; `inputClassName` / `selectClassName` style the control.
- An `id` is generated when you do not pass one.
- Text is 16px on phones so iOS does not zoom the page on focus.

### PasswordField

```tsx
<PasswordField label="Password" name="password" autoComplete="current-password" required />
```

Use it for every password box. It takes the same props as `TextField` except
`type`, and adds an eye button inside the field, at its end, named **Show
password** or **Hide password** for screen readers (only once JavaScript runs).
Do not ask people to type a password twice.

### Menu

```tsx
<Menu label="More">
  <MenuItem onSelect={startRenaming}>Rename</MenuItem>
  <MenuItem href="#invite">Invite people</MenuItem>
</Menu>
```

A button that opens a list of actions, links and choices. It handles the arrow
keys, Escape, a press beside it and where the focus goes.

- Use it for what people need now and then. Keep the page's main action a button.
- `checked` makes an item a choice, announced as chosen or not. `detail` is a
  smaller line under it.
- `MenuGroup` puts a line between groups. Its `label` is for screen readers;
  `showLabel` shows it too.
- `variant` and `className` style the button; `buttonRef` is for moving the focus
  to it.

### Alert

```tsx
<Alert tone="success">Added to Friday movie night.</Alert>
<Alert tone="error" title="Could not save" action={<Button onClick={retry}>Try again</Button>}>
  Check your connection and try again.
</Alert>
```

`tone`: `info` (default), `success`, `error`. Errors render with
`role="alert"`, the others with `role="status"`; pass `role` to override (for
example `role="note"` for a static notice that should not be announced).

### EmptyState

```tsx
<EmptyState title="No movies yet" description="Search for a movie and add it to this list."
            action={<ButtonLink href="/search" variant="primary">Search movies</ButtonLink>} />
```

Use it in place of a list that has nothing in it. `headingLevel` defaults to 2.

### Badge

`<Badge tone="accent">Shared</Badge>`. `tone`: `neutral` (default), `accent`,
`success`, `danger`. For short states and roles only, never for actions.

### MovieCard

```tsx
<ul className="grid gap-4">
  <MovieCard
    as="li"
    title={movie.title}
    posterPath={movie.posterPath}
    href={moviePageHref(movie.tmdbId, listHref)}
    releaseDate={formatReleaseDate(movie.releaseDate)}
    badges={<Badge tone="accent">Upcoming</Badge>}
    actions={<Button fullWidth onClick={openLists}>Add to a list</Button>}
  >
    {statusMessage}
  </MovieCard>
</ul>
```

- Only `title` and `posterPath` are required. The poster comes from
  `MoviePoster` (`src/app/movie-poster.tsx`), which also draws the "No poster"
  placeholder.
- `href` makes the whole card a link to the movie's page, apart from `actions`
  and `children`. In lists and Search, leave the overview and the links to other
  sites to that page.
- `overview` is clamped to three lines. Leave it out rather than passing
  filler text when there is none.
- `details` goes under it and is never clamped, for short lines that must all
  show.
- `actions` sit beside the text from 640px up and under it on phones.
- `children` is a line of status or error text under everything else.
- `as`: `article` (default), `li`, `div`. `headingLevel` defaults to 3.
- `variant="row"` drops the border and padding for lists inside a
  `<Card flush>` with dividers; the default `card` stands on its own.

### Skeleton

`<Skeleton className="h-4 w-2/3" />` is a grey placeholder bar for loading
states. Wrap a group of them in `aria-hidden="true"` and announce the loading
state separately, as `src/app/page-loading.tsx` does.

## Choosing lists for a movie

The Search page and the movie page share `src/app/search/list-picker.tsx`:

- The choice of list belongs to the movie, never to a page-wide setting.
  **Add to a list** opens one checkbox per list inside that movie's card. A tick
  saves straight away, and unticking takes the movie off.
- A green `Badge` names every list the movie is on ("On My watchlist"),
  including lists it was on before this visit.
- With only one list to add to, the button names it and adds in one press
  ("Add to My watchlist"), then becomes **Remove**.

## The movie page

`src/app/movies/[tmdbId]` shows everything about one movie. What is not known is
left out, except the overview. Its one primary button is the most useful next
step: Showtimes while it may be in theaters, Rate on Letterboxd once watched, or
adding it when it is on no list. A soft accent box names the friends who want to
see it too; it loads after the rest and is left out when there are none. Link to it with `moviePageHref`, passing the
page the person is on so the back link returns there.

## Best seats

`src/app/best-seats` shows a theater's notes in place, under its name, with no
dialog. One form or question is open at a time, and the other buttons go away
until it closes. Say "Only you can see this" wherever the rest of the page is
shared.

## Lists and their movies

- **Watchlists is an index.** It never shows a list's movies, so it is always
  clear which list is on screen. A row opens its list and says how many movies
  are left to watch and which comes out next.
- **Every list has the same page.** Personal, shared and view-only lists all use
  `WatchlistDetailClient`, with sorting and filtering from `WatchlistBrowser`.
  Add a new way to look at a list there, not on one kind of list.
- **Little stands above the movies.** Under the list's name: Add movies and a More
  menu, the To watch / Watched switch, then one line with the sort menu and "Pick
  for tonight". Put a new way to sort, filter or order in the sort menu, whose
  rules are in `src/lib/watchlist/order-menu.ts`. A row above the card is only for
  a vote that is open or a movie that is picked.
- **Arranging a list** (`ArrangeList`) swaps the movie cards for short rows. Drag
  only by the handle, so that a finger anywhere else scrolls, and give every drag
  a button that does the same and an announcement of where the movie went.
- **Say whose order it is.** A shared list can have a list order, the person's own
  and everyone's. Name the one on screen, say in the menu who sees each, ask before starting a new one
  (`OrderQuestion`), and never show or hint at another person's own order.

## Shared states

- **Loading:** `PageLoading` (`src/app/page-loading.tsx`) with
  `page="search" | "watchlists" | "watchlist" | "friends" | "calendar" | "account"`. A route
  whose page can call `notFound()` gets no `loading.tsx`, which would turn the
  404 into a 200; show the pending state on the link instead
  (`OpeningIndicator`, which `MovieCard` includes).
- **Error:** `src/app/error.tsx`. **Not found:** `src/app/not-found.tsx`. Both
  use `PageHeader` and buttons, and are the pattern for a full-page message.
