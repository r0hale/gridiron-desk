-- Gridiron Desk schema. Run once in the Supabase SQL editor.
-- Row-level security: each signed-in user reads and writes only their own rows.

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  source text not null check (source in ('sleeper', 'espn', 'manual')),
  source_ref jsonb not null default '{}'::jsonb,
  scoring jsonb not null default '{"preset":"ppr"}'::jsonb,
  slots jsonb not null default '[]'::jsonb,
  players jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists teams_user_id on public.teams (user_id);

create table if not exists public.imported_rankings (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source text not null check (source in ('espn', 'fp', 'wp')),
  imported_at timestamptz not null default now(),
  rows jsonb not null default '[]'::jsonb,
  primary key (user_id, source)
);

alter table public.teams enable row level security;
alter table public.imported_rankings enable row level security;

drop policy if exists "own teams" on public.teams;
create policy "own teams" on public.teams for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own rankings" on public.imported_rankings;
create policy "own rankings" on public.imported_rankings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Newer Supabase projects don't grant table access automatically. Signed-in users only;
-- the policies above still limit them to their own rows. Signed-out visitors get nothing.
grant select, insert, update, delete on public.teams, public.imported_rankings to authenticated;
