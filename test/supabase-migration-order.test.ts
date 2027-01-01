/**
 * Migration ordering guard.
 *
 * MOV-330's invariant migration must apply strictly after the migrations it
 * depends on: 20260625150000 creates the objects it rewrites, and 20260710000000
 * issues the `authenticated` grants it narrows to a single column. Supabase
 * applies migrations in filename order, so a filename that sorts earlier — or a
 * duplicated timestamp — would silently change what this migration runs against.
 *
 * Lane: unit (npm run lane:unit)
 */

import { readdirSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const migrations = readdirSync('supabase/migrations')
  .filter((filename) => filename.endsWith('.sql'))
  .sort();

describe('Supabase migration ordering', () => {
  it('applies ownership and creation fixes after their prerequisites, on unique timestamps', () => {
    const timestamps = migrations.map((filename) => filename.split('_')[0]);

    const invariants = migrations.indexOf(
      '20260924000000_mov_330_watchlist_ownership_invariants.sql',
    );
    expect(invariants).toBeGreaterThanOrEqual(0);
    for (const prerequisite of [
      '20260625150000_issue_69_multi_watchlist_schema.sql',
      '20260710000000_issue_200_ensure_authenticated_grants.sql',
    ]) {
      const index = migrations.indexOf(prerequisite);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(invariants).toBeGreaterThan(index);
    }
    expect(migrations.indexOf(
      '20260928183342_mov_407_watchlist_insert_returning.sql',
    )).toBeGreaterThan(invariants);
    // Replaces the update guard that the invariants migration creates.
    expect(migrations.indexOf(
      '20261226160000_mov_613_shared_list_handover.sql',
    )).toBeGreaterThan(invariants);
    // Reads personal lists and watched marks.
    expect(migrations.indexOf(
      '20261227040000_mov_636_friend_circles.sql',
    )).toBeGreaterThan(migrations.indexOf('20261223190000_mov_533_watched_movies.sql'));
    // Refers to circles and their members.
    expect(migrations.indexOf(
      '20261227050000_mov_643_movie_plans.sql',
    )).toBeGreaterThan(migrations.indexOf('20261227040000_mov_636_friend_circles.sql'));
    // Replaces the shared-movies function that the circles migration creates.
    expect(migrations.indexOf(
      '20261227150000_mov_657_counted_lists.sql',
    )).toBeGreaterThan(migrations.indexOf('20261227040000_mov_636_friend_circles.sql'));
    // Replaces functions of all three friends circle migrations.
    expect(migrations.indexOf(
      '20261228210000_mov_690_name_the_circle.sql',
    )).toBeGreaterThan(Math.max(
      migrations.indexOf('20261227050000_mov_643_movie_plans.sql'),
      migrations.indexOf('20261227150000_mov_657_counted_lists.sql'),
    ));
    expect(migrations.indexOf(
      '20261228220000_mov_691_several_circles.sql',
    )).toBeGreaterThan(migrations.indexOf('20261228210000_mov_690_name_the_circle.sql'));
    // Uses the rule for names that circles use. The second replaces a function of the first.
    const vote = migrations.indexOf('20261229010000_mov_714_tonights_vote.sql');
    expect(vote).toBeGreaterThan(migrations.indexOf('20261227040000_mov_636_friend_circles.sql'));
    expect(migrations.indexOf('20261229020000_mov_714_vote_places_unchanged.sql')).toBeGreaterThan(vote);
    // Narrows the grants on watchlist_items, and its trigger builds on that table's own.
    expect(migrations.indexOf(
      '20261229030000_mov_706_custom_list_order.sql',
    )).toBeGreaterThan(migrations.indexOf('20260710000000_issue_200_ensure_authenticated_grants.sql'));
    // Uses a function of the vote's migration.
    expect(migrations.indexOf('20261229040000_mov_728_own_list_order.sql')).toBeGreaterThan(vote);
    // Replaces a function of the list order's migration.
    expect(migrations.indexOf('20261229050000_mov_733_order_owner_choice.sql'))
      .toBeGreaterThan(migrations.indexOf('20261229030000_mov_706_custom_list_order.sql'));
    // Production already has the ones before it, so it has to come after them all.
    expect(migrations.indexOf('20261230020000_mov_762_home_zips.sql'))
      .toBeGreaterThan(migrations.indexOf('20261229050000_mov_733_order_owner_choice.sql'));
    expect(migrations.indexOf('20261230170000_mov_771_home_zip_checks.sql'))
      .toBeGreaterThan(migrations.indexOf('20261230020000_mov_762_home_zips.sql'));
    // Replaces functions of the vote's migration, and production has all of these.
    expect(migrations.indexOf('20261231010000_mov_775_home_or_theater_vote.sql'))
      .toBeGreaterThan(migrations.indexOf('20261230170000_mov_771_home_zip_checks.sql'));
    // Replaces functions of the one before it.
    expect(migrations.indexOf('20261231020000_mov_775_vote_gaps.sql'))
      .toBeGreaterThan(migrations.indexOf('20261231010000_mov_775_home_or_theater_vote.sql'));
    // Adds to a table of the movie plans' migration, and production has all of these.
    expect(migrations.indexOf('20270101060000_mov_792_seat_notes.sql'))
      .toBeGreaterThan(migrations.indexOf('20261231020000_mov_775_vote_gaps.sql'));
    expect(new Set(timestamps).size).toBe(timestamps.length);
  });
});
