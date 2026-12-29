-- =====================================================================
--  MUSCU APP (Dimitri & Xavien) — Schéma Supabase v1
--  À coller dans Supabase > SQL Editor > New query > Run
--  Le script peut être relancé : il supprime puis recrée tout (⚠️ efface les données).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Nettoyage (permet de relancer le script pendant le développement)
-- ---------------------------------------------------------------------
drop trigger if exists on_auth_user_created on auth.users;
drop table if exists public.friend_codes       cascade;
drop table if exists public.friendships        cascade;
drop table if exists public.push_timers        cascade;
drop table if exists public.push_subscriptions cascade;
drop table if exists public.push_config        cascade;
drop table if exists public.messages           cascade;
drop table if exists public.goals              cascade;
drop table if exists public.machine_photos     cascade;
drop table if exists public.notifications      cascade;
drop table if exists public.comments           cascade;
drop table if exists public.body_measurements  cascade;
drop table if exists public.cardio_sessions    cascade;
drop table if exists public.workout_sets       cascade;
drop table if exists public.workouts           cascade;
drop table if exists public.program_exercises  cascade;
drop table if exists public.program_days       cascade;
drop table if exists public.programs           cascade;
drop table if exists public.exercises          cascade;
drop table if exists public.invites            cascade;
drop table if exists public.links              cascade;
drop table if exists public.profiles           cascade;

-- =====================================================================
-- 1. TABLES
-- =====================================================================

-- Profil public de chaque utilisateur (créé automatiquement à l'inscription)
create table public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  display_name  text not null default '',
  role          text not null default 'athlete' check (role in ('athlete','coach')),
  created_at    timestamptz not null default now()
);

-- Lien athlète <-> coach (créé uniquement via la fonction redeem_invite)
create table public.links (
  id                  uuid primary key default gen_random_uuid(),
  athlete_id          uuid not null references public.profiles(id) on delete cascade,
  coach_id            uuid not null references public.profiles(id) on delete cascade,
  -- Le coach voit toujours les données de l'athlète.
  -- L'athlète ne voit celles du coach (comparaison) que si le coach l'autorise :
  coach_shares_data   boolean not null default false,
  created_at          timestamptz not null default now(),
  unique (athlete_id, coach_id),
  check (athlete_id <> coach_id)
);

