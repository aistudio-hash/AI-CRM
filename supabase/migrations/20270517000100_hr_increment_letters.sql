-- =============================================================================
-- HR > Letter Automation: the Increment Letter (doc_type 'INCREMENT').
--
--  * public.hr_documents accepts doc_type 'INCREMENT' (the letter is stored and listed under the employee exactly like the other HR letters).
--  * public.hr_document_record: as 20270206000100, plus the Increment Letter: the same eligibility as an Offer Letter (an employee of the HR directory), and the
--    salary amounts are checked again (whole rupees, revised = previous + increment, the effective date not before joining).
--
-- A letter only prints the figures HR entered; this migration changes no payroll table and no employee salary record. hr_document_prefill and
-- hr_documents_list need no change (the server asks prefill as for an Offer Letter; the list filters on any text). Who: HR staff only (private.hr_doc_require_staff).
-- The code works before this is run for everything existing; until then an Increment Letter can be previewed but not saved.
-- Additive and safe to run twice. Nothing is deleted.
-- =============================================================================

alter table public.hr_documents drop constraint if exists hr_documents_doc_type_check;
alter table public.hr_documents add constraint hr_documents_doc_type_check check (doc_type in ('NDA', 'EXPERIENCE', 'OFFER', 'INCREMENT'));

