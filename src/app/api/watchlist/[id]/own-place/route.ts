import type { NextRequest } from 'next/server';

import { placeItem, unplaceItem } from '../../../../../lib/api/list-order';
import { withListOrderWebActor } from '../../../../../lib/api/list-order-web';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Puts one movie after another placed one, or at the top of the person's own order. */
export async function PUT(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;

  return withListOrderWebActor(request, (watchlistId) => placeItem('own', watchlistId, id));
}

/** Puts one movie back to not placed in the person's own order. */
export async function DELETE(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;

  return withListOrderWebActor(request, (watchlistId) => unplaceItem('own', watchlistId, id));
}
