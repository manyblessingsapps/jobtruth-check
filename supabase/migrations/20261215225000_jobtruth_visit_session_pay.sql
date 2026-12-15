alter table public.jobs
  drop constraint jobs_salary_period_check,
  add constraint jobs_salary_period_check
    check (salary_period in ('hour', 'year', 'month', 'visit', 'session'));

create or replace function private.save_job_submission(job_id uuid, details jsonb, previous_submission timestamptz default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  employer public.employers;
  item public.jobs;
  result uuid;
  current_job public.jobs;
  draft private.job_listing_revisions;
begin
  select * into employer from public.employers
  where owner_id = auth.uid() and verification_status = 'verified' for share;
  if not found then raise insufficient_privilege; end if;

  -- Keep only listing content. Draft data must never carry publication or payment fields.
  item := jsonb_populate_record(null::public.jobs, (
    select jsonb_object_agg(key, value)
    from jsonb_each(details)
    where key in ('category_id','title','description','application_url','employment_type',
      'experience_level','eligible_states','salary_min','salary_max','salary_period','fully_remote','applicant_fees')
  ));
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
    select * into current_job from public.jobs j
    where j.id = job_id and j.employer_id = employer.id for update;
    if not found then raise no_data_found; end if;

    if current_job.status in ('approved','published') then
      select * into draft from private.job_listing_revisions r where r.job_id = current_job.id;
      if draft.status = 'pending' or previous_submission is distinct from
        coalesce(draft.submitted_at, current_job.submitted_at)
      then raise no_data_found; end if;

      if item.employment_type is null or item.employment_type not in ('full_time','part_time','contract','temporary','internship')
        or item.experience_level is null or item.experience_level not in ('none','entry','mid','senior','executive')
        or item.salary_period is null or item.salary_period not in ('hour','month','year','visit','session')
        or not exists (select 1 from public.job_categories c where c.id = item.category_id)
      then raise invalid_parameter_value; end if;
      item.eligible_states := array(select distinct unnest(item.eligible_states) order by 1);

      insert into private.job_listing_revisions (job_id, details)
      values (current_job.id, item)
      on conflict on constraint job_listing_revisions_pkey do update
      set details = excluded.details, status = 'pending', submitted_at = excluded.submitted_at;
      return current_job.id;
    end if;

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

create or replace function public.review_jobicy_lead(lead_id bigint, action text, details jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  lead private.jobicy_leads;
  item public.jobicy_listings;
  response extensions.http_response;
begin
  if not private.can_review_employers() then raise insufficient_privilege; end if;
  select * into lead from private.jobicy_leads where source_id=lead_id for update;
  if not found then raise no_data_found; end if;

  if action='withdraw' and lead.decision='published' then
    update public.jobicy_listings set withdrawn=true where source_id=lead_id;
    update private.jobicy_leads set decision='withdrawn' where source_id=lead_id;
  elsif action='dismiss' and lead.decision='pending' then
    update private.jobicy_leads set decision='dismissed' where source_id=lead_id;
  elsif action='publish' and lead.decision='pending' and lead.checked_at>now()-interval '36 hours' then
    item := jsonb_populate_record(null::public.jobicy_listings,details);
    item.description := btrim(item.description);
    item.employer_careers_url := btrim(item.employer_careers_url);
    if details->'confirmed' is distinct from 'true'::jsonb
      or coalesce(char_length(item.description),0) not between 1 and 4000
      or coalesce(char_length(item.employer_careers_url),0) not between 9 and 2000
      or item.employer_careers_url !~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}([/?#][^[:space:][:cntrl:]\\]*)?$'
      or item.employer_careers_url ~* '^https://([a-z0-9.-]+\.)?jobicy\.com([/?#]|$)'
      or not exists(select 1 from public.job_categories where id=item.category_id)
      or coalesce(item.employment_type,'') not in ('full_time','part_time','contract','temporary','internship')
      or coalesce(item.experience_level,'') not in ('none','entry','mid','senior','executive')
      or coalesce(item.salary_period,'') not in ('hour','month','year','visit','session')
      or item.salary_min is null or item.salary_max is null
      or not (item.salary_min>0 and item.salary_max between item.salary_min and 100000000)
      or scale(item.salary_min)>2 or scale(item.salary_max)>2
      or coalesce(cardinality(item.eligible_states),0) not between 1 and 51
      or exists (select 1 from unnest(item.eligible_states) s
        where s is null or s not in ('AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'))
    then raise invalid_parameter_value; end if;
    if exists(select 1 from public.jobs where application_url=item.employer_careers_url
      and status in ('pending','changes_requested','approved','published'))
    then raise unique_violation; end if;

    perform set_config('http.curlopt_timeout_ms','10000',true);
    select * into response from extensions.http_get('https://jobicy.com/api/jobs/status?ids=' || lead_id::text);
    if response.status <> 200 or not exists (
      select 1 from jsonb_array_elements(coalesce(response.content::jsonb->'jobs','[]'::jsonb)) j
      where j->>'id'=lead_id::text and j->>'status'='active'
    ) then raise no_data_found; end if;

    insert into public.jobicy_listings (id,source_id,title,company_name,description,application_url,
      employer_careers_url,category_id,employment_type,experience_level,salary_min,salary_max,
      salary_period,eligible_states,source_checked_at,source_active)
    values (lead.id,lead_id,lead.title,lead.company_name,item.description,lead.source_url,
      item.employer_careers_url,item.category_id,item.employment_type,item.experience_level,item.salary_min,item.salary_max,
      item.salary_period,array(select distinct unnest(item.eligible_states) order by 1),now(),true);
    update private.jobicy_leads set decision='published' where source_id=lead_id;
  else
    raise no_data_found;
  end if;

  insert into public.audit_log (actor_id,action,entity_id)
  values (auth.uid(),'jobicy_' || review_jobicy_lead.action, lead.id);
end;
$$;
