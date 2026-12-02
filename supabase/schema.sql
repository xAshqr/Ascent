-- Ascent sync: run this once in your Supabase project (SQL Editor → New query → paste → Run).
--
-- Every piece of study data (one flashcard, one session, one resource, one setting...) is a row.
-- Each device pushes the rows it changed and pulls rows changed since it last looked (by seq).
-- When two devices change the same row, the later edit (mtime) wins.

create table if not exists public.items (
  user_id  uuid    not null default auth.uid() references auth.users on delete cascade,
  coll     text    not null,             -- where it lives, e.g. "cards[]" or "activity/reviews"
  id       text    not null,             -- which one
  data     jsonb,                        -- the record itself (null once deleted)
  ord      double precision not null default 0,  -- position in its list
  mtime    bigint  not null,             -- when it was changed, ms since 1970 (device clock)
  deleted  boolean not null default false,
  device   text,                         -- which device changed it last
  seq      bigint  not null,             -- server order of changes, for "what's new since"
  primary key (user_id, coll, id)
);

create sequence if not exists public.items_seq;
create index if not exists items_user_seq on public.items (user_id, seq);

alter table public.items enable row level security;
drop policy if exists "own rows" on public.items;
create policy "own rows" on public.items for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.items to authenticated;
grant usage on sequence public.items_seq to authenticated;

-- Push a batch of changed rows. A row is only replaced by a newer edit (higher mtime).
create or replace function public.push_items(rows jsonb) returns integer
language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into items as t (user_id, coll, id, data, ord, mtime, deleted, device, seq)
  select auth.uid(), r->>'coll', r->>'id',
         case when coalesce((r->>'deleted')::boolean, false) then null else r->'data' end,
         coalesce((r->>'ord')::float8, 0), (r->>'mtime')::bigint,
         coalesce((r->>'deleted')::boolean, false), r->>'device', nextval('items_seq')
  from jsonb_array_elements(rows) r
  on conflict (user_id, coll, id) do update
    set data = excluded.data, ord = excluded.ord, mtime = excluded.mtime,
        deleted = excluded.deleted, device = excluded.device, seq = excluded.seq
    where excluded.mtime > t.mtime;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function public.push_items(jsonb) to authenticated;

-- Keeps the free project from pausing: a scheduled job can call this every few days.
create or replace function public.ping() returns text language sql as $$ select 'ok' $$;
grant execute on function public.ping() to anon, authenticated;
