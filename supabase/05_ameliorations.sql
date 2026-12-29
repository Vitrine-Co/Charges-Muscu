-- =====================================================================
--  Améliorations (décembre 2026)
--  À coller dans Supabase > SQL Editor > New query > Run.
--  N'efface rien : peut être lancé sur une base déjà utilisée, et relancé.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Notifications de séance plus justes
--    - plus de notification quand on ouvre une séance sans rien y faire :
--      le coach est prévenu à la PREMIÈRE série enregistrée ;
--    - à la fin de la séance, un résumé (séries, tonnage, records, durée).
-- ---------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('workout','workout_done','comment','program','link','goal','message'));

drop trigger if exists trg_notify_new_workout on public.workouts;

create or replace function public.notify_workout_started()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_w workouts; v_name text; v_msg text;
begin
  -- seulement la toute première série de la séance
  if exists (select 1 from workout_sets where workout_id = new.workout_id and id <> new.id) then return new; end if;
  select * into v_w from workouts where id = new.workout_id;
  if v_w.performed_on < current_date then return new; end if; -- séance ajoutée après coup (oubli, import)
  select display_name into v_name from profiles where id = v_w.user_id;
  v_msg := v_name || ' a commencé sa séance' || coalesce(' : ' || v_w.split_label, '');
  insert into notifications (recipient_id, actor_id, kind, workout_id, message)
  select l.coach_id, v_w.user_id, 'workout', v_w.id, v_msg from links l where l.athlete_id = v_w.user_id;
  insert into notifications (recipient_id, actor_id, kind, workout_id, message)
  select l.athlete_id, v_w.user_id, 'workout', v_w.id, v_msg from links l where l.coach_id = v_w.user_id and l.coach_shares_data;
  return new;
end $$;

drop trigger if exists trg_notify_workout_started on public.workout_sets;
create trigger trg_notify_workout_started after insert on public.workout_sets
  for each row execute function public.notify_workout_started();

-- Fin de séance : l'appli enregistre la durée et/ou le ressenti => résumé envoyé une seule fois
create or replace function public.notify_workout_done()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text; v_sets int; v_ton numeric; v_prs int; v_msg text;
begin
  if not ((old.duration_min is null and new.duration_min is not null) or (old.rpe is null and new.rpe is not null)) then return new; end if;
  if new.performed_on < current_date - 7 then return new; end if; -- vieux imports : pas de notification
  if exists (select 1 from notifications where workout_id = new.id and kind = 'workout_done') then return new; end if;
  select count(*), coalesce(sum(weight_kg * reps), 0) into v_sets, v_ton
    from workout_sets where workout_id = new.id and not is_warmup;
  if v_sets = 0 then return new; end if;
  -- records : charge max de la séance supérieure à tout ce qui précède (hors machines assistées)
  select count(*) into v_prs from (
    select s.exercise_id, max(s.weight_kg) as best
    from workout_sets s join exercises e on e.id = s.exercise_id
    where s.workout_id = new.id and not s.is_warmup and s.weight_kg > 0 and e.name not ilike '%assist%'
    group by s.exercise_id
  ) cur
  where cur.best > (
    select max(s2.weight_kg) from workout_sets s2 join workouts w2 on w2.id = s2.workout_id
    where s2.user_id = new.user_id and s2.exercise_id = cur.exercise_id and not s2.is_warmup
      and (w2.performed_on < new.performed_on or (w2.performed_on = new.performed_on and w2.created_at < new.created_at)));
  select display_name into v_name from profiles where id = new.user_id;
  v_msg := v_name || case when new.performed_on < current_date
      then ' a ajouté sa séance du ' || to_char(new.performed_on, 'DD/MM') else ' a terminé sa séance' end
    || coalesce(' ' || new.split_label, '') || ' : '
    || v_sets || ' série' || case when v_sets > 1 then 's' else '' end
    || ', ' || replace(to_char(round(v_ton / 1000, 1), 'FM999990.0'), '.', ',') || ' t'
    || case when v_prs > 0 then ', ' || v_prs || ' record' || case when v_prs > 1 then 's' else '' end || ' 🏆' else '' end
    || coalesce(', ' || new.duration_min || ' min', '')
    || coalesce(', ressenti ' || new.rpe || '/10', '');
  insert into notifications (recipient_id, actor_id, kind, workout_id, message)
  select l.coach_id, new.user_id, 'workout_done', new.id, v_msg from links l where l.athlete_id = new.user_id;
  insert into notifications (recipient_id, actor_id, kind, workout_id, message)
  select l.athlete_id, new.user_id, 'workout_done', new.id, v_msg from links l where l.coach_id = new.user_id and l.coach_shares_data;
  return new;
