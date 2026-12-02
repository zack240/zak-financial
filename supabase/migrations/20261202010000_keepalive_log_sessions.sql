-- (1) Log setiap run keep-alive (GitHub Actions / skrip PC) supaya boleh disemak dlm Tetapan.
create table if not exists public.keepalive_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  source text not null default 'pc'
);
create index if not exists keepalive_log_at on public.keepalive_log (at desc);
alter table public.keepalive_log enable row level security;
alter table public.keepalive_log force row level security;
revoke all on public.keepalive_log from anon, authenticated;
grant select on public.keepalive_log to authenticated;
create policy owner_read on public.keepalive_log for select to authenticated using (public.is_owner());
revoke all on sequence public.keepalive_log_id_seq from anon, authenticated;

-- keepalive_touch kini terima sumber (lalai 'pc' = skrip Task Scheduler yang hantar {}).
-- Panggilan lama dgn body {} masih jalan (param ada nilai lalai).
drop function if exists public.keepalive_touch();
create or replace function public.keepalive_touch(p_source text default 'pc')
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare t timestamptz;
begin
  update public.keepalive_heartbeat set last_ping = now(), ping_count = ping_count + 1 where id = 1 returning last_ping into t;
  insert into public.keepalive_log (source) values (left(coalesce(nullif(p_source, ''), 'pc'), 20));
  delete from public.keepalive_log where at < now() - interval '120 days';
  return t;
end $$;
revoke all on function public.keepalive_touch(text) from public;
grant execute on function public.keepalive_touch(text) to anon;

-- (2) Sesi log masuk pemilik (peranti, IP, aktif terakhir). Baca sahaja; log keluar peranti lain guna auth.signOut({scope:'others'}).
create or replace function public.my_sessions()
returns table (id uuid, created_at timestamptz, refreshed_at timestamp, updated_at timestamptz, user_agent text, ip text, aal text, is_current boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.created_at, s.refreshed_at, s.updated_at, s.user_agent, host(s.ip), s.aal::text,
         s.id::text = (auth.jwt() ->> 'session_id')
    from auth.sessions s
   where s.user_id = auth.uid() and public.is_owner()
   order by coalesce(s.refreshed_at, s.updated_at, s.created_at) desc
$$;
revoke all on function public.my_sessions() from public;
grant execute on function public.my_sessions() to authenticated;
