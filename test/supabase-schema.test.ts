import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { expectTypeOf } from 'vitest';

import type { Database } from '../src/lib/supabase/database';

const migrationPaths = [
  'supabase/migrations/20260611153000_issue_10_initial_schema.sql',
  'supabase/migrations/20260625150000_issue_69_multi_watchlist_schema.sql',
];
const migrationSql = migrationPaths
  .map((path) => readFileSync(path, 'utf8'))
  .join('\n');
const ownershipInvariantsSql = readFileSync(
  'supabase/migrations/20260924000000_mov_330_watchlist_ownership_invariants.sql',
  'utf8',
);
const roleGrantsSql = [
  'supabase/migrations/20260709000002_issue_138_authenticated_role_grants.sql',
  'supabase/migrations/20260710000000_issue_200_ensure_authenticated_grants.sql',
]
  .map((path) => readFileSync(path, 'utf8'))
  .join('\n');

describe('Supabase database types', () => {
  it('declares the personal and shared watchlist tables in the Database shape', () => {
    expectTypeOf<Database['public']['Tables']['movies']['Row']>().toMatchTypeOf<{
      id: number;
      tmdb_id: number;
      title: string;
      release_date: string | null;
      raw_json: unknown;
      updated_at: string;
    }>();

    expectTypeOf<
      Database['public']['Tables']['watchlist_items']['Insert']
    >().toMatchTypeOf<{
      user_id?: string | null;
      movie_id: number;
      watchlist_id?: string | null;
    }>();

    expectTypeOf<
      Database['public']['Tables']['calendar_tokens']['Insert']
    >().toMatchTypeOf<{
      user_id: string;
      token: string;
    }>();

    expectTypeOf<
      Database['public']['Tables']['watchlists']['Insert']
    >().toMatchTypeOf<{
      owner_user_id: string;
      kind: string;
      name: string;
    }>();

    expectTypeOf<
      Database['public']['Tables']['watchlist_memberships']['Insert']
    >().toMatchTypeOf<{
      watchlist_id: string;
      user_id: string;
      role: string;
      accepted_at?: string | null;
    }>();

    expectTypeOf<
      Database['public']['Tables']['watchlist_invite_links']['Insert']
    >().toMatchTypeOf<{
      watchlist_id: string;
      created_by_user_id: string;
      token_hash: string;
    }>();
  });
});

describe('Supabase migration contract', () => {
  it('creates the personal and shared watchlist tables and constraints', () => {
    expect(migrationSql).toContain('create table if not exists public.movies');
    expect(migrationSql).toContain(
      'create table if not exists public.watchlists',
    );
    expect(migrationSql).toContain(
      'create table if not exists public.watchlist_memberships',
    );
    expect(migrationSql).toContain(
      'create table if not exists public.watchlist_invite_links',
    );
    expect(migrationSql).toContain(
      "constraint watchlists_kind_check check (kind in ('personal', 'shared'))",
    );
    expect(migrationSql).toContain(
      "constraint watchlist_memberships_role_check check (role in ('owner', 'editor'))",
    );
    expect(migrationSql).toContain(
      'constraint watchlist_items_watchlist_id_movie_id_key unique (watchlist_id, movie_id)',
    );
    expect(migrationSql).toContain(
      'constraint calendar_tokens_user_id_key unique (user_id)',
    );
    expect(migrationSql).toContain(
      'constraint watchlist_invite_links_token_hash_length_check check (char_length(token_hash) >= 32)',
    );
    expect(migrationSql).toContain(
      'constraint calendar_tokens_token_length_check check (char_length(token) >= 32)',
    );
  });

  it('enables RLS and scopes access through ownership and membership', () => {
    expect(migrationSql).toContain(
      'alter table public.watchlist_items enable row level security;',
    );
    expect(migrationSql).toContain(
      'alter table public.calendar_tokens enable row level security;',
    );
    expect(migrationSql).toContain(
      'alter table public.watchlists enable row level security;',
    );
    expect(migrationSql).toContain(
      'alter table public.watchlist_memberships enable row level security;',
    );
    expect(migrationSql).toContain(
      'alter table public.watchlist_invite_links enable row level security;',
    );
    expect(migrationSql).toContain(
      'public.is_active_watchlist_member(watchlist_id, auth.uid())',
    );
    expect(migrationSql).toContain(
      'public.can_edit_watchlist(watchlist_id, auth.uid())',
    );
    expect(migrationSql).toContain(
      'public.is_watchlist_owner(watchlist_id, auth.uid())',
    );
  });

  it('migrates personal watchlists without losing current semantics', () => {
    expect(migrationSql).toContain(
      'insert into public.watchlists (owner_user_id, kind, name)',
    );
    expect(migrationSql).toContain(
      'update public.watchlist_items',
    );
    expect(migrationSql).toContain(
      'set watchlist_id = public.ensure_personal_watchlist_for_user(user_id)',
    );
    expect(migrationSql).toContain(
      'user_id remains as a personal-watchlist compatibility bridge',
    );
  });

  it('documents the intended security boundary for later auth work', () => {
    expect(migrationSql).toContain('-- Policy intent:');
    expect(migrationSql).toContain(
      'invite tokens are bearer secrets and should be resolved server-side from hashed values',
    );
    expect(migrationSql).toContain(
      'not any future friend model',
    );
  });
});