end $$;

drop trigger if exists trg_notify_workout_done on public.workouts;
create trigger trg_notify_workout_done after update on public.workouts
  for each row execute function public.notify_workout_done();

-- ---------------------------------------------------------------------
-- 2. Bibliothèque : matériel Basic-Fit qui manquait (kettlebells, machine fessiers,
--    machine lombaires, rotation du buste, presse horizontale, Smith, gainage…)
-- ---------------------------------------------------------------------
insert into public.exercises (owner_id, name, muscle_group, equipment, is_unilateral) values
(null,'Swing kettlebell','Fessiers','kettlebell',false),
(null,'Goblet squat kettlebell','Quadriceps','kettlebell',false),
(null,'Soulevé de terre une jambe kettlebell','Ischios','kettlebell',true),
(null,'Rowing kettlebell','Dos','kettlebell',true),
(null,'Développé épaule kettlebell','Épaules','kettlebell',true),
(null,'Kickback fessier machine','Fessiers','machine',true),
(null,'Extension lombaires machine','Dos','machine',false),
(null,'Rotation du buste machine','Abdos','machine',false),
(null,'Presse à cuisses horizontale','Quadriceps','machine',false),
(null,'Fentes Smith','Quadriceps','smith',true),
(null,'Mollets Smith','Mollets','smith',false),
(null,'Fentes marchées haltères','Quadriceps','halteres',false),
(null,'Chaise (wall sit)','Quadriceps','poids_corps',false),
(null,'Gainage latéral','Abdos','poids_corps',false),
(null,'Roulette abdos','Abdos','poids_corps',false)
on conflict do nothing;

-- =====================================================================
-- 3. Superset, série dégressive (étape 6)
-- =====================================================================
alter table public.workout_sets add column if not exists is_dropset boolean not null default false;
alter table public.program_exercises add column if not exists superset_next boolean not null default false;

-- Version de la base : l'appli s'en sert pour savoir si ce script a été collé
create or replace function public.app_version() returns int
language sql stable as 'select 5';
grant execute on function public.app_version() to authenticated, anon;

-- =====================================================================
-- 4. Programme en rotation (étape 7) : 'week' = jours fixes, 'rotation' = Push → Pull → Legs…
-- =====================================================================
alter table public.programs add column if not exists mode text not null default 'week';
do $$ begin
  alter table public.programs add constraint programs_mode_check check (mode in ('week','rotation'));
exception when duplicate_object then null; end $$;

