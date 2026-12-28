-- MOV-714: a vote with a place that doesn't count right now is over. A list's owner can
-- change a membership directly. Before this, unaccepting someone for a moment opened the
-- totals of the others. Whoever really leaves has no row, so the vote goes on without them.
create or replace function public.is_watchlist_vote_open(target_vote_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.watchlist_votes as votes
    where votes.id = target_vote_id and public.is_still_tonight(votes.started_at)
  ) and (
    select count(*) >= 2 and count(*) = (
      select count(*) from public.watchlist_vote_people as people where people.vote_id = target_vote_id
    )
    from public.counted_watchlist_vote_people(target_vote_id)
  );
$$;