describe('Watchlist ownership invariants migration (MOV-330)', () => {
  it('repairs existing ownership rows before any invariant binds', () => {
    const backfillIndex = ownershipInvariantsSql.indexOf(
      'insert into public.watchlist_memberships (',
    );
    const triggerIndex = ownershipInvariantsSql.indexOf(
      'create trigger enforce_watchlist_membership_invariants',
    );

    expect(backfillIndex).toBeGreaterThan(-1);
    expect(triggerIndex).toBeGreaterThan(backfillIndex);
    expect(ownershipInvariantsSql).toContain(
      'on conflict (watchlist_id, user_id) do nothing',
    );
    expect(ownershipInvariantsSql).toContain("set role = 'editor'");
  });

  it.each([
    // the owner membership is permanent, accepted, unmovable, and exclusive
    'the watchlist owner membership cannot be removed',
    'the watchlist owner membership cannot be demoted',
    'the watchlist owner membership cannot be reassigned',
    'the watchlist owner membership must remain accepted',
    'only the watchlist owner may hold the owner membership role',
    'before insert or update or delete\non public.watchlist_memberships',
    // owner_user_id and kind are frozen, personal watchlists are undeletable
    'watchlists.owner_user_id is immutable after creation',
    'watchlists.kind is immutable after creation',
    'a personal watchlist cannot be deleted',
    'create policy "owners can delete shared watchlists"',
    // interactive updates are scoped to the name column
    'revoke update on table public.watchlists from authenticated;',
    'grant update (name) on table public.watchlists to authenticated;',
    'create policy "editors can rename shared watchlists"',
    'an accepted editor may update only the shared watchlist name',
    // the account-cascade discriminator for both delete guards
    'if not exists (select 1 from auth.users where id = old.owner_user_id) then',
    'if not exists (select 1 from auth.users where id = old.user_id) then',
  ])('enforces %s', (clause) => {
    expect(ownershipInvariantsSql).toContain(clause);
  });

  it('scopes ensure_personal_watchlist_for_user to the calling user', () => {
    const start = ownershipInvariantsSql.indexOf(
      'create or replace function public.ensure_personal_watchlist_for_user(',
    );
    const body = ownershipInvariantsSql.slice(
      ownershipInvariantsSql.indexOf('as $$', start),
      ownershipInvariantsSql.indexOf('$$;', start),
    );

    expect(start).toBeGreaterThan(-1);
    expect(body).toContain('actor_user_id uuid := auth.uid()');
    expect(body).toContain('actor_user_id is not null and actor_user_id <> target_user_id');
    expect(body).toContain(
      'ensure_personal_watchlist_for_user may only be called for the authenticated user',
    );
  });
});

/**
 * MOV-373 — the persistence half of the shared-list deletion contract. The
 * domain operation issues a single delete against `watchlists` and relies
 * entirely on these schema facts for atomicity and authorization, so a later
 * migration that dropped one of them would silently leave orphaned items,
 * memberships, or still-resolvable invite hashes behind.
 */
describe('shared-list deletion persistence contract (MOV-373)', () => {
  it.each(['watchlist_memberships', 'watchlist_invite_links'])(
    'cascades public.%s from its watchlist',
    (table) => {
      const createIndex = migrationSql.indexOf(
        `create table if not exists public.${table}`,
      );
      const definition = migrationSql.slice(
        createIndex,
        migrationSql.indexOf(');', createIndex),
      );

      expect(createIndex).toBeGreaterThan(-1);
      expect(definition).toContain(
        'watchlist_id uuid not null references public.watchlists (id) on delete cascade',
      );
    },
  );

  it('cascades public.watchlist_items from its watchlist', () => {
    expect(migrationSql).toContain(
      'add column if not exists watchlist_id uuid references public.watchlists (id) on delete cascade',
    );
  });

  it('permits an authenticated delete only for a shared list the caller owns', () => {
    const policyIndex = ownershipInvariantsSql.indexOf(
      'create policy "owners can delete shared watchlists"',
    );
    const policy = ownershipInvariantsSql.slice(
      policyIndex,
      ownershipInvariantsSql.indexOf(';', policyIndex),
    );

    expect(policyIndex).toBeGreaterThan(-1);
    expect(policy).toContain('for delete');
    expect(policy).toContain('to authenticated');
    expect(policy).toContain("kind = 'shared'");
    expect(policy).toContain('public.is_watchlist_owner(id, auth.uid())');
  });

  it('keeps delete privilege on watchlists after MOV-330 narrowed update to name', () => {
    expect(roleGrantsSql).toContain(
      'grant select, insert, update, delete on table public.watchlists to authenticated;',
    );
    // MOV-330 revoked UPDATE and re-granted only `update (name)`. DELETE must
    // stay granted or the owner-only deletion path could never run at all.
    expect(ownershipInvariantsSql).toContain(
      'revoke update on table public.watchlists from authenticated;',
    );
    expect(ownershipInvariantsSql).not.toContain(
      'revoke delete on table public.watchlists',
    );
  });
});

