import { placeItem, unplaceItem, withListOrderActor } from '../../../../../../../../lib/api/list-order';

interface RouteContext {
  params: Promise<{ itemId: string; watchlistId: string }>;
}

/** Puts one movie after another placed one, or at the top of the list's order. */
export async function PUT(request: Request, context: RouteContext) {
  const { itemId, watchlistId } = await context.params;

  return withListOrderActor(request, watchlistId, placeItem('list', watchlistId, itemId));
}

/** Puts one movie back to not placed. */
export async function DELETE(request: Request, context: RouteContext) {
  const { itemId, watchlistId } = await context.params;

  return withListOrderActor(request, watchlistId, unplaceItem('list', watchlistId, itemId));
}
