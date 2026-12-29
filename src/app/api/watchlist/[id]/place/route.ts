import type { NextRequest } from 'next/server';

import { placeItem, unplaceItem } from '../../../../../lib/api/list-order';
import { withListOrderWebActor } from '../../../../../lib/api/list-order-web';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Puts one movie after another placed one, or at the top of the list's order. */
export async function PUT(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;

  return withListOrderWebActor(request, (watchlistId) => placeItem('list', watchlistId, id));
}

/** Puts one movie back to not placed. */
export async function DELETE(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;

  return withListOrderWebActor(request, (watchlistId) => unplaceItem('list', watchlistId, id));
}