describe('watched movies migration (MOV-533)', () => {
  const sql = readFileSync(
    'supabase/migrations/20261223190000_mov_533_watched_movies.sql',
    'utf8',
  );

  it.each([
    'constraint watched_movies_pkey primary key (user_id, movie_id)',
    'references auth.users (id) on delete cascade',
    'references public.movies (id) on delete cascade',
    'alter table public.watched_movies enable row level security;',
    'revoke all on table public.watched_movies from public, anon, authenticated;',
    'grant select, insert, delete on table public.watched_movies to authenticated;',
  ])('declares %s', (clause) => {
    expect(sql).toContain(clause);
  });

  it('limits every policy to the signed-in person', () => {
    const policies = sql.split('create policy').slice(1)
      .map((policy) => policy.slice(0, policy.indexOf(';')));

    expect(policies).toHaveLength(3);
    for (const policy of policies) {
      expect(policy).toContain('to authenticated');
      expect(policy).toContain('(user_id = (select auth.uid()))');
    }
  });

  it('only adds: it changes no existing table or row', () => {
    expect(sql).not.toMatch(/^\s*(drop|update|delete|truncate|insert)\b/im);
    expect(sql.match(/alter table \S+/g)).toEqual(['alter table public.watched_movies']);
  });
});

describe('atomic invite acceptance migration (MOV-332)', () => {
  const acceptanceSql = readFileSync(
    'supabase/migrations/20261225220000_mov_332_atomic_invite_acceptance.sql',
    'utf8',
  );
  const body = acceptanceSql.slice(
    acceptanceSql.indexOf('as $$'),
    acceptanceSql.lastIndexOf('$$;'),
  );

  it('binds the joiner to the JWT subject and runs with an empty search path', () => {
    expect(acceptanceSql).toMatch(/security definer\s+set search_path = ''/);
    expect(body).toContain('actor_user_id uuid := (select auth.uid());');
    expect(body).toMatch(
      /if actor_user_id is null or acting_user_id is distinct from actor_user_id then\s+raise exception/,
    );
  });

  it('rechecks the link after locking the list, in the rotation RPC lock order', () => {
    const listLock = body.search(/from public\.watchlists as lists\s+where lists\.id = target_watchlist_id\s+for share;/);
    const linkRecheck = body.search(/where links\.token_hash = invite_token_hash\s+and links\.watchlist_id = target_watchlist_id\s+for share;/);
    const validity = body.indexOf('locked_link.revoked_at is not null');
    const write = body.indexOf('insert into public.watchlist_memberships');

    expect(listLock).toBeGreaterThan(0);
    expect(linkRecheck).toBeGreaterThan(listLock);
    expect(validity).toBeGreaterThan(linkRecheck);
    expect(body).toContain('locked_link.expires_at <= clock_timestamp()');
    expect(write).toBeGreaterThan(validity);
  });

  it('never changes an already accepted membership', () => {
    expect(body).toMatch(
      /on conflict \(watchlist_id, user_id\) do update[\s\S]+where memberships\.accepted_at is null;/,
    );
  });
});

describe('shared list handover migration (MOV-613)', () => {
  const sql = readFileSync(
    'supabase/migrations/20261226160000_mov_613_shared_list_handover.sql',
    'utf8',
  );

  it('runs before the foreign key cascades, which fire in trigger name order', () => {
    const name = sql.match(/create trigger "([^"]+)"\s+after delete on auth\.users/)?.[1];

    expect(name).toBeDefined();
    expect(name! < 'RI_ConstraintTrigger_a_').toBe(true);
  });

  it('chooses the earliest accepted member, with the list locked first', () => {
    const body = sql.slice(sql.indexOf('create function public.hand_over_shared_watchlists()'));
    const listLock = body.search(/order by lists\.id\s+for update\s+loop/);
    const choice = body.search(
      /accepted_at is not null\s+order by memberships\.accepted_at, memberships\.id\s+limit 1\s+for key share of accounts;/,
    );

    expect(body).toMatch(/security definer\s+set search_path = ''/);
    expect(listLock).toBeGreaterThan(0);
    expect(choice).toBeGreaterThan(listLock);
  });

  it('allows a new owner only once the old one has no account, and exposes no function', () => {
    expect(sql).toContain('or exists (select 1 from auth.users where id = old.owner_user_id)');
    expect(sql).toMatch(
      /revoke all on function public\.hand_over_shared_watchlists\(\)\s+from public, anon, authenticated, service_role;/,
    );
  });
});

describe('friend circles migration (MOV-636)', () => {
  const sql = readFileSync(
    'supabase/migrations/20261227040000_mov_636_friend_circles.sql',
    'utf8',
  );
  const bodyOf = (name: string) => {
    const start = sql.indexOf(`create function public.${name}(`);
    expect(start).toBeGreaterThan(0);
    return sql.slice(start, sql.indexOf('$$;', start));
  };

  it('only adds: it changes no existing table, function, or row', () => {
    const tables = ['friend_circles', 'friend_circle_members', 'friend_circle_invite_links'];

    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|create or replace/im);
    expect(sql.match(/(?<=^(?:create|alter) table public\.)\w+/gm)).toEqual([...tables, ...tables]);
    expect(sql.match(/^create trigger[\s\S]*?;/gm)).toHaveLength(1);
    expect(sql).toContain('after delete on public.friend_circle_members');
  });

  it('allows one circle per person and one unrevoked link per circle', () => {
    expect(sql).toContain('constraint friend_circle_members_user_id_key unique (user_id)');
    expect(sql).toMatch(
      /create unique index \w+\s+on public\.friend_circle_invite_links \(circle_id\)\s+where revoked_at is null;/,
    );
  });

  it('lets clients read only their circle, never an account id or a link', () => {
    for (const table of ['friend_circles', 'friend_circle_members', 'friend_circle_invite_links']) {
      expect(sql).toContain(`alter table public.${table} enable row level security;`);
      expect(sql).toContain(`revoke all on table public.${table} from public, anon, authenticated;`);
    }
    expect(sql.match(/^grant .*(?:\n.*)?to authenticated;/gm)).toEqual([
      'grant select on table public.friend_circles to authenticated;',
      'grant select (id, circle_id, display_name, joined_at)\n  on table public.friend_circle_members to authenticated;',
    ]);
    expect(sql.match(/^\s+for \w+$/gm)?.map((line) => line.trim())).toEqual(['for select', 'for select']);
  });

  it('revokes every function it creates from every API role', () => {
    const created = [...sql.matchAll(/^create function public\.(\w+)\(/gm)].map(([, name]) => name);
    const revoked = sql.match(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/m)?.[1];

    expect(created).toHaveLength(11);
    for (const name of created) {
      expect(revoked).toContain(`public.${name}(`);
      expect(bodyOf(name)).toContain("set search_path = ''");
    }
  });

  it('rechecks the link after locking the circle, and counts under the same lock', () => {
    const body = bodyOf('join_friend_circle');
    const steps = [
      body.search(/where circles\.id = target_circle_id\s+for update;/),
      body.indexOf('links.expires_at > clock_timestamp()'),
      body.indexOf('>= 20'),
      body.indexOf('insert into public.friend_circle_members'),
    ];

    expect(steps[0]).toBeGreaterThan(0);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });
});

