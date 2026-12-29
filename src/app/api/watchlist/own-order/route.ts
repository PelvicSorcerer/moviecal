import type { NextRequest } from 'next/server';

import { clearOrder, placeItemsLast } from '../../../../lib/api/list-order';
import { withListOrderWebActor } from '../../../../lib/api/list-order-web';

/** Places several movies after the last one in the person's own order. */
export async function POST(request: NextRequest) {
  return withListOrderWebActor(request, (watchlistId) => placeItemsLast('own', watchlistId));
}

/** Clears the person's own order, and nobody else's. */
export async function DELETE(request: NextRequest) {
  return withListOrderWebActor(request, (watchlistId) => clearOrder('own', watchlistId));
}
