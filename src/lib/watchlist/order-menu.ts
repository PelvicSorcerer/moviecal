import type { OrderStates, WatchlistView } from '../watchlist-view';
import { orderShownBy } from '../watchlist-view';
import { isPlacedIn } from './list-order';
import type { ChangeableOrder, EveryonesOrderState, ItemInList, PeoplesOrder, WatchlistKind } from './types';

export interface OrderAction {
  label: string;
  /** Null asks who the order is for. */
  order: ChangeableOrder | null;
}

/** What the sort menu offers above the sorts by date and title. The iPhone app follows the same rules. */
export interface OrderMenu {
  /** Null for someone who can't change any order, or when the only one is in `make`. */
  change: OrderAction | null;
  /** Null when there is nothing to help with either. */
  help: OrderAction | null;
  /** Starts the one of the list's order and the person's own that is still missing. */
  make: (OrderAction & { order: ChangeableOrder }) | null;
  /** The orders that exist, each with what the smaller line below its name says. */
  shown: Array<{ note?: string; order: PeoplesOrder }>;
}

const PEOPLES_ORDERS = ['list', 'own', 'everyones'] as const;
const CHANGEABLE_ORDERS = ['list', 'own'] as const;

export function nameOrder(order: PeoplesOrder, kind: WatchlistKind): string {
  if (order === 'everyones') return 'Everyone’s order';
  if (order === 'own') return 'My order';

  return kind === 'shared' ? 'List order' : 'Custom order';
}

export function buildOrderMenu({ everyonesOrder, kind, onlyOwnerCanChangeOrder, orders, sort, toWatch }: {
  everyonesOrder: EveryonesOrderState | null;
  kind: WatchlistKind;
  onlyOwnerCanChangeOrder: boolean;
  orders: OrderStates;
  sort: WatchlistView['sort'];
  /** The movies that aren't watched yet. */
  toWatch: readonly ItemInList[];
}): OrderMenu {
  const notes: Record<PeoplesOrder, string> = {
    everyones: everyonesOrder
      ? `Made from ${everyonesOrder.orderCount} of ${everyonesOrder.peopleCount} people’s orders` : '',
    list: onlyOwnerCanChangeOrder && !orders.list.canChange ? 'Only the owner can change it' : 'The same for everyone',
    own: 'Only you see it',
  };
  const changeable = CHANGEABLE_ORDERS.filter((order) => orders[order].canChange);
  const missing = orders.list.arranged === orders.own.arranged ? undefined
    : changeable.find((order) => !orders[order].arranged && orders.own.canChange);
  const onScreen = orderShownBy(sort);
  const shown = changeable.find((order) => order === onScreen);
  // The order on screen, or else the ones to choose from.
  const candidates = shown ? [shown] : changeable;
  const asks = candidates.length > 1;
  const [only] = candidates;
  // Two movies that have a place can be compared again.
  const canHelp = candidates.some((order) => (
    toWatch.length > 1 || toWatch.some((item) => !isPlacedIn(item, order))
  ));
  const nameAction = (verb: string, order: ChangeableOrder) => {
    const name = nameOrder(order, kind);

    return `${verb} ${name[0].toLowerCase()}${name.slice(1)}`;
  };
  let change: OrderAction | null = null;

  if (asks) {
    const isFirst = candidates.every((order) => !orders[order].arranged);
    change = { label: isFirst ? 'Make an order…' : 'Change order…', order: null };
  } else if (only && only !== missing) {
    const label = shown ? 'Change order' : nameAction(orders[only].arranged ? 'Change' : 'Make', only);
    change = { label, order: only };
  }

  return {
    change,
    help: canHelp ? { label: asks ? 'Help me order…' : 'Help me order', order: asks ? null : only } : null,
    make: missing ? { label: nameAction('Make', missing), order: missing } : null,
    shown: PEOPLES_ORDERS.filter((order) => orders[order].arranged)
      .map((order) => ({ note: kind === 'shared' ? notes[order] : undefined, order })),
  };
}
