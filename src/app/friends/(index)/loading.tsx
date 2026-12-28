import PageLoading from '../../page-loading';

// The route group keeps this off the circle's page, whose redirect it would delay,
// and off the public invite page.
export default function Loading() {
  return <PageLoading page="friends" />;
}