describe('movie plans migration (MOV-643)', () => {
  const sql = readFileSync('supabase/migrations/20261227050000_mov_643_movie_plans.sql', 'utf8');
  const tables = ['friend_plans', 'friend_plan_people', 'friend_plan_times', 'friend_plan_marks'];

  it('only adds: it changes no existing table, function, or row, and adds no trigger', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|create or replace|create trigger/im);
    expect(sql.match(/(?<=^create table public\.)\w+/gm)).toEqual(tables);
    for (const name of sql.match(/(?<=^alter table public\.)\w+/gm) ?? []) expect(tables).toContain(name);
  });

  it('lets clients read through one rule, and write nothing', () => {
    for (const table of tables) {
      expect(sql).toContain(`alter table public.${table} enable row level security;`);
      expect(sql).toContain(`revoke all on table public.${table} from public, anon, authenticated;`);
    }
    expect(sql.match(/^grant .* on table .* to authenticated;/gm))
      .toEqual(tables.map((table) => `grant select on table public.${table} to authenticated;`));
    expect(sql.match(/^  for \w+$/gm)).toEqual(tables.map(() => '  for select'));
    expect(sql.match(/^  using \(\w+ in \(select public\.current_friend_plan_ids\(\)\)\);$/gm)).toHaveLength(4);
  });

  it('revokes every function it creates, and grants only those people call', () => {
    const created = [...sql.matchAll(/^create function public\.(\w+)\(/gm)].map(([, name]) => name);
    const revoked = sql.match(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/m)?.[1];
    const granted = sql.match(/^grant execute on function([\s\S]*?)to authenticated;/m)?.[1];

    expect(created).toHaveLength(9);
    for (const name of created) {
      expect(revoked).toContain(`public.${name}(`);
      expect(granted?.includes(`public.${name}(`))
        .toBe(!['lock_friend_plan', 'insert_friend_plan_times'].includes(name));
    }
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(9);
  });

  // Anything that waits while holding the plan can deadlock with an account deletion.
  it('waits for only its first lock', () => {
    const waits = [...sql.matchAll(/^\s*for (?:update|key share);$/gm)].map(({ index }) =>
      [...sql.slice(0, index).matchAll(/^create function public\.(\w+)\(/gm)].at(-1)?.[1]);

    expect(waits).toEqual(['lock_friend_plan', 'start_friend_plan']);
  });
});

