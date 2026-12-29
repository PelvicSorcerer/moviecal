import { expect, it } from 'vitest';

import { buildOrderMenu } from '../src/lib/watchlist/order-menu';
import type { WatchlistView } from '../src/lib/watchlist-view';
import { buildWatchlistItem } from './support';

/** What the menu says, in order. An action that asks who the order is for ends in "?". */
function read({ canChange, kind = 'shared', made, onlyOwner = false, sort = 'release-soonest', toWatch = 2 }: {
  canChange: string;
  kind?: 'personal' | 'shared';
  made: string;
  onlyOwner?: boolean;
  sort?: WatchlistView['sort'];
  toWatch?: number;
}) {
  const state = (order: string) => ({ arranged: made.includes(order), canChange: canChange.includes(order) });
  const place = (order: string) => (made.includes(order) ? { position: 0 } : null);
  const menu = buildOrderMenu({
    everyonesOrder: made.includes('everyones') ? { orderCount: 2, peopleCount: 3 } : null,
    kind,
    onlyOwnerCanChangeOrder: onlyOwner,
    orders: { everyones: state('everyones'), list: state('list'), own: state('own') },
    sort,
    toWatch: Array.from({ length: toWatch }, (_, index) => ({
      ...buildWatchlistItem({ id: String(index) }), listPlace: place('list'), ownPlace: place('own'),
    })),
  });

  return [
    ...menu.shown.map(({ note, order }) => (note ? `${order}: ${note}` : order)),
    ...[menu.make, menu.change, menu.help]
      .flatMap((action) => (action ? [`${action.label} ${action.order ?? '?'}`] : [])),
  ];
}

const LIST = 'list: The same for everyone';
const OWN = 'own: Only you see it';

it.each([
  ['one’s own list without an order', { canChange: 'list', kind: 'personal', made: '' },
    ['Make custom order list', 'Help me order list']],
  ['one’s own list, sorted by date', { canChange: 'list', kind: 'personal', made: 'list' },
    ['list', 'Change custom order list', 'Help me order list']],
  ['one’s own list in its order', { canChange: 'list', kind: 'personal', made: 'list', sort: 'custom' },
    ['list', 'Change order list', 'Help me order list']],
  ['a shared list without an order', { canChange: 'list own', made: '' },
    ['Make an order… ?', 'Help me order… ?']],
  ['a shared list with a list order, sorted by date', { canChange: 'list own', made: 'list' },
    [LIST, 'Make my order own', 'Change order… ?', 'Help me order… ?']],
  ['List order', { canChange: 'list own', made: 'list own', sort: 'custom' },
    [LIST, OWN, 'Change order list', 'Help me order list']],
  ['My order, without a list order', { canChange: 'list own', made: 'own', sort: 'own' },
    [OWN, 'Make list order list', 'Change order own', 'Help me order own']],
  ['Everyone’s order', { canChange: 'list own', made: 'list own everyones', sort: 'everyones' },
    [LIST, OWN, 'everyones: Made from 2 of 3 people’s orders', 'Change order… ?', 'Help me order… ?']],
  ['a list order kept by the owner', { canChange: 'own', made: 'list own', onlyOwner: true, sort: 'custom' },
    ['list: Only the owner can change it', OWN, 'Change my order own', 'Help me order own']],
  ['the same, before making one’s own', { canChange: 'own', made: 'list', onlyOwner: true, sort: 'custom' },
    ['list: Only the owner can change it', 'Make my order own', 'Help me order own']],
  ['the same, before anyone made one', { canChange: 'own', made: '', onlyOwner: true },
    ['Make my order own', 'Help me order own']],
  ['the owner who keeps it', { canChange: 'list own', made: 'list own', onlyOwner: true, sort: 'custom' },
    [LIST, OWN, 'Change order list', 'Help me order list']],
  ['someone who can’t change anything', { canChange: '', made: 'list' }, [LIST]],
  ['one movie, which has its place', { canChange: 'list', kind: 'personal', made: 'list', sort: 'custom', toWatch: 1 },
    ['list', 'Change order list']],
] as const)('offers the right things on %s', (_name, args, offered) => {
  expect(read(args)).toEqual(offered);
});
