// The same words as the app's own start and join screens (CircleForms.swift).
const WILL_SEE = ['Your name', 'Movies you want to see that they do too'];
const WONT_SEE = ['The rest of your movies', 'What you’ve watched', 'Your email or your lists'];

function SeenList({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-muted">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </div>
  );
}

/** What friends in a circle will and won't see. Show it before anyone starts or joins one. */
export function WhatFriendsSee() {
  return (
    <div className="flex flex-col gap-4">
      <SeenList title="They’ll see" items={WILL_SEE} />
      <p className="text-sm text-muted">
        Movies you want to see are the ones on My Watchlist, plus any shared list you choose to
        compare.
      </p>
      <SeenList title="They won’t see" items={WONT_SEE} />
    </div>
  );
}