describe('counted lists migration (MOV-657)', () => {
  const sql = readFileSync('supabase/migrations/20261227150000_mov_657_counted_lists.sql', 'utf8');
  const functions = [
    'set_friend_circle_list_counts', 'current_friend_circle_counted_list_ids', 'friend_circle_shared_movies',
  ];

  it('replaces the shared-movies function, and changes no existing table or row', () => {
    expect(sql.match(/^drop .*$/gm)).toEqual(['drop function public.friend_circle_shared_movies();']);
    expect(sql).not.toMatch(/^(update|delete|truncate|insert)\b|create or replace|create trigger/im);
    expect(sql.match(/(?<=^(?:create|alter) table public\.)\w+/gm))
      .toEqual(['friend_circle_counted_lists', 'friend_circle_counted_lists']);
  });

  it('keeps the table from every signed-in client', () => {
    expect(sql).toContain('alter table public.friend_circle_counted_lists enable row level security;');
    expect(sql).toContain('revoke all on table public.friend_circle_counted_lists from public, anon, authenticated;');
    expect(sql).not.toMatch(/^create policy|on table [\w.]+ to authenticated/m);
  });

  it('revokes every function it creates, and grants them to signed-in people only', () => {
    expect([...sql.matchAll(/^create function public\.(\w+)\(/gm)].map(([, name]) => name)).toEqual(functions);
    const revoked = sql.match(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/m)?.[1];
    const granted = sql.match(/^grant execute on function([\s\S]*?)to authenticated;/m)?.[1];
    for (const name of functions) {
      expect(revoked).toContain(`public.${name}(`);
      expect(granted).toContain(`public.${name}(`);
    }
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(3);
  });

  // Anything that waits while holding the circle can deadlock with an account deletion.
  it('waits for the circle only', () => {
    expect(sql.match(/^\s*for (?:update|key share).*;$/gm)?.map((line) => line.trim()))
      .toEqual(['for key share;', 'for key share nowait;', 'for key share nowait;']);
  });
});

describe('named circles migration (MOV-690)', () => {
  const sql = readFileSync('supabase/migrations/20261228210000_mov_690_name_the_circle.sql', 'utf8');
  const helpers = [
    'lock_named_friend_circle_in_charge', 'delete_own_friend_circle_member',
    'own_friend_circle_counted_list_ids', 'shared_movies_in_friend_circles',
  ];
  const defined = [...sql.matchAll(/^create (?:or replace )?function public\.(\w+)\(/gm)].map(([, name]) => name);

  it('changes functions and two read policies, and no table or row', () => {
    expect(sql).not.toMatch(/^(update|delete|truncate|insert|(create|alter|drop) (table|index|trigger))\b/im);
    expect(sql.match(/^drop .*$/gm)).toEqual(['drop function public.lock_friend_circle_in_charge();']);
    expect(sql.match(/^alter .*$/gm)).toHaveLength(2);
    expect(sql.match(/^  using \(\w+ in \(select public\.current_friend_circle_ids\(\)\)\);$/gm)).toHaveLength(2);
  });

  it('gives every function its own name, and only signed-in people those meant for them', () => {
    const revoked = sql.match(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/m)?.[1];
    const granted = sql.match(/^grant execute on function([\s\S]*?)to authenticated;/m)?.[1];

    expect(defined).toHaveLength(19);
    expect(new Set(defined).size).toBe(defined.length);
    for (const name of defined) {
      expect(revoked).toContain(`public.${name}(`);
      expect(granted?.includes(`public.${name}(`)).toBe(!helpers.includes(name));
    }
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(defined.length);
  });

  // Anything that waits while holding the circle can deadlock with an account deletion.
  it('waits for one lock in each function', () => {
    const waits = [...sql.matchAll(/^\s*for (?:update|key share);$/gm)].map(({ index }) =>
      [...sql.slice(0, index).matchAll(/^create (?:or replace )?function public\.(\w+)\(/gm)].at(-1)?.[1]);

    expect(waits).toEqual([
      'lock_named_friend_circle_in_charge', 'delete_own_friend_circle_member',
      'set_named_friend_circle_list_counts', 'start_friend_plan',
    ]);
  });
});

describe('several circles migration (MOV-691)', () => {
  const sql = readFileSync('supabase/migrations/20261228220000_mov_691_several_circles.sql', 'utf8');
  const helpers = [
    'lock_friend_circle_actor', 'require_friend_circle_place', 'create_friend_circle_within', 'join_friend_circle_within',
  ];
  const defined = [...sql.matchAll(/^create (?:or replace )?function public\.(\w+)\(/gm)].map(([, name]) => name);
  const bodyOf = (name: string) => sql.slice(sql.indexOf(`function public.${name}(`)).split('\n$$;')[0];

  it('changes one constraint, one index and functions, and no row', () => {
    expect(sql).not.toMatch(/^(update|delete|truncate|insert|drop)\b/im);
    expect(sql.match(/^(?:create|alter) (?!(?:or replace )?function).*$/gm)).toEqual([
      'alter table public.friend_circle_members', 'create index friend_circle_members_user_order_idx',
    ]);
    expect(sql).toMatch(/drop constraint friend_circle_members_user_id_key,\s+add constraint \w+ unique \(circle_id, user_id\);/);
  });

  it('no longer needs the constraint it drops, and drops it after the last function that did', () => {
    expect(sql).not.toMatch(/on conflict/i);
    expect(sql.lastIndexOf('\n$$;')).toBeLessThan(sql.indexOf('drop constraint'));
  });

  it('lets only signed-in people call the four functions meant for them', () => {
    const revoked = sql.match(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/m)?.[1];
    const granted = sql.match(/^grant execute on function([\s\S]*?)to authenticated;/m)?.[1];

    expect(defined).toHaveLength(8);
    for (const name of defined) {
      expect(revoked).toContain(`public.${name}(`);
      expect(granted?.includes(`public.${name}(`)).toBe(!helpers.includes(name));
    }
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(defined.length);
  });

  it('keeps the older functions to one circle, and the new ones to 10', () => {
    for (const verb of ['create', 'join']) {
      expect(bodyOf(`${verb}_friend_circle`)).toMatch(/_within\(\w+, member_name, 1\)/);
      expect(bodyOf(`${verb}_another_friend_circle`)).toMatch(/_within\(\w+, member_name, 10\)/);
    }
  });

  // Something that held the circle and waited for the person could deadlock with a join.
  it('locks the person, then the circle, then rechecks and counts', () => {
    const body = bodyOf('join_friend_circle_within');
    const steps = [
      body.indexOf('public.lock_friend_circle_actor('),
      body.search(/where circles\.id = target_circle_id\s+for update;/),
      body.indexOf('links.expires_at > clock_timestamp()'),
      body.indexOf('public.require_friend_circle_place('),
      body.indexOf('>= 20'),
      body.indexOf('insert into public.friend_circle_members'),
    ];

    expect(steps[0]).toBeGreaterThan(0);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(sql.match(/pg_advisory_xact_lock/g)).toHaveLength(1);
  });
});

describe('push devices migration (MOV-661)', () => {
  const sql = readFileSync('supabase/migrations/20261227180000_mov_661_push_devices.sql', 'utf8');
  const functions = ['register_push_device', 'forget_push_device'];

  it('only adds: it changes no existing table, function, or row, and adds no trigger', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|create or replace|create trigger/im);
    expect(sql.match(/(?<=^(?:create|alter) table public\.)\w+/gm)).toEqual(['push_devices', 'push_devices']);
  });

  it('keeps the table and its functions for the server alone', () => {
    expect(sql).toContain('alter table public.push_devices enable row level security;');
    expect(sql).toContain('revoke all on table public.push_devices from public, anon, authenticated;');
    expect(sql).not.toMatch(/^create policy|security definer|^to authenticated/m);
    expect(sql.match(/^grant .* on table .*;$/gm))
      .toEqual(['grant select, insert, update, delete on table public.push_devices to service_role;']);

    expect([...sql.matchAll(/^create function public\.(\w+)\(/gm)].map(([, name]) => name)).toEqual(functions);
    const revoked = sql.match(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/m)?.[1];
    const granted = sql.match(/^grant execute on function([\s\S]*?)to service_role;/m)?.[1];
    for (const name of functions) {
      expect(revoked).toContain(`public.${name}(`);
      expect(granted).toContain(`public.${name}(`);
    }
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(2);
  });

  it('deletes the phones with their account', () => {
    expect(sql).toContain('user_id uuid not null references auth.users (id) on delete cascade');
  });
});

describe('theater checks migration (MOV-685)', () => {
  const sql = readFileSync('supabase/migrations/20261228200000_mov_685_theater_checks.sql', 'utf8');

  it('only adds one table, for the server alone', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|^create (policy|trigger|function|or replace)/im);
    expect(sql.match(/(?<=^(?:create|alter) table public\.)\w+/gm)).toEqual(['theater_checks', 'theater_checks']);
    expect(sql).toContain('alter table public.theater_checks enable row level security;');
    expect(sql).toContain('revoke all on table public.theater_checks from public, anon, authenticated;');
    expect(sql.match(/^grant .*;$/gm))
      .toEqual(['grant select, insert, update, delete on table public.theater_checks to service_role;']);
  });

  it('holds one row at most', () => {
    expect(sql).toContain('id boolean primary key default true');
    expect(sql).toContain('check (id)');
  });
});

describe('home ZIP migration (MOV-762)', () => {
  const sql = readFileSync('supabase/migrations/20261230020000_mov_762_home_zips.sql', 'utf8');
  const tables = ['home_zips', 'area_checks', 'region_theaters'];

  it('only adds three tables', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|^create (trigger|function|or replace)/im);
    expect(sql.match(/(?<=^create table public\.)\w+/gm)).toEqual(tables);
    expect(sql.match(/(?<=^alter table public\.)\w+(?= enable row level security;$)/gm)).toEqual(tables);
  });

  it('gives people their own home ZIP only, and the rest to the server alone', () => {
    for (const table of tables) {
      expect(sql).toContain(`revoke all on table public.${table} from public, anon, authenticated, service_role;`);
    }
    expect(sql.match(/^grant .*;$/gm)).toEqual([
      'grant select, insert, update, delete on table public.home_zips to authenticated;',
      'grant select on table public.home_zips to service_role;',
      'grant select, insert, update, delete on table public.area_checks to service_role;',
      'grant select, insert, update, delete on table public.region_theaters to service_role;',
    ]);
    const policies = sql.match(/^create policy[\s\S]*?;$/gm);
    expect(policies).toHaveLength(4);
    for (const policy of policies!) {
      expect(policy).toContain('on public.home_zips');
      expect(policy).toMatch(/to authenticated\s+(using|with check) \(user_id = \(select auth\.uid\(\)\)\)/);
    }
  });

  it('deletes the home ZIP with its account', () => {
    expect(sql).toContain('user_id uuid primary key references auth.users (id) on delete cascade');
  });
});

