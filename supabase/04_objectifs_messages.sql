-- =====================================================================
--  Objectifs + messagerie coach / athlète
--  À coller dans Supabase > SQL Editor > New query > Run.
--  N'efface rien : peut être lancé sur une base déjà utilisée, et relancé.
-- =====================================================================

-- ---------- Objectifs ----------
create table if not exists public.goals (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,     -- à qui est l'objectif
  created_by   uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind         text not null check (kind in ('charge', 'poids_corps')),
  exercise_id  uuid references public.exercises(id) on delete cascade,            -- pour kind = 'charge'
  start_value  numeric(6,2),
  target_value numeric(6,2) not null check (target_value > 0),
  deadline     date,
  note         text check (length(note) <= 300),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (kind <> 'charge' or exercise_id is not null)
);
alter table public.goals enable row level security;
-- Lecture : mes objectifs + ceux de la personne liée
drop policy if exists goals_select on public.goals;
create policy goals_select on public.goals for select to authenticated
  using (user_id = auth.uid() or public.is_linked(user_id));
-- Écriture : moi pour moi, ou le coach pour son athlète
drop policy if exists goals_insert on public.goals;
create policy goals_insert on public.goals for insert to authenticated
  with check (created_by = auth.uid() and (user_id = auth.uid() or public.is_coach_of(user_id)));
drop policy if exists goals_update on public.goals;
create policy goals_update on public.goals for update to authenticated
  using (user_id = auth.uid() or public.is_coach_of(user_id))
  with check (user_id = auth.uid() or public.is_coach_of(user_id));
drop policy if exists goals_delete on public.goals;
create policy goals_delete on public.goals for delete to authenticated
  using (user_id = auth.uid() or public.is_coach_of(user_id));
drop trigger if exists trg_touch_goals on public.goals;
create trigger trg_touch_goals before update on public.goals
  for each row execute function public.touch_updated_at();

-- ---------- Messages ----------
create table if not exists public.messages (
  id           uuid primary key default gen_random_uuid(),
  sender_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  body         text not null check (length(body) between 1 and 2000),
  read_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists messages_pair_idx on public.messages (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at);
alter table public.messages enable row level security;
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
  using (sender_id = auth.uid() or recipient_id = auth.uid());
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
  with check (sender_id = auth.uid() and public.is_linked(recipient_id));
-- Le destinataire marque comme lu ; l'expéditeur peut corriger son message
drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages for update to authenticated
  using (recipient_id = auth.uid() or sender_id = auth.uid())
  with check (recipient_id = auth.uid() or sender_id = auth.uid());
drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages for delete to authenticated
  using (sender_id = auth.uid());

-- ---------- Notifications pour ces nouveautés ----------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('workout', 'comment', 'program', 'link', 'goal', 'message'));

create or replace function public.notify_new_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (recipient_id, actor_id, kind, message)
  select new.recipient_id, new.sender_id, 'message',
         p.display_name || ' : ' || left(new.body, 80)
  from profiles p where p.id = new.sender_id;
  return new;
end $$;
drop trigger if exists trg_notify_new_message on public.messages;
create trigger trg_notify_new_message after insert on public.messages
  for each row execute function public.notify_new_message();

create or replace function public.notify_new_goal()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.created_by <> new.user_id then
    insert into notifications (recipient_id, actor_id, kind, message)
    select new.user_id, new.created_by, 'goal', p.display_name || ' t''a fixé un nouvel objectif'
    from profiles p where p.id = new.created_by;
  end if;
  return new;
end $$;
drop trigger if exists trg_notify_new_goal on public.goals;
create trigger trg_notify_new_goal after insert on public.goals
  for each row execute function public.notify_new_goal();

-- Pas de notification « a commencé une séance » pour une séance ajoutée après coup (import de notes)
create or replace function public.notify_new_workout()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if new.performed_on < current_date then return new; end if;
  select display_name into v_name from profiles where id = new.user_id;
  insert into notifications (recipient_id, actor_id, kind, workout_id, message)
  select l.coach_id, new.user_id, 'workout', new.id,
         v_name || ' a commencé une séance' || coalesce(' : ' || new.split_label, '')
  from links l where l.athlete_id = new.user_id;
  insert into notifications (recipient_id, actor_id, kind, workout_id, message)
  select l.athlete_id, new.user_id, 'workout', new.id,
         v_name || ' a commencé une séance' || coalesce(' : ' || new.split_label, '')
  from links l where l.coach_id = new.user_id and l.coach_shares_data;
  return new;
end $$;

grant select, insert, update, delete on public.goals, public.messages to authenticated;
revoke all on public.goals, public.messages from anon;

-- Temps réel pour la messagerie
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;
