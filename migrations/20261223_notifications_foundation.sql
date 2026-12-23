-- Additive notification foundation. Existing tables and records remain untouched.
begin;

create table if not exists public.oa_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  notification_type text not null check (notification_type ~ '^[a-z][a-z0-9_.-]{1,63}$'),
  title text not null check (char_length(title) between 1 and 160),
  body text not null default '' check (char_length(body) <= 1000),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint oa_notifications_read_after_create check (read_at is null or read_at >= created_at)
);

create index if not exists oa_notifications_user_created_idx
  on public.oa_notifications (user_id, created_at desc, id desc);

create index if not exists oa_notifications_unread_idx
  on public.oa_notifications (user_id, created_at desc)
  where read_at is null;

alter table public.oa_notifications enable row level security;

drop policy if exists oa_notifications_select_own on public.oa_notifications;
create policy oa_notifications_select_own
  on public.oa_notifications for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists oa_notifications_update_own on public.oa_notifications;
create policy oa_notifications_update_own
  on public.oa_notifications for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.oa_notifications from anon, authenticated;
grant select, update on public.oa_notifications to authenticated;
grant all on public.oa_notifications to service_role;

commit;
