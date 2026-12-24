import PageLoading from '../../page-loading';

// The route group keeps this off the list pages: a loading boundary there
// would turn their 404 into a 200.
export default function Loading() {
  return <PageLoading page="watchlists" />;
}