create or replace function public.hr_document_record(
  p_employee_key text, p_doc_type text, p_fields jsonb, p_file_name text,
  p_provider text, p_bucket text, p_path text, p_ref text, p_etag text, p_size integer, p_sha256 text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e record;
  v_problems jsonb;
  v_actor text;
  v_row public.hr_documents;
  v_tpl uuid;
  v_tpl_version integer;
begin
  perform private.hr_doc_require_staff();
  if p_doc_type not in ('NDA', 'EXPERIENCE', 'OFFER', 'INCREMENT') then
    raise exception 'VALIDATION_ERROR: Choose the NDA, the Offer Letter, the Experience Letter or the Increment Letter.' using errcode = 'P0001';
  end if;
  select * into e from private.hr_doc_employee(p_employee_key);
  if not found then
    raise exception 'NOT_FOUND: This employee is not in the HR directory.' using errcode = 'P0001';
  end if;
  v_problems := private.hr_doc_problems(case when p_doc_type = 'INCREMENT' then 'OFFER' else p_doc_type end, p_employee_key);
  if jsonb_array_length(v_problems) > 0 then
    raise exception 'VALIDATION_ERROR: %', v_problems -> 0 ->> 'message' using errcode = 'P0001';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' or nullif(btrim(coalesce(p_fields ->> 'employeeName', '')), '') is null then
    raise exception 'VALIDATION_ERROR: The document values are missing.' using errcode = 'P0001';
  end if;
  if p_doc_type = 'EXPERIENCE' then
    if (p_fields ->> 'joiningDate')::date is distinct from e.joining_date then
      raise exception 'VALIDATION_ERROR: The joining date must be the one on the employee''s record.' using errcode = 'P0001';
    end if;
    if (p_fields ->> 'lastWorkingDate')::date < e.joining_date then
      raise exception 'VALIDATION_ERROR: The last working date is before the joining date.' using errcode = 'P0001';
    end if;
    if (p_fields ->> 'letterDate')::date < (p_fields ->> 'lastWorkingDate')::date then
      raise exception 'VALIDATION_ERROR: The letter date cannot be before the last working date.' using errcode = 'P0001';
    end if;
  end if;
  if p_doc_type = 'OFFER' and p_fields ? 'offerTemplateId' then
    -- a role-based Offer Letter: the designation template and its version must exist
    v_tpl := (p_fields ->> 'offerTemplateId')::uuid;
    v_tpl_version := (p_fields ->> 'templateVersion')::integer;
    if not exists (select 1 from public.hr_offer_template_versions v where v.template_id = v_tpl and v.version = v_tpl_version) then
      raise exception 'VALIDATION_ERROR: The letter''s template version is not known. Reload the page.' using errcode = 'P0001';
    end if;
    if jsonb_typeof(p_fields -> 'values') is distinct from 'object' then
      raise exception 'VALIDATION_ERROR: The offer letter values are missing.' using errcode = 'P0001';
    end if;
  else
    if p_doc_type in ('OFFER', 'EXPERIENCE') and p_fields ? 'templateVersion' then
      if jsonb_typeof(p_fields -> 'content') is distinct from 'object' or not exists (
           select 1 from public.hr_letter_templates t where t.doc_type = p_doc_type and t.version = (p_fields ->> 'templateVersion')::integer) then
        raise exception 'VALIDATION_ERROR: The letter''s template version is not known. Reload the page.' using errcode = 'P0001';
      end if;
    end if;
    if p_doc_type = 'OFFER' and not (p_fields ? 'templateVersion' and p_fields ? 'content' and p_fields ? 'joiningDate' and p_fields ? 'designation') then
      raise exception 'VALIDATION_ERROR: The offer letter values are missing.' using errcode = 'P0001';
    end if;
  end if;
  if p_doc_type = 'INCREMENT' then
    -- the salary amounts are whole rupees and the revised salary is exactly previous + increment (the server computed it; checked again here).
    -- Nothing is written to payroll or to the employee's salary record: this row only keeps the letter as it was printed.
    if jsonb_typeof(p_fields -> 'previousMonthlySalary') is distinct from 'number'
       or jsonb_typeof(p_fields -> 'incrementAmount') is distinct from 'number'
       or jsonb_typeof(p_fields -> 'revisedMonthlySalary') is distinct from 'number'
       or (p_fields ->> 'previousMonthlySalary') !~ '^[0-9]{1,10}$'
       or (p_fields ->> 'incrementAmount') !~ '^[0-9]{1,10}$'
       or (p_fields ->> 'revisedMonthlySalary') !~ '^[0-9]{1,10}$' then
      raise exception 'VALIDATION_ERROR: The salary amounts must be whole rupees.' using errcode = 'P0001';
    end if;
    if (p_fields ->> 'previousMonthlySalary')::bigint < 1 or (p_fields ->> 'incrementAmount')::bigint < 1 then
      raise exception 'VALIDATION_ERROR: The previous salary and the increment amount must be more than zero.' using errcode = 'P0001';
    end if;
    if (p_fields ->> 'revisedMonthlySalary')::bigint <> (p_fields ->> 'previousMonthlySalary')::bigint + (p_fields ->> 'incrementAmount')::bigint then
      raise exception 'VALIDATION_ERROR: The revised salary must be the previous salary plus the increment amount.' using errcode = 'P0001';
    end if;
    if (p_fields ->> 'incrementEffectiveDate') !~ '^\d{4}-\d{2}-\d{2}$' or (p_fields ->> 'letterDate') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'VALIDATION_ERROR: The letter date and the increment effective date are required.' using errcode = 'P0001';
    end if;
    if e.joining_date is not null and (p_fields ->> 'incrementEffectiveDate')::date < e.joining_date then
      raise exception 'VALIDATION_ERROR: The increment effective date is before the joining date on record.' using errcode = 'P0001';
    end if;
  end if;
  if p_path is null or p_bucket is distinct from 'hr-documents' or p_size is null or p_size <= 0 or p_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'VALIDATION_ERROR: The stored file reference is not valid.' using errcode = 'P0001';
  end if;
  select full_name into v_actor from public.profiles where id = auth.uid();
  insert into public.hr_documents (doc_type, employee_key, profile_id, hr_record_id, employee_code, employee_name, fields, file_name,
                                   storage_provider, storage_bucket, storage_path, storage_ref, storage_etag, size_bytes, sha256, generated_by, generated_by_name,
                                   offer_template_id, offer_template_version)
  values (p_doc_type, e.employee_key, e.profile_id, e.hr_record_id, e.employee_code, e.full_name, p_fields, p_file_name,
          case when p_provider = 'R2' then 'R2' else 'SUPABASE' end, p_bucket, p_path, p_ref, p_etag, p_size, p_sha256, auth.uid(), v_actor,
          v_tpl, v_tpl_version)
  returning * into v_row;
  perform private.write_audit('HR_DOCUMENT_GENERATED', 'hr_document', v_row.id, null, null,
    jsonb_build_object('type', p_doc_type, 'employeeKey', e.employee_key, 'employeeCode', e.employee_code, 'fileName', p_file_name,
                       'templateVersion', p_fields -> 'templateVersion', 'offerTemplateId', v_tpl));
  return jsonb_build_object('id', v_row.id, 'type', v_row.doc_type, 'employeeKey', v_row.employee_key, 'employeeCode', v_row.employee_code,
    'employeeName', v_row.employee_name, 'fileName', v_row.file_name, 'sizeBytes', v_row.size_bytes, 'fields', v_row.fields,
    'generatedBy', v_row.generated_by_name, 'createdAt', v_row.created_at);
end $$;
revoke all on function public.hr_document_record(text, text, jsonb, text, text, text, text, text, text, integer, text) from public, anon;
grant execute on function public.hr_document_record(text, text, jsonb, text, text, text, text, text, text, integer, text) to authenticated;

notify pgrst, 'reload schema';