-- =====================================================================
-- 5. Supprimer mon compte (étape 8) : efface le compte et toutes ses données
-- =====================================================================
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Non connecté'; end if;
  -- ses propres séries et programmes d'abord (ils bloqueraient la suppression des exercices)
  delete from public.workout_sets where user_id = me;
  delete from public.programs where owner_id = me;
  -- un exercice perso encore utilisé par quelqu'un d'autre lui est confié
  update public.exercises e set owner_id = coalesce(
      (select s.user_id from public.workout_sets s where s.exercise_id = e.id limit 1),
      (select p.owner_id from public.program_exercises x join public.program_days d on d.id = x.program_day_id
         join public.programs p on p.id = d.program_id where x.exercise_id = e.id limit 1))
  where e.owner_id = me
    and (exists (select 1 from public.workout_sets s where s.exercise_id = e.id)
      or exists (select 1 from public.program_exercises x where x.exercise_id = e.id));
  -- le reste part en cascade avec le profil
  delete from auth.users where id = me;
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- =====================================================================
-- 6. Synchro légère (étape 9) : l'appli demande une « empreinte » de ses données
--    et ne recharge tout que si elle a changé.
-- =====================================================================
do $$ declare t text; begin
  foreach t in array array['profiles','links','exercises','program_days','program_exercises','comments','messages','notifications'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I add column if not exists updated_at timestamptz not null default now()', t);
      execute format('drop trigger if exists trg_touch_%s on public.%I', t, t);
      execute format('create trigger trg_touch_%s before update on public.%I for each row execute function public.touch_updated_at()', t, t);
    end if;
  end loop;
end $$;

-- Empreinte de tout ce que l'utilisateur peut lire (les règles d'accès s'appliquent : security invoker)
create or replace function public.sync_stamp() returns text
language plpgsql stable security invoker set search_path = public as $$
declare t text; v text; acc text := '';
begin
  foreach t in array array['profiles','links','exercises','programs','program_days','program_exercises','workouts',
      'workout_sets','cardio_sessions','body_measurements','comments','notifications','goals','messages','machine_photos','friendships'] loop
    if to_regclass('public.' || t) is not null then
      execute format('select count(*) || ''/'' || coalesce(max(updated_at)::text, '''') from public.%I', t) into v;
      acc := acc || t || '=' || v || ';';
    end if;
  end loop;
  return md5(acc);
end $$;
grant execute on function public.sync_stamp() to authenticated;

-- =====================================================================
-- 7. Notifications push (étape 10)
--    La fonction « push » (Edge Function) envoie les notifications ; elle crée
--    elle-même ses clés au premier appel : aucun secret à manipuler.
-- =====================================================================
do $$ begin
  create extension if not exists pg_net with schema extensions;
exception when others then raise notice 'pg_net indisponible : pas de push automatique (%)', sqlerrm;
end $$;

-- Réglages internes (lisibles seulement par le serveur)
create table if not exists public.push_config (
  id           int primary key default 1 check (id = 1),
  public_key   text,
  private_jwk  jsonb,
  secret       uuid not null default gen_random_uuid(),
  function_url text,
  updated_at   timestamptz not null default now()
);
alter table public.push_config enable row level security;
insert into public.push_config (id) values (1) on conflict (id) do nothing;

-- Téléphones abonnés aux notifications
create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_subs_own on public.push_subscriptions;
create policy push_subs_own on public.push_subscriptions for select using (user_id = auth.uid());

-- Minuteur de repos en cours (pour la notification « Repos terminé » écran verrouillé)
create table if not exists public.push_timers (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  token   uuid not null,
  fire_at timestamptz not null,
  label   text
);
alter table public.push_timers enable row level security;
-- tables internes : aucun accès direct depuis l'appli
revoke all on public.push_config, public.push_timers from anon, authenticated;

-- Abonner / désabonner ce téléphone (un téléphone = un seul compte à la fois)
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth);
end $$;
create or replace function public.delete_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;
revoke all on function public.save_push_subscription(text, text, text) from public, anon;
revoke all on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- Chaque notification de l'appli part aussi en push sur les téléphones abonnés
create or replace function public.push_on_notification() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  select function_url, secret into c from public.push_config where id = 1;
  if c.function_url is null or not exists (select 1 from public.push_subscriptions where user_id = new.recipient_id) then
    return new;
  end if;
  begin
    perform net.http_post(url := c.function_url,
      body := jsonb_build_object('action', 'notify', 'id', new.id, 'secret', c.secret),
      headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then null; -- jamais bloquant
  end;
  return new;
end $$;
drop trigger if exists trg_push_on_notification on public.notifications;
create trigger trg_push_on_notification after insert on public.notifications
  for each row execute function public.push_on_notification();

-- =====================================================================
-- 8. Amis : deux athlètes qui voient les séances et les records l'un de l'autre
-- =====================================================================
create table if not exists public.friendships (
  id         uuid primary key default gen_random_uuid(),
  user_a     uuid not null references public.profiles(id) on delete cascade,
  user_b     uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (user_a < user_b),               -- un seul lien par paire, dans un ordre fixe
  unique (user_a, user_b)
);
alter table public.friendships enable row level security;
drop policy if exists friendships_select on public.friendships;
create policy friendships_select on public.friendships for select to authenticated
  using (auth.uid() in (user_a, user_b));
drop policy if exists friendships_delete on public.friendships;
create policy friendships_delete on public.friendships for delete to authenticated
  using (auth.uid() in (user_a, user_b));
grant select, delete on public.friendships to authenticated;

-- Codes ami (6 caractères, 48 h, usage unique)
create table if not exists public.friend_codes (
  code       text primary key,
  owner_id   uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '48 hours',
  used_at    timestamptz
);
alter table public.friend_codes enable row level security;
revoke all on public.friend_codes from anon, authenticated;

create or replace function public.is_friend(p_other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from friendships
    where (user_a = auth.uid() and user_b = p_other) or (user_b = auth.uid() and user_a = p_other));
$$;

-- Les amis se voient (profil, messages, objectifs, photos de machines)…
create or replace function public.is_linked(p_other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from links
    where (coach_id = auth.uid() and athlete_id = p_other)
       or (athlete_id = auth.uid() and coach_id = p_other))
    or public.is_friend(p_other);
$$;

-- … et lisent les séances l'un de l'autre (sans pouvoir les modifier)
create or replace function public.can_read_user(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_user = auth.uid()
      or exists (select 1 from links where coach_id = auth.uid() and athlete_id = p_user)
      or exists (select 1 from links where athlete_id = auth.uid() and coach_id = p_user and coach_shares_data)
      or public.is_friend(p_user);
$$;

create or replace function public.create_friend_code()
returns text language plpgsql security definer set search_path = public as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea; v_code text;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  delete from friend_codes where owner_id = auth.uid() and used_at is null;
  loop
    v_bytes := uuid_send(gen_random_uuid()); v_code := '';
    for i in 0..5 loop v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1); end loop;
    exit when not exists (select 1 from friend_codes where code = v_code) and not exists (select 1 from invites where code = v_code);
  end loop;
  insert into friend_codes (code, owner_id) values (v_code, auth.uid());
  return v_code;
end $$;

create or replace function public.redeem_friend_code(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_fc friend_codes%rowtype; v_id uuid; a uuid; b uuid;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  select * into v_fc from friend_codes where code = upper(trim(p_code)) for update;
  if not found or v_fc.used_at is not null or v_fc.expires_at < now() then
    raise exception 'Code invalide ou expiré';
  end if;
  if v_fc.owner_id = auth.uid() then raise exception 'Tu ne peux pas utiliser ton propre code'; end if;
  a := least(v_fc.owner_id, auth.uid()); b := greatest(v_fc.owner_id, auth.uid());
  insert into friendships (user_a, user_b) values (a, b) on conflict (user_a, user_b) do nothing returning id into v_id;
  if v_id is null then select id into v_id from friendships where user_a = a and user_b = b; end if;
  update friend_codes set used_at = now() where code = v_fc.code;
  insert into notifications (recipient_id, actor_id, kind, message)
  select v_fc.owner_id, auth.uid(), 'link', display_name || ' et toi êtes maintenant amis : vous voyez vos séances' from profiles where id = auth.uid();
  return v_id;
end $$;
revoke execute on function public.create_friend_code() from public, anon;
revoke execute on function public.redeem_friend_code(text) from public, anon;
grant execute on function public.create_friend_code() to authenticated;
grant execute on function public.redeem_friend_code(text) to authenticated;

-- =====================================================================
-- 9. Séances préparées : programme « au choix » (le coach prépare des séances
--    sans jour fixe, l'athlète choisit laquelle il fait). weekday = simple ordre.
-- =====================================================================
alter table public.programs drop constraint if exists programs_mode_check;
alter table public.programs add constraint programs_mode_check check (mode in ('week','rotation','free'));
create or replace function public.app_version() returns int
language sql stable as 'select 6';
grant execute on function public.app_version() to authenticated, anon;