-- Codes d'invitation générés par l'athlète (6 caractères, valables 48 h, usage unique)
create table public.invites (
  code        text primary key,
  athlete_id  uuid not null references public.profiles(id) on delete cascade,
  expires_at  timestamptz not null default now() + interval '48 hours',
  used_by     uuid references public.profiles(id) on delete set null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

-- Bibliothèque d'exercices : owner_id NULL = commun à tous, sinon exercice perso
create table public.exercises (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid references public.profiles(id) on delete cascade,
  name           text not null,
  muscle_group   text not null check (muscle_group in
                   ('Pectoraux','Dos','Épaules','Biceps','Triceps','Avant-bras',
                    'Quadriceps','Ischios','Fessiers','Mollets','Abdos','Autre')),
  equipment      text not null check (equipment in
                   ('machine','poulie','barre','halteres','smith','poids_corps','kettlebell','autre')),
  is_unilateral  boolean not null default false,
  created_at     timestamptz not null default now()
);
create unique index exercises_owner_name_uq
  on public.exercises (coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

-- Programme d'entraînement (un seul actif par personne)
create table public.programs (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles(id) on delete cascade,  -- à qui il s'applique
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(), -- athlète ou coach
  name        text not null,
  is_active   boolean not null default true,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index programs_one_active_per_owner on public.programs(owner_id) where is_active;

-- Jours du programme : 1 = lundi ... 7 = dimanche (norme ISO)
create table public.program_days (
  id          uuid primary key default gen_random_uuid(),
  program_id  uuid not null references public.programs(id) on delete cascade,
  weekday     smallint not null check (weekday between 1 and 7),
  label       text not null,                 -- ex. "Pecs-Bras"
  unique (program_id, weekday)
);

-- Exercices prévus pour un jour
create table public.program_exercises (
  id                uuid primary key default gen_random_uuid(),
  program_day_id    uuid not null references public.program_days(id) on delete cascade,
  exercise_id       uuid not null references public.exercises(id) on delete restrict,
  position          smallint not null default 0,
  target_sets       smallint not null default 3 check (target_sets between 1 and 20),
  target_reps       text not null default '8-12',     -- texte : "10", "8-12", "max"
  target_weight_kg  numeric(6,2) check (target_weight_kg >= 0),
  rest_seconds      smallint not null default 90 check (rest_seconds between 0 and 900),
  notes             text
);

-- Séance (id généré côté téléphone pour fonctionner hors-ligne)
create table public.workouts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  performed_on    date not null default current_date,
  split_label     text,                                  -- "Pecs-Bras", "Dos", "Jambes"...
  program_day_id  uuid references public.program_days(id) on delete set null,
  rpe             smallint check (rpe between 1 and 10), -- ressenti global
  duration_min    smallint check (duration_min between 0 and 600),
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index workouts_user_date_idx on public.workouts(user_id, performed_on desc);

-- Séries d'une séance
create table public.workout_sets (
  id           uuid primary key default gen_random_uuid(),
  workout_id   uuid not null references public.workouts(id) on delete cascade,
  user_id      uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  exercise_id  uuid not null references public.exercises(id) on delete restrict,
  set_number   smallint not null check (set_number between 1 and 50),
  reps         smallint not null check (reps between 0 and 300),
  weight_kg    numeric(6,2) not null default 0 check (weight_kg >= 0),
  rpe          smallint check (rpe between 1 and 10),     -- optionnel, par série
  is_warmup    boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index workout_sets_workout_idx on public.workout_sets(workout_id);
create index workout_sets_user_ex_idx on public.workout_sets(user_id, exercise_id, created_at desc);

-- Cardio (peut être rattaché à une séance ou indépendant)
create table public.cardio_sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  workout_id    uuid references public.workouts(id) on delete set null,
  performed_on  date not null default current_date,
  machine       text not null check (machine in
                  ('tapis','velo','velo_allonge','rameur','elliptique','stepper','escalier','ski_erg','corde','autre')),
  duration_min  numeric(5,1) not null check (duration_min > 0),
  distance_km   numeric(6,2) check (distance_km >= 0),
  avg_hr        smallint check (avg_hr between 30 and 230),
  max_hr        smallint check (max_hr between 30 and 240),
  calories      smallint check (calories >= 0),
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index cardio_user_date_idx on public.cardio_sessions(user_id, performed_on desc);

-- Suivi corporel (toutes les mesures sont optionnelles)
create table public.body_measurements (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  measured_on     date not null default current_date,
  weight_kg       numeric(5,2) check (weight_kg between 20 and 300),
  body_fat_pct    numeric(4,1) check (body_fat_pct between 2 and 70),
  neck_cm         numeric(5,1),
  shoulders_cm    numeric(5,1),
  chest_cm        numeric(5,1),
  waist_cm        numeric(5,1),
  hips_cm         numeric(5,1),
  arm_left_cm     numeric(5,1),
  arm_right_cm    numeric(5,1),
  thigh_left_cm   numeric(5,1),
  thigh_right_cm  numeric(5,1),
  calf_cm         numeric(5,1),
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index body_user_date_idx on public.body_measurements(user_id, measured_on desc);

-- Commentaires sur une séance (coach, et l'athlète peut répondre)
create table public.comments (
  id                uuid primary key default gen_random_uuid(),
  workout_id        uuid not null references public.workouts(id) on delete cascade,
  workout_owner_id  uuid not null references public.profiles(id) on delete cascade, -- rempli par trigger
  author_id         uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body              text not null check (char_length(body) between 1 and 2000),
  created_at        timestamptz not null default now()
);
create index comments_workout_idx on public.comments(workout_id, created_at);

-- Notifications (créées uniquement par les triggers)
create table public.notifications (
  id            uuid primary key default gen_random_uuid(),
  recipient_id  uuid not null references public.profiles(id) on delete cascade,
  actor_id      uuid references public.profiles(id) on delete cascade,
  kind          text not null check (kind in ('workout','comment','program','link')),
  workout_id    uuid references public.workouts(id) on delete cascade,
  message       text not null,
  read_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index notifications_recipient_idx on public.notifications(recipient_id, created_at desc);

-- =====================================================================
-- 2. FONCTIONS D'AIDE POUR LES RÈGLES DE SÉCURITÉ (RLS)
--    "security definer" = elles lisent la table links sans être bloquées par la RLS
-- =====================================================================

-- Suis-je le coach de cet athlète ?
create or replace function public.is_coach_of(p_athlete uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from links where coach_id = auth.uid() and athlete_id = p_athlete);
$$;

-- Suis-je lié à cette personne (dans un sens ou dans l'autre) ?
create or replace function public.is_linked(p_other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from links
    where (coach_id = auth.uid() and athlete_id = p_other)
       or (athlete_id = auth.uid() and coach_id = p_other));
$$;

-- Ai-je le droit de LIRE les données d'entraînement de cette personne ?
--  - les miennes : oui
--  - celles de mon athlète (je suis son coach) : oui
--  - celles de mon coach : seulement s'il a activé le partage
create or replace function public.can_read_user(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_user = auth.uid()
      or exists (select 1 from links where coach_id = auth.uid() and athlete_id = p_user)
      or exists (select 1 from links where athlete_id = auth.uid() and coach_id = p_user and coach_shares_data);
$$;

-- Le programme : lisible / modifiable par son propriétaire et par son coach
create or replace function public.can_edit_program(p_program uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from programs p
                 where p.id = p_program
                   and (p.owner_id = auth.uid() or public.is_coach_of(p.owner_id)));
$$;

create or replace function public.can_read_program(p_program uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from programs p
                 where p.id = p_program and public.can_read_user(p.owner_id));
$$;

create or replace function public.program_of_day(p_day uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select program_id from program_days where id = p_day;
$$;

-- =====================================================================
-- 3. ROW LEVEL SECURITY
-- =====================================================================
alter table public.profiles           enable row level security;
alter table public.links              enable row level security;
alter table public.invites            enable row level security;
alter table public.exercises          enable row level security;
alter table public.programs           enable row level security;
alter table public.program_days       enable row level security;
alter table public.program_exercises  enable row level security;
alter table public.workouts           enable row level security;
alter table public.workout_sets       enable row level security;
alter table public.cardio_sessions    enable row level security;
alter table public.body_measurements  enable row level security;
alter table public.comments           enable row level security;
alter table public.notifications      enable row level security;

-- PROFILES : je vois le mien et ceux des comptes liés ; je ne modifie que le mien
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_linked(id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- LINKS : visibles par les deux personnes ; chacun peut rompre le lien.
-- Création / modification uniquement via les fonctions redeem_invite et set_coach_sharing.
create policy links_select on public.links for select to authenticated
  using (auth.uid() in (athlete_id, coach_id));
create policy links_delete on public.links for delete to authenticated
  using (auth.uid() in (athlete_id, coach_id));

-- INVITES : l'athlète voit / supprime ses codes. Création via create_invite().
create policy invites_select on public.invites for select to authenticated
  using (athlete_id = auth.uid());
create policy invites_delete on public.invites for delete to authenticated
  using (athlete_id = auth.uid());

-- EXERCISES : bibliothèque commune + mes exercices + ceux des comptes liés (lecture)
create policy exercises_select on public.exercises for select to authenticated
  using (owner_id is null or owner_id = auth.uid() or public.is_linked(owner_id));
create policy exercises_insert on public.exercises for insert to authenticated
  with check (owner_id = auth.uid());
create policy exercises_update on public.exercises for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy exercises_delete on public.exercises for delete to authenticated
  using (owner_id = auth.uid());

-- PROGRAMS : le propriétaire ET son coach peuvent créer / modifier
create policy programs_select on public.programs for select to authenticated
  using (public.can_read_user(owner_id));
create policy programs_insert on public.programs for insert to authenticated
  with check ((owner_id = auth.uid() or public.is_coach_of(owner_id)) and created_by = auth.uid());
create policy programs_update on public.programs for update to authenticated
  using (owner_id = auth.uid() or public.is_coach_of(owner_id))
  with check (owner_id = auth.uid() or public.is_coach_of(owner_id));
create policy programs_delete on public.programs for delete to authenticated
  using (owner_id = auth.uid() or public.is_coach_of(owner_id));

create policy program_days_select on public.program_days for select to authenticated
  using (public.can_read_program(program_id));
create policy program_days_write on public.program_days for all to authenticated
  using (public.can_edit_program(program_id))
  with check (public.can_edit_program(program_id));

create policy program_ex_select on public.program_exercises for select to authenticated
  using (public.can_read_program(public.program_of_day(program_day_id)));
create policy program_ex_write on public.program_exercises for all to authenticated
  using (public.can_edit_program(public.program_of_day(program_day_id)))
  with check (public.can_edit_program(public.program_of_day(program_day_id)));

-- WORKOUTS : lecture selon can_read_user ; écriture UNIQUEMENT par le propriétaire
-- (=> le coach lit mais ne peut jamais modifier une séance)
create policy workouts_select on public.workouts for select to authenticated
  using (public.can_read_user(user_id));
create policy workouts_insert on public.workouts for insert to authenticated
  with check (user_id = auth.uid());
create policy workouts_update on public.workouts for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy workouts_delete on public.workouts for delete to authenticated
  using (user_id = auth.uid());

-- WORKOUT_SETS : idem + la série doit appartenir à une de MES séances
create policy sets_select on public.workout_sets for select to authenticated
  using (public.can_read_user(user_id));
create policy sets_insert on public.workout_sets for insert to authenticated
  with check (user_id = auth.uid()
              and exists (select 1 from public.workouts w where w.id = workout_id and w.user_id = auth.uid()));
create policy sets_update on public.workout_sets for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid()
              and exists (select 1 from public.workouts w where w.id = workout_id and w.user_id = auth.uid()));
create policy sets_delete on public.workout_sets for delete to authenticated
  using (user_id = auth.uid());

-- CARDIO
create policy cardio_select on public.cardio_sessions for select to authenticated
  using (public.can_read_user(user_id));
create policy cardio_insert on public.cardio_sessions for insert to authenticated
  with check (user_id = auth.uid());
create policy cardio_update on public.cardio_sessions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy cardio_delete on public.cardio_sessions for delete to authenticated
  using (user_id = auth.uid());

-- MENSURATIONS
create policy body_select on public.body_measurements for select to authenticated
  using (public.can_read_user(user_id));
create policy body_insert on public.body_measurements for insert to authenticated
  with check (user_id = auth.uid());
create policy body_update on public.body_measurements for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy body_delete on public.body_measurements for delete to authenticated
  using (user_id = auth.uid());

-- COMMENTS : on commente une séance qu'on a le droit de lire ; on ne modifie / supprime que les siens
create policy comments_select on public.comments for select to authenticated
  using (public.can_read_user(workout_owner_id));
create policy comments_insert on public.comments for insert to authenticated
  with check (author_id = auth.uid() and public.can_read_user(workout_owner_id));
create policy comments_update on public.comments for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy comments_delete on public.comments for delete to authenticated
  using (author_id = auth.uid());

-- NOTIFICATIONS : je vois, marque comme lues et supprime les miennes
create policy notif_select on public.notifications for select to authenticated
  using (recipient_id = auth.uid());
create policy notif_update on public.notifications for update to authenticated
  using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());
create policy notif_delete on public.notifications for delete to authenticated
  using (recipient_id = auth.uid());

-- =====================================================================
-- 4. TRIGGERS
-- =====================================================================

-- 4a. Création automatique du profil à l'inscription
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_role text := coalesce(new.raw_user_meta_data->>'role', 'athlete');
begin
  if v_role not in ('athlete','coach') then v_role := 'athlete'; end if;
  insert into public.profiles (id, display_name, role)
  values (new.id,
          coalesce(nullif(new.raw_user_meta_data->>'display_name',''), split_part(new.email,'@',1)),
          v_role);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 4b. Mise à jour automatique de updated_at (utile pour la synchro hors-ligne)
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create trigger trg_touch_workouts  before update on public.workouts          for each row execute function public.touch_updated_at();
create trigger trg_touch_sets      before update on public.workout_sets      for each row execute function public.touch_updated_at();
create trigger trg_touch_cardio    before update on public.cardio_sessions   for each row execute function public.touch_updated_at();
create trigger trg_touch_body      before update on public.body_measurements for each row execute function public.touch_updated_at();
create trigger trg_touch_programs  before update on public.programs          for each row execute function public.touch_updated_at();

-- 4c. Commentaire : renseigne le propriétaire de la séance et force l'auteur
create or replace function public.comments_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  select user_id into new.workout_owner_id from workouts where id = new.workout_id;
  if new.workout_owner_id is null then raise exception 'Séance introuvable'; end if;
  new.author_id := auth.uid();
  return new;
end $$;

create trigger trg_comments_before_insert
  before insert on public.comments
  for each row execute function public.comments_before_insert();

-- 4d. Notification quand une séance démarre (elle est créée dès le début, puis complétée en direct)
create or replace function public.notify_new_workout()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select display_name into v_name from profiles where id = new.user_id;
  -- au coach de l'athlète
  insert into notifications (recipient_id, actor_id, kind, workout_id, message)
  select l.coach_id, new.user_id, 'workout', new.id,
         v_name || ' a commencé une séance' || coalesce(' : ' || new.split_label, '')
  from links l where l.athlete_id = new.user_id;
  -- à l'athlète, si le coach partage ses données
  insert into notifications (recipient_id, actor_id, kind, workout_id, message)
  select l.athlete_id, new.user_id, 'workout', new.id,
         v_name || ' a commencé une séance' || coalesce(' : ' || new.split_label, '')
  from links l where l.coach_id = new.user_id and l.coach_shares_data;
  return new;
end $$;

create trigger trg_notify_new_workout
  after insert on public.workouts
  for each row execute function public.notify_new_workout();

-- 4e. Notification quand un commentaire est ajouté (à tous ceux qui suivent la séance, sauf l'auteur)
create or replace function public.notify_new_comment()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select display_name into v_name from profiles where id = new.author_id;
  insert into notifications (recipient_id, actor_id, kind, workout_id, message)
  select r.id, new.author_id, 'comment', new.workout_id,
         v_name || ' a commenté : « ' || left(new.body, 80) || ' »'
  from (
    select new.workout_owner_id as id
    union
    select l.coach_id from links l where l.athlete_id = new.workout_owner_id
  ) r
  where r.id <> new.author_id;
  return new;
end $$;

create trigger trg_notify_new_comment
  after insert on public.comments
  for each row execute function public.notify_new_comment();

-- 4f. Notification quand le coach crée / modifie le programme de l'athlète
create or replace function public.notify_program_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and auth.uid() <> new.owner_id then
    insert into notifications (recipient_id, actor_id, kind, message)
    values (new.owner_id, auth.uid(), 'program',
            'Ton coach a mis à jour ton programme « ' || new.name || ' »');
  end if;
  return new;
end $$;

create trigger trg_notify_program_change
  after insert or update on public.programs
  for each row execute function public.notify_program_change();

-- =====================================================================
-- 5. FONCTIONS APPELÉES PAR L'APPLI (RPC)
-- =====================================================================

-- L'athlète génère un code d'invitation (les anciens codes non utilisés sont supprimés)
create or replace function public.create_invite()
returns text language plpgsql security definer set search_path = public as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- sans 0/O/1/I : pas de confusion
  v_bytes bytea;
  v_code  text;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  delete from invites where athlete_id = auth.uid() and used_at is null;
  loop
    v_bytes := uuid_send(gen_random_uuid());
    v_code  := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    exit when not exists (select 1 from invites where code = v_code);
  end loop;
  insert into invites (code, athlete_id) values (v_code, auth.uid());
  return v_code;
end $$;

-- Le coach saisit le code => création du lien
create or replace function public.redeem_invite(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_inv  invites%rowtype;
  v_link uuid;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  select * into v_inv from invites where code = upper(trim(p_code)) for update;
  if not found or v_inv.used_at is not null or v_inv.expires_at < now() then
    raise exception 'Code invalide ou expiré';
  end if;
  if v_inv.athlete_id = auth.uid() then
    raise exception 'Tu ne peux pas utiliser ton propre code';
  end if;

  insert into links (athlete_id, coach_id) values (v_inv.athlete_id, auth.uid())
  on conflict (athlete_id, coach_id) do nothing
  returning id into v_link;
  if v_link is null then
    select id into v_link from links where athlete_id = v_inv.athlete_id and coach_id = auth.uid();
  end if;

  update invites set used_by = auth.uid(), used_at = now() where code = v_inv.code;

  insert into notifications (recipient_id, actor_id, kind, message)
  select v_inv.athlete_id, auth.uid(), 'link',
         display_name || ' est maintenant ton coach' from profiles where id = auth.uid();
  return v_link;
end $$;

-- Le coach active / désactive le partage de SES propres données avec ses athlètes
create or replace function public.set_coach_sharing(p_share boolean)
returns void language sql security definer set search_path = public as $$
  update links set coach_shares_data = p_share where coach_id = auth.uid();
$$;

-- Seuls les utilisateurs connectés peuvent appeler les fonctions
revoke execute on function public.create_invite()            from public, anon;
revoke execute on function public.redeem_invite(text)        from public, anon;
revoke execute on function public.set_coach_sharing(boolean) from public, anon;
grant  execute on function public.create_invite()            to authenticated;
grant  execute on function public.redeem_invite(text)        to authenticated;
grant  execute on function public.set_coach_sharing(boolean) to authenticated;

-- Droits d'accès à l'API (la RLS ci-dessus filtre ensuite ligne par ligne)
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on all tables in schema public from anon;

-- =====================================================================
-- 6. TEMPS RÉEL (Supabase Realtime respecte la RLS)
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications, public.comments, public.workouts;
  end if;
end $$;

-- =====================================================================
--  Bibliothèque d'exercices commune (équipement courant Basic-Fit)
--  À lancer APRÈS 01_schema.sql. Relançable sans doublons.
-- =====================================================================
insert into public.exercises (owner_id, name, muscle_group, equipment, is_unilateral) values
-- Pectoraux
(null,'Développé couché barre','Pectoraux','barre',false),
(null,'Développé incliné barre','Pectoraux','barre',false),
(null,'Développé couché haltères','Pectoraux','halteres',false),
(null,'Développé incliné haltères','Pectoraux','halteres',false),
(null,'Développé couché Smith','Pectoraux','smith',false),
(null,'Développé incliné Smith','Pectoraux','smith',false),
(null,'Chest press machine','Pectoraux','machine',false),
(null,'Chest press incliné machine','Pectoraux','machine',false),
(null,'Pec deck (butterfly)','Pectoraux','machine',false),
(null,'Écarté haltères','Pectoraux','halteres',false),
(null,'Écarté poulie vis-à-vis','Pectoraux','poulie',false),
(null,'Écarté poulie basse','Pectoraux','poulie',false),
(null,'Dips','Pectoraux','poids_corps',false),
(null,'Pompes','Pectoraux','poids_corps',false),
-- Dos
(null,'Tractions','Dos','poids_corps',false),
(null,'Tractions assistées machine','Dos','machine',false),
(null,'Tirage vertical poulie haute','Dos','poulie',false),
(null,'Tirage vertical prise serrée','Dos','poulie',false),
(null,'Tirage horizontal poulie basse','Dos','poulie',false),
(null,'Rowing barre','Dos','barre',false),
(null,'Rowing haltère un bras','Dos','halteres',true),
(null,'Rowing machine','Dos','machine',false),
(null,'Rowing T-bar','Dos','barre',false),
(null,'Lat pulldown machine','Dos','machine',false),
(null,'Pull-over poulie','Dos','poulie',false),
(null,'Soulevé de terre','Dos','barre',false),
(null,'Extension lombaires','Dos','poids_corps',false),
(null,'Shrugs haltères','Dos','halteres',false),
-- Épaules
(null,'Développé militaire barre','Épaules','barre',false),
(null,'Développé épaules haltères','Épaules','halteres',false),
(null,'Shoulder press machine','Épaules','machine',false),
(null,'Élévations latérales haltères','Épaules','halteres',false),
(null,'Élévations latérales poulie','Épaules','poulie',true),
(null,'Élévations latérales machine','Épaules','machine',false),
(null,'Élévations frontales','Épaules','halteres',false),
(null,'Oiseau haltères','Épaules','halteres',false),
(null,'Reverse pec deck','Épaules','machine',false),
(null,'Face pull','Épaules','poulie',false),
-- Biceps
(null,'Curl barre','Biceps','barre',false),
(null,'Curl barre EZ','Biceps','barre',false),
(null,'Curl haltères','Biceps','halteres',false),
(null,'Curl marteau','Biceps','halteres',false),
(null,'Curl incliné haltères','Biceps','halteres',false),
(null,'Curl pupitre machine','Biceps','machine',false),
(null,'Curl poulie basse','Biceps','poulie',false),
(null,'Curl concentré','Biceps','halteres',true),
-- Triceps
(null,'Extension triceps poulie corde','Triceps','poulie',false),
(null,'Extension triceps poulie barre','Triceps','poulie',false),
(null,'Barre au front','Triceps','barre',false),
(null,'Extension nuque haltère','Triceps','halteres',false),
(null,'Dips machine','Triceps','machine',false),
(null,'Kickback haltère','Triceps','halteres',true),
(null,'Développé couché prise serrée','Triceps','barre',false),
-- Avant-bras
(null,'Curl poignets','Avant-bras','halteres',false),
-- Quadriceps
(null,'Squat barre','Quadriceps','barre',false),
(null,'Squat Smith','Quadriceps','smith',false),
(null,'Presse à cuisses','Quadriceps','machine',false),
(null,'Hack squat','Quadriceps','machine',false),
(null,'Leg extension','Quadriceps','machine',false),
(null,'Fentes haltères','Quadriceps','halteres',false),
(null,'Squat bulgare','Quadriceps','halteres',true),
(null,'Goblet squat','Quadriceps','halteres',false),
-- Ischios
(null,'Leg curl allongé','Ischios','machine',false),
(null,'Leg curl assis','Ischios','machine',false),
(null,'Soulevé de terre roumain','Ischios','barre',false),
(null,'Soulevé de terre jambes tendues haltères','Ischios','halteres',false),
-- Fessiers
(null,'Hip thrust barre','Fessiers','barre',false),
(null,'Hip thrust machine','Fessiers','machine',false),
(null,'Abducteurs machine','Fessiers','machine',false),
(null,'Adducteurs machine','Fessiers','machine',false),
(null,'Kickback fessier poulie','Fessiers','poulie',true),
-- Mollets
(null,'Mollets debout machine','Mollets','machine',false),
(null,'Mollets assis machine','Mollets','machine',false),
(null,'Mollets à la presse','Mollets','machine',false),
-- Abdos
(null,'Crunch','Abdos','poids_corps',false),
(null,'Crunch poulie haute','Abdos','poulie',false),
(null,'Crunch machine','Abdos','machine',false),
(null,'Relevé de jambes suspendu','Abdos','poids_corps',false),
(null,'Gainage planche','Abdos','poids_corps',false),
(null,'Russian twist','Abdos','poids_corps',false),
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
--  Photos des machines (une photo par personne et par exercice)
--  À coller dans Supabase > SQL Editor > New query > Run.
--  N'efface rien : peut être lancé sur une base déjà utilisée, et relancé.
-- =====================================================================
create table if not exists public.machine_photos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id) on delete cascade,
  image       text not null check (length(image) < 700000),  -- photo JPEG compressée (data URL)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, exercise_id)
);

alter table public.machine_photos enable row level security;

-- Lecture : mes photos + celles de la personne avec qui je suis lié (coach / athlète)
drop policy if exists machine_photos_select on public.machine_photos;
create policy machine_photos_select on public.machine_photos for select to authenticated
  using (user_id = auth.uid() or public.is_linked(user_id));
-- Écriture : uniquement mes propres photos
drop policy if exists machine_photos_insert on public.machine_photos;
create policy machine_photos_insert on public.machine_photos for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists machine_photos_update on public.machine_photos;
create policy machine_photos_update on public.machine_photos for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists machine_photos_delete on public.machine_photos;
create policy machine_photos_delete on public.machine_photos for delete to authenticated
  using (user_id = auth.uid());

drop trigger if exists trg_touch_machine_photos on public.machine_photos;
create trigger trg_touch_machine_photos before update on public.machine_photos
  for each row execute function public.touch_updated_at();

grant select, insert, update, delete on public.machine_photos to authenticated;
revoke all on public.machine_photos from anon;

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