describe('home ZIP checks migration (MOV-771)', () => {
  const sql = readFileSync('supabase/migrations/20261230170000_mov_771_home_zip_checks.sql', 'utf8');
  const tables = ['home_zip_checks', 'showtimes_lookups'];

  it('only adds two tables and a function', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|or replace|create (trigger|policy)/im);
    expect(sql.match(/(?<=^create table public\.)\w+/gm)).toEqual(tables);
    expect(sql.match(/(?<=^alter table public\.)\w+(?= enable row level security;$)/gm)).toEqual(tables);
    expect(sql.match(/(?<=^create function public\.)\w+/gm)).toEqual(['claim_home_zip_check']);
  });

  it('is for the server alone, and goes with the account', () => {
    for (const table of tables) {
      expect(sql).toContain(`revoke all on table public.${table} from public, anon, authenticated, service_role;`);
    }
    expect(sql).toMatch(/^revoke all on function public\.claim_home_zip_check\(uuid, integer\)\nfrom public, anon, authenticated, service_role;$/m);
    const grants = sql.match(/^grant .*;$/gm)!;
    expect(grants).toHaveLength(3);
    for (const grant of grants) expect(grant).toMatch(/ to service_role;$/);
    expect(sql).not.toMatch(/security definer/i);
    expect(sql).toContain('user_id uuid primary key references auth.users (id) on delete cascade');
  });
});

