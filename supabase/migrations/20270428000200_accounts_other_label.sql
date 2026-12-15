-- =============================================================================
-- Accounts Department Income: the name shown on the "Other" card can be renamed.
--
-- "Other" is not a stored category: it is the bucket of income and expenses that belong to no department (manual_income_entries and
-- expenses with department_id null / is_other), built by accounts_desk_department_income(). Its name is a DISPLAY label, so renaming it
-- changes nothing but the words on the card: the bucket, its transactions, their amounts and every total stay as they are, and no other
-- "Other" in the CRM (payment mode, category, source) is touched.
--
--   public.accounts_display_labels            one row per renamable label (only 'OTHER_INCOME_CARD'); no direct grants, RLS on
--   public.accounts_other_label()             the current name ('Other' until renamed); any signed-in person (it is not sensitive)
--   public.accounts_other_label_save(text)    the Accounts desk renames it (2-40 characters); writes OTHER_LABEL_EDITED with before / after
--
-- Nothing is deleted or changed. Safe to run twice. The screen works without this migration (the card keeps its name and says why a
-- rename is not possible yet).
-- =============================================================================
create table if not exists public.accounts_display_labels (
  key text primary key check (key in ('OTHER_INCOME_CARD')),
  row_id uuid not null default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 2 and 40),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.accounts_display_labels enable row level security;
revoke all on public.accounts_display_labels from public, anon, authenticated;

create or replace function public.accounts_other_label()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select l.label from public.accounts_display_labels l where l.key = 'OTHER_INCOME_CARD'), 'Other')
$$;
revoke all on function public.accounts_other_label() from public, anon;
grant execute on function public.accounts_other_label() to authenticated;

create or replace function public.accounts_other_label_save(p_label text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_new text := regexp_replace(btrim(coalesce(p_label, '')), '\s+', ' ', 'g');
  v_old text;
  v_row uuid;
begin
  perform private.require_accounts_desk();
  if char_length(v_new) < 2 or char_length(v_new) > 40 then
    raise exception 'VALIDATION_ERROR: The name must be 2 to 40 characters.' using errcode = '22023';
  end if;
  if v_new ~ '[<>]' then
    raise exception 'VALIDATION_ERROR: The name cannot contain < or >.' using errcode = '22023';
  end if;
  v_old := public.accounts_other_label();
  insert into public.accounts_display_labels as l (key, label, updated_by, updated_at)
  values ('OTHER_INCOME_CARD', v_new, private.my_id(), now())
  on conflict (key) do update set label = excluded.label, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  returning l.row_id into v_row;
  if v_old is distinct from v_new then
    perform private.write_audit('OTHER_LABEL_EDITED', 'accounts_display_label', v_row, null, null,
      jsonb_build_object('before', jsonb_build_object('label', v_old), 'after', jsonb_build_object('label', v_new)));
  end if;
  return v_new;
end $$;
revoke all on function public.accounts_other_label_save(text) from public, anon;
grant execute on function public.accounts_other_label_save(text) to authenticated;
