create table if not exists client_debug_logs (
  id uuid default gen_random_uuid() primary key,
  created_at timestamptz default now(),
  user_id uuid,
  session_id text,
  event text,
  detail jsonb,
  user_agent text
);

alter table client_debug_logs enable row level security;

drop policy if exists "Users can insert their own debug logs" on client_debug_logs;
create policy "Users can insert their own debug logs"
  on client_debug_logs for insert
  to authenticated
  with check (user_id = auth.uid() or user_id is null);

drop policy if exists "Admins can select debug logs" on client_debug_logs;
create policy "Admins can select debug logs"
  on client_debug_logs for select
  to authenticated
  using (
    (select email from auth.users where id = auth.uid()) = 'taylorselgas@gmail.com'
  );