describe('seat notes migration (MOV-792)', () => {
  const sql = readFileSync('supabase/migrations/20270101060000_mov_792_seat_notes.sql', 'utf8');

  it('only adds a table, its trigger and a column', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|or replace/im);
    expect(sql.match(/^create (?!policy).*$/gm)).toEqual([
      'create table public.seat_notes (',
      'create unique index seat_notes_same_auditorium_key',
      'create function public.limit_seat_notes()',
      'create trigger limit_seat_notes',
    ]);
    expect(sql.match(/^alter .*$/gm)).toEqual([
      'alter table public.seat_notes enable row level security;', 'alter table public.friend_plan_times',
    ]);
    expect(sql).toContain('  add column auditorium text,\n');
  });

  it('gives people their own notes only, and the server none', () => {
    expect(sql).toContain('revoke all on table public.seat_notes from public, anon, authenticated, service_role;');
    expect(sql).toContain(
      'revoke all on function public.limit_seat_notes() from public, anon, authenticated, service_role;',
    );
    const grants = sql.match(/^grant [\s\S]*?;$/gm)!;
    expect(grants).toHaveLength(2);
    for (const grant of grants) expect(grant).toMatch(/on table public\.seat_notes to authenticated;$/);
    expect(grants[1]).not.toContain('user_id');
    expect(sql).not.toMatch(/security definer/i);

    const policies = sql.match(/^create policy[\s\S]*?;$/gm)!;
    expect(policies.map((policy) => policy.match(/for (\w+)/)![1])).toEqual(['select', 'insert', 'update', 'delete']);
    for (const policy of policies) {
      expect(policy).toMatch(/to authenticated\s+(using|with check) \(user_id = \(select auth\.uid\(\)\)\)/);
    }
  });

  it('deletes the notes with their account', () => {
    expect(sql).toContain('user_id uuid not null references auth.users (id) on delete cascade');
  });
});

describe("tonight's vote migration (MOV-714)", () => {
  const sql = readFileSync('supabase/migrations/20261229010000_mov_714_tonights_vote.sql', 'utf8');
  const list = (pattern: RegExp) => [...(sql.match(pattern)?.[1] ?? '').matchAll(/public\.(\w+)\(/g)]
    .map(([, name]) => name);

  it('only adds: it changes no existing table, function, or row, and adds no trigger', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|create or replace|create trigger/im);
    const tables = ['watchlist_member_names', 'watchlist_votes', 'watchlist_vote_people', 'watchlist_picks'];
    expect(sql.match(/(?<=^create table public\.)\w+/gm)).toEqual(tables);
    expect(sql.match(/(?<=^alter table public\.)\w+/gm)).toEqual(tables);
  });

  it('gives clients no table, and the server no answers', () => {
    expect(sql).not.toMatch(/^create policy|on table .*\s+to (anon|authenticated)/m);
    expect(sql.match(/^revoke all on table .* from public, anon, authenticated, service_role;$/gm)).toHaveLength(4);
    expect(sql).toMatch(/grant select \(vote_id, membership_id, user_id, finished_at\)\s+on table public\.watchlist_vote_people/);
    expect(sql).not.toContain('grant select on table public.watchlist_vote_people');
  });

  it('opens only the functions that check the caller', () => {
    const created = [...sql.matchAll(/^create function public\.(\w+)\(/gm)].map(([, name]) => name);
    const definers = [...sql.matchAll(/^create function public\.(\w+)\((?:(?!^\$\$)[\s\S])*?^security definer$/gm)]
      .map(([, name]) => name);
    expect(list(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/m)).toEqual(created);
    expect(list(/^grant execute on function([\s\S]*?)to authenticated;/m)).toEqual(definers);
    expect(definers).toHaveLength(10);
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(created.length);
  });
});

describe('home or theater vote migration (MOV-775)', () => {
  const sql = readFileSync('supabase/migrations/20261231010000_mov_775_home_or_theater_vote.sql', 'utf8');
  const names = (text = '') => [...text.matchAll(/public\.(\w+)\(/g)].map(([, name]) => name);
  const created = names(sql.match(/^create function public\.\w+\(/gm)!.join());

  it('changes no row, and leaves one function for each name', () => {
    expect(sql).not.toMatch(/^(update|delete|truncate|insert)\b|create trigger/im);
    const dropped = ['start_watchlist_vote', 'add_watchlist_vote_movies'];
    expect(names(sql.match(/^drop .*$/gm)!.join())).toEqual(dropped);
    expect(created).toEqual(expect.arrayContaining(dropped));
    expect(new Set(created).size).toBe(created.length);
  });

  it('opens no table to clients, and the ZIP code not even to the server', () => {
    expect(sql).not.toMatch(/^create policy|on table .*\s+to (anon|authenticated)/m);
    expect(sql).toContain('revoke select on table public.watchlist_votes from service_role;');
    expect(sql).toMatch(/grant select \(id, watchlist_id, item_ids, started_at, place\)\s+on table public\.watchlist_votes to service_role;/);
  });

  it('starts every new function from no grants', () => {
    const revoked = [...sql.matchAll(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/gm)];
    expect(revoked.flatMap(([, text]) => names(text)).sort()).toEqual([...created].sort());
    expect(names(sql.match(/^grant execute on function([\s\S]*?)to authenticated;/m)![1]))
      .toEqual(['start_watchlist_vote', 'add_watchlist_vote_movies']);
    const bodies = sql.match(/^create (or replace )?function/gm)!;
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(bodies.length);
  });
});

describe('home or theater vote gaps migration (MOV-775)', () => {
  const sql = readFileSync('supabase/migrations/20261231020000_mov_775_vote_gaps.sql', 'utf8');

  it('only replaces functions, and closes the one it adds', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert|alter|grant)\b|create (table|trigger|policy)/im);
    expect(sql.match(/(?<=^create function public\.)\w+/gm)).toEqual(['is_watchlist_vote_under_way']);
    expect(sql).toMatch(/^revoke all on function public\.is_watchlist_vote_under_way\(uuid\)\nfrom public, anon, authenticated, service_role;$/m);
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(sql.match(/^create (or replace )?function/gm)!.length);
  });
});

