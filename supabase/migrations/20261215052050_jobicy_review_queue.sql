create table private.jobicy_leads (
  source_id bigint primary key,
  id uuid unique not null default gen_random_uuid(),
  source_url text not null,
  title text not null,
  company_name text not null,
  source_details jsonb not null,
  checked_at timestamptz not null default now(),
  decision text not null default 'pending' check (decision in ('pending','published','dismissed','withdrawn'))
);
alter table private.jobicy_leads enable row level security;
revoke all on private.jobicy_leads from public, anon, authenticated;

create table public.jobicy_listings (
  id uuid primary key default gen_random_uuid(),
  source_id bigint unique not null references private.jobicy_leads(source_id),
  title text not null,
  company_name text not null,
  description text not null,
  application_url text not null,
  employer_careers_url text unique not null,
  category_id text not null references public.job_categories(id),
  employment_type text not null,
  experience_level text not null,
  salary_min numeric not null,
  salary_max numeric not null,
  salary_period text not null,
  eligible_states text[] not null,
  published_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  source_checked_at timestamptz not null,
  source_active boolean not null,
  withdrawn boolean not null default false
);
alter table public.jobicy_listings enable row level security;
revoke all on public.jobicy_listings from public, anon, authenticated;
grant select (id,title,company_name,description,application_url,category_id,employment_type,
  experience_level,salary_min,salary_max,salary_period,eligible_states,published_at)
on public.jobicy_listings to anon, authenticated;
create policy jobicy_read_current on public.jobicy_listings for select to anon, authenticated
using (not withdrawn and source_active and expires_at > now()
  and source_checked_at > now() - interval '36 hours');

create view public.jobtruth_job_board with (security_invoker = true) as
select id,title,company_name,description,application_url,category_id,employment_type,
  experience_level,salary_min,salary_max,salary_period,eligible_states,published_at,'employer'::text as source
from public.jobs
union all
select id,title,company_name,description,application_url,category_id,employment_type,
  experience_level,salary_min,salary_max,salary_period,eligible_states,published_at,'jobicy'::text as source
from public.jobicy_listings;
revoke all on public.jobtruth_job_board from public, anon, authenticated;
grant select on public.jobtruth_job_board to anon, authenticated;

create function private.sync_jobicy_leads()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  response extensions.http_response;
  total integer;
  batch text;
begin
  if not pg_try_advisory_xact_lock(705011460) then return 0; end if;
  perform set_config('http.curlopt_timeout_ms','10000',true);
  select * into response from extensions.http_get(
    'https://jobicy.com/api/jobs?count=30&geo=usa&tag=payroll,accounting,administrative'
  );
  if response.status <> 200 or response.content::jsonb->>'success' is distinct from 'true'
    or jsonb_typeof(response.content::jsonb->'jobs') is distinct from 'array'
  then raise exception 'Jobicy feed unavailable (HTTP %)', response.status; end if;

  insert into private.jobicy_leads as lead (source_id,source_url,title,company_name,source_details)
  select distinct on ((item->>'id')::bigint)
    (item->>'id')::bigint, item->>'url', left(btrim(item->>'jobTitle'),150),
    left(btrim(item->>'companyName'),200),
    jsonb_build_object('geography',item->>'jobGeo','type',item->'jobType',
      'level',item->>'jobLevel','salary_min',item->'salaryMin','salary_max',item->'salaryMax',
      'currency',item->>'salaryCurrency','period',item->>'salaryPeriod')
  from jsonb_array_elements(response.content::jsonb->'jobs') as item
  where item->>'id' ~ '^[1-9][0-9]{0,17}$'
    and item->>'url' ~ '^https://jobicy\.com/jobs/[A-Za-z0-9][A-Za-z0-9/_-]*$'
    and nullif(btrim(item->>'jobTitle'),'') is not null
    and nullif(btrim(item->>'companyName'),'') is not null
  on conflict (source_id) do update
  set source_url=excluded.source_url,title=excluded.title,company_name=excluded.company_name,
      source_details=excluded.source_details,checked_at=now()
  where lead.decision='pending';
  get diagnostics total = row_count;

  -- Recheck current public listings even after they age out of the discovery feed.
  for batch in
    select string_agg(p.source_id::text,',' order by p.source_id)
    from (select source_id,(row_number() over (order by source_id)-1)/100 as bucket
          from public.jobicy_listings where not withdrawn and expires_at > now()) p
    group by p.bucket
  loop
    select * into response from extensions.http_get('https://jobicy.com/api/jobs/status?ids=' || batch);
    if response.status <> 200 or response.content::jsonb->>'success' is distinct from 'true'
      or jsonb_typeof(response.content::jsonb->'jobs') is distinct from 'array'
    then raise exception 'Jobicy status check unavailable (HTTP %)', response.status; end if;
    update public.jobicy_listings listing
    set source_checked_at=now(), source_active=(item->>'status' = 'active')
    from jsonb_array_elements(response.content::jsonb->'jobs') as item
    where listing.source_id::text=item->>'id' and listing.source_id::text=any(string_to_array(batch,','))
      and item->>'status' in ('active','closed','unknown');
  end loop;
  return total;
end;
$$;
revoke all on function private.sync_jobicy_leads() from public, anon, authenticated;

create function public.list_jobicy_review()
returns setof jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_review_employers() then raise insufficient_privilege; end if;
  return query
  select to_jsonb(l) || jsonb_build_object('expires_at',p.expires_at,'live',coalesce(
    not p.withdrawn and p.source_active and p.expires_at>now()
      and p.source_checked_at>now()-interval '36 hours',false))
  from private.jobicy_leads l left join public.jobicy_listings p using (source_id)
  where (l.decision='pending' and l.checked_at>now()-interval '36 hours')
     or (l.decision='published' and p.expires_at>now())
  order by (l.decision='published'), l.source_id desc limit 100;
end;
$$;

create function public.review_jobicy_lead(lead_id bigint, action text, details jsonb default '{}'::jsonb)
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
      or coalesce(item.salary_period,'') not in ('hour','month','year')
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

revoke all on function public.list_jobicy_review(),public.review_jobicy_lead(bigint,text,jsonb) from public,anon,authenticated;
grant execute on function public.list_jobicy_review(),public.review_jobicy_lead(bigint,text,jsonb) to authenticated;

select cron.schedule('jobtruth-jobicy-sync','17 11,23 * * *','select private.sync_jobicy_leads();');
