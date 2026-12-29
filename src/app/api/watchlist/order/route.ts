import type { NextRequest } from 'next/server';

import { clearOrder, placeItemsLast } from '../../../../lib/api/list-order';
import { withListOrderWebActor } from '../../../../lib/api/list-order-web';

/** Places several movies after the last placed one. */
export async function POST(request: NextRequest) {
  return withListOrderWebActor(request, placeItemsLast);
}

/** Clears the list's order, for everyone on it. */
export async function DELETE(request: NextRequest) {
  return withListOrderWebActor(request, clearOrder);
}