describe('custom list order migration (MOV-706)', () => {
  const sql = readFileSync('supabase/migrations/20261229030000_mov_706_custom_list_order.sql', 'utf8');
  const names = (pattern: RegExp) => [...(sql.match(pattern)?.[1] ?? '').matchAll(/public\.(\w+)\(/g)]
    .map(([, name]) => name);

  it('only adds: no existing row or function changes', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|create or replace/im);
    expect(sql.match(/(?<=^alter table public\.)\w+/gm)).toEqual(['watchlist_items']);
    expect(sql).toMatch(/add column position integer,\n\s*add column placed_at timestamptz,/);
  });

  it('closes the new columns to signed-in clients and keeps the others open', () => {
    const columns = 'id, user_id, watchlist_id, movie_id, added_at';
    expect(sql).toContain('revoke insert, update on table public.watchlist_items from authenticated;');
    expect(sql).toContain(`grant insert (${columns}),\n  update (${columns})\n  on table public.watchlist_items to authenticated;`);
  });

  it('opens only the functions that check the caller', () => {
    const created = [...sql.matchAll(/^create function public\.(\w+)\(/gm)].map(([, name]) => name);
    const definers = [...sql.matchAll(/^create function public\.(\w+)\((?:(?!^\$\$)[\s\S])*?^security definer$/gm)]
      .map(([, name]) => name);
    expect(names(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/m)).toEqual(created);
    expect(names(/^grant execute on function([\s\S]*?)to authenticated;/m)).toEqual(definers);
    expect(definers).toHaveLength(5);
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(created.length);
    expect(sql.match(/^  perform public\.lock_list_order\(target_watchlist_id\);$/gm)).toHaveLength(4);
  });
});

describe('own list order migration (MOV-728)', () => {
  const sql = readFileSync('supabase/migrations/20261229040000_mov_728_own_list_order.sql', 'utf8');
  const names = (pattern: RegExp) => [...(sql.match(pattern)?.[1] ?? '').matchAll(/public\.(\w+)\(/g)]
    .map(([, name]) => name);

  it('only adds: no existing row, column or function changes', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b|create or replace/im);
    expect(sql.match(/(?<=^(?:create|alter) table public\.)\w+/gm))
      .toEqual(['watchlist_own_places', 'watchlist_own_places']);
  });

  it('lets a client read only its own rows, and the server none', () => {
    expect(sql).toContain('alter table public.watchlist_own_places enable row level security;');
    expect(sql).toContain('revoke all on table public.watchlist_own_places from public, anon, authenticated, service_role;');
    expect(sql.match(/^grant .* on table .*;$/gm))
      .toEqual(['grant select on table public.watchlist_own_places to authenticated;']);
    expect(sql.match(/^create policy/gm)).toHaveLength(1);
    expect(sql).toMatch(/for select\n\s*to authenticated\n\s*using \(\n\s*user_id = \(select auth\.uid\(\)\)\n\s*and /);
  });

  it('opens only the functions that check the caller', () => {
    const created = [...sql.matchAll(/^create function public\.(\w+)\(/gm)].map(([, name]) => name);
    const open = names(/^grant execute on function([\s\S]*?)to authenticated;/m);
    expect(names(/^revoke all on function([\s\S]*?)from public, anon, authenticated, service_role;/m)).toEqual(created);
    expect(open).toHaveLength(5);
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(created.length);
    expect(sql.match(/^  perform public\.lock_own_list_order\(target_watchlist_id\);$/gm)).toHaveLength(4);
    // None takes a person from the caller.
    expect(sql).not.toMatch(/target_user_id/);
  });
});

describe('list order owner choice migration (MOV-733)', () => {
  const sql = readFileSync('supabase/migrations/20261229050000_mov_733_order_owner_choice.sql', 'utf8');

  it('adds one column that starts with everyone, and replaces only the rule', () => {
    expect(sql).not.toMatch(/^(drop|update|delete|truncate|insert)\b/im);
    expect(sql.match(/(?<=^alter table public\.)\w+/gm)).toEqual(['watchlists']);
    expect(sql.match(/add column .*/g)).toEqual(['add column only_owner_orders boolean not null default false,']);
    expect(sql.match(/(?<=^create or replace function public\.)\w+/gm)).toEqual(['can_change_list_order']);
  });

  it('opens one function to signed-in people, and nothing on the table', () => {
    expect(sql.match(/(?<=^create function public\.)\w+/gm)).toEqual(['set_only_owner_orders']);
    expect(sql).toMatch(/^revoke all on function public\.set_only_owner_orders\(uuid, boolean\)\nfrom public, anon, authenticated, service_role;$/m);
    expect(sql.match(/^grant .*$/gm))
      .toEqual(['grant execute on function public.set_only_owner_orders(uuid, boolean) to authenticated;']);
    expect(sql.match(/^set search_path = ''$/gm)).toHaveLength(2);
  });
});
