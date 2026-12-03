begin;

create table if not exists public.omega_notes (
  user_id uuid not null references auth.users(id) on delete cascade,
  note_id text not null check (note_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  revision uuid not null,
  note jsonb,
  primary key (user_id, note_id),
  check (note is null or (jsonb_typeof(note) = 'object' and note ? 'id' and note ->> 'id' = note_id))
);

alter table public.omega_notes enable row level security;
revoke all on public.omega_notes from public, anon, authenticated;
grant select on public.omega_notes to authenticated;

drop policy if exists omega_notes_read_own on public.omega_notes;
create policy omega_notes_read_own on public.omega_notes for select to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.omega_write_note(
  p_user_id uuid, p_note_id text, p_revision uuid, p_base_revision uuid, p_note jsonb
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  applied uuid;
begin
  if caller is null or caller is distinct from p_user_id then
    raise exception 'Invalid sync account' using errcode = '42501';
  end if;

  if p_base_revision is null then
    insert into public.omega_notes (user_id, note_id, revision, note)
    values (caller, p_note_id, p_revision, p_note)
    on conflict (user_id, note_id) do nothing
    returning revision into applied;
  else
    update public.omega_notes set revision = p_revision, note = p_note
    where user_id = caller and note_id = p_note_id and revision = p_base_revision
    returning revision into applied;
  end if;

  -- A retry after a lost response should acknowledge the same revision.
  if applied is not null then
    return true;
  end if;
  return exists (
    select 1 from public.omega_notes
    where user_id = caller and note_id = p_note_id and revision = p_revision
  );
end;
$$;

revoke all on function public.omega_write_note(uuid, text, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.omega_write_note(uuid, text, uuid, uuid, jsonb) to authenticated;

commit;
