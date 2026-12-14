alter table public.jobs drop constraint jobs_status_check,
  add constraint jobs_status_check check (status in ('pending','changes_requested','approved','rejected','published','closed')),
  add column submitted_at timestamptz not null default now();

alter table public.job_reviews drop constraint job_reviews_decision_check,
  add constraint job_reviews_decision_check check (decision in ('approved','changes_requested','rejected','closed'));

create function private.list_job_submissions(review_queue boolean)
returns setof jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or review_queue is null or
     (review_queue and not private.can_review_employers()) then
    raise insufficient_privilege;
  end if;

  return query
  select to_jsonb(j) || jsonb_build_object(
    'category_name', c.name, 'employer_website', e.website, 'review_notes', r.notes
  )
  from public.jobs j
  join public.employers e on e.id = j.employer_id
  join public.job_categories c on c.id = j.category_id
  left join lateral (
    select notes from public.job_reviews where job_id = j.id
    order by created_at desc, id desc limit 1
  ) r on true
  where case when review_queue then
    e.owner_id <> auth.uid() and e.verification_status = 'verified'
      and j.status = 'pending' and j.payment_status = 'unpaid'
    else e.owner_id = auth.uid() end
  order by case when review_queue then j.submitted_at end,
    case when not review_queue then j.submitted_at end desc, j.id;
end;
$$;

create function private.save_job_submission(job_id uuid, details jsonb, previous_submission timestamptz default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  employer public.employers;
  item public.jobs;
  result uuid;
begin
  select * into employer from public.employers
  where owner_id = auth.uid() and verification_status = 'verified' for share;
  if not found then raise insufficient_privilege; end if;

  item := jsonb_populate_record(null::public.jobs, details);
  item.title := btrim(item.title);
  item.description := btrim(item.description);
  item.application_url := btrim(item.application_url);
  if job_id is null or coalesce(char_length(item.title),0) not between 1 and 150
    or coalesce(char_length(item.description),0) not between 1 and 12000
    or coalesce(char_length(item.application_url),0) not between 9 and 2000
    or item.application_url !~ '^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]+)?([/?#][^[:space:][:cntrl:]\\]*)?$'
    or item.salary_min is null or item.salary_max is null
    or not (item.salary_min > 0 and item.salary_max <= 100000000 and item.salary_max >= item.salary_min)
    or scale(item.salary_min) > 2 or scale(item.salary_max) > 2
    or coalesce(cardinality(item.eligible_states),0) not between 1 and 51
    or exists (select 1 from unnest(item.eligible_states) as t(state) where state is null or state not in
       ('AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'))
    or item.fully_remote is distinct from true or item.applicant_fees is distinct from false
  then raise invalid_parameter_value; end if;

  if previous_submission is null then
    insert into public.jobs (id, employer_id, company_name, category_id, title, description,
      application_url, employment_type, experience_level, eligible_states, salary_min, salary_max, salary_period)
    values (job_id, employer.id, employer.company_name, item.category_id, item.title, item.description,
      item.application_url, item.employment_type, item.experience_level,
      array(select distinct unnest(item.eligible_states) order by 1),
      item.salary_min, item.salary_max, item.salary_period)
    on conflict (id) do nothing returning id into result;

    if result is null then
      select j.id into result from public.jobs j where j.id = job_id and j.employer_id = employer.id;
    end if;
  else
    update public.jobs j set category_id = item.category_id, title = item.title,
      description = item.description, application_url = item.application_url,
      employment_type = item.employment_type, experience_level = item.experience_level,
      eligible_states = array(select distinct unnest(item.eligible_states) order by 1),
      salary_min = item.salary_min, salary_max = item.salary_max, salary_period = item.salary_period,
      status = 'pending', submitted_at = clock_timestamp()
    where j.id = job_id and j.employer_id = employer.id and j.status = 'changes_requested'
      and j.submitted_at = previous_submission and j.payment_status = 'unpaid'
    returning j.id into result;
  end if;

  if result is null then raise no_data_found; end if;
  return result;
end;
$$;

create function private.review_job_submission(job_id uuid, submitted_version timestamptz, decision text, notes text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  reviewer uuid := auth.uid();
  result uuid;
begin
  if not private.can_review_employers() then raise insufficient_privilege; end if;
  notes := nullif(btrim(notes),'');
  if decision is null or decision not in ('approved','changes_requested','rejected')
    or char_length(notes) > 3000 or (decision = 'changes_requested' and notes is null)
  then raise invalid_parameter_value; end if;

  update public.jobs j set status = decision,
    approved_at = case when decision = 'approved' then now() end
  from public.employers e
  where j.id = review_job_submission.job_id and e.id = j.employer_id
    and e.owner_id <> reviewer and e.verification_status = 'verified'
    and j.status = 'pending' and j.payment_status = 'unpaid' and j.submitted_at = submitted_version
  returning j.id into result;
  if not found then raise no_data_found; end if;

  insert into public.job_reviews (job_id, reviewer_id, decision, notes) values (result, reviewer, decision, notes);
  insert into public.audit_log (actor_id, action, entity_id) values (reviewer, 'job_review_' || decision, result);
end;
$$;

create function public.list_job_submissions(review_queue boolean)
returns setof jsonb language sql security invoker stable set search_path = ''
as $$ select * from private.list_job_submissions(review_queue) $$;

create function public.save_job_submission(job_id uuid, details jsonb, previous_submission timestamptz default null)
returns uuid language sql security invoker set search_path = ''
as $$ select private.save_job_submission(job_id, details, previous_submission) $$;

create function public.review_job_submission(job_id uuid, submitted_version timestamptz, decision text, notes text)
returns void language sql security invoker set search_path = ''
as $$ select private.review_job_submission(job_id, submitted_version, decision, notes) $$;

revoke all on function private.list_job_submissions(boolean), public.list_job_submissions(boolean),
  private.save_job_submission(uuid,jsonb,timestamptz), public.save_job_submission(uuid,jsonb,timestamptz),
  private.review_job_submission(uuid,timestamptz,text,text), public.review_job_submission(uuid,timestamptz,text,text)
from public, anon, authenticated;

grant execute on function private.list_job_submissions(boolean), public.list_job_submissions(boolean),
  private.save_job_submission(uuid,jsonb,timestamptz), public.save_job_submission(uuid,jsonb,timestamptz),
  private.review_job_submission(uuid,timestamptz,text,text), public.review_job_submission(uuid,timestamptz,text,text)
to authenticated;
