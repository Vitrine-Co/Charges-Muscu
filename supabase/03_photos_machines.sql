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
