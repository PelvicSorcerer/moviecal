import { clearOrder, placeItemsLast, withListOrderActor } from '../../../../../../lib/api/list-order';

interface RouteContext {
  params: Promise<{ watchlistId: string }>;
}

/** Places several movies after the last placed one. */
export async function POST(request: Request, context: RouteContext) {
  const { watchlistId } = await context.params;

  return withListOrderActor(request, watchlistId, placeItemsLast('list', watchlistId));
}

/** Clears the list's order, for everyone on it. */
export async function DELETE(request: Request, context: RouteContext) {
  const { watchlistId } = await context.params;

  return withListOrderActor(request, watchlistId, clearOrder('list', watchlistId));
}
