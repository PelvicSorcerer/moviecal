import { clearOrder, placeItemsLast, withListOrderActor } from '../../../../../../lib/api/list-order';

interface RouteContext {
  params: Promise<{ watchlistId: string }>;
}

/** Places several movies after the last one in the person's own order. */
export async function POST(request: Request, context: RouteContext) {
  const { watchlistId } = await context.params;

  return withListOrderActor(request, watchlistId, placeItemsLast('own', watchlistId));
}

/** Clears the person's own order, and nobody else's. */
export async function DELETE(request: Request, context: RouteContext) {
  const { watchlistId } = await context.params;

  return withListOrderActor(request, watchlistId, clearOrder('own', watchlistId));
}
