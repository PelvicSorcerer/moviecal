import { Card } from './ui/card';
import { Skeleton } from './ui/skeleton';

interface PageLoadingProps {
  page: 'search' | 'watchlists' | 'watchlist' | 'friends' | 'calendar' | 'account';
}

const labels = {
  search: 'Loading search…',
  watchlists: 'Loading watchlists…',
  watchlist: 'Loading watchlist…',
  friends: 'Loading friends…',
  calendar: 'Loading calendar…',
  account: 'Loading account…',
};

export default function PageLoading({ page }: PageLoadingProps) {
  return (
    <section className="min-w-0" aria-busy="true">
      <div role="status">
        <span className="sr-only">{labels[page]}</span>
      </div>
      <div aria-hidden="true" className="flex flex-col gap-6">
        <div>
          <Skeleton className="h-8 w-48 sm:h-9" />
          <Skeleton className="mt-3 h-4 w-full max-w-md" />
        </div>
        {page === 'search' ? (
          <div className="flex flex-col gap-3 sm:flex-row">
            <Skeleton className="h-11 flex-1 rounded-lg" />
            <Skeleton className="h-11 rounded-lg sm:w-28" />
          </div>
        ) : null}
        <Card flush>
          <div className="divide-y divide-line">
            {[0, 1, 2].map((index) => (
              <div key={index} className="flex gap-4 p-4 sm:px-6">
                {page === 'search' || page === 'watchlist' ? <Skeleton className="h-24 w-16 shrink-0" /> : null}
                <div className="flex min-w-0 flex-1 flex-col gap-3 py-1">
                  <Skeleton className="h-5 w-1/2" />
                  <Skeleton className="h-4 w-1/4" />
                  <Skeleton className="h-4 w-5/6" />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </section>
  );
}
