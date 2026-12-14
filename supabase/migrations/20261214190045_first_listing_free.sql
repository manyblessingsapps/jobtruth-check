create table private.job_free_listing_claims (
  business_host text primary key,
  job_id uuid unique not null references public.jobs(id),
  claimed_at timestamptz not null default now()
);
alter table private.job_free_listing_claims enable row level security;
revoke all on private.job_free_listing_claims from public, anon, authenticated;

drop function public.review_job_submission(uuid,timestamptz,text,text);
drop function private.review_job_submission(uuid,timestamptz,text,text);

create function private.review_job_submission(job_id uuid, submitted_version timestamptz, decision text, notes text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  reviewer uuid := auth.uid();
  business_host text;
  result uuid;
  free_job uuid;
  approved_time timestamptz := now();
  final_status text := decision;
begin
  if not private.can_review_employers() then raise insufficient_privilege; end if;
  notes := nullif(btrim(notes),'');
  if decision is null or decision not in ('approved','changes_requested','rejected')
    or char_length(notes) > 3000 or (decision = 'changes_requested' and notes is null)
  then raise invalid_parameter_value; end if;

  select j.id, regexp_replace(
    lower(substring(e.website from '^https://([[:alnum:].-]+)(?::[0-9]+)?(?:[/?#]|$)')),
    '^www\.|\.$', '', 'g')
  into result, business_host
  from public.jobs j join public.employers e on e.id = j.employer_id
  where j.id = review_job_submission.job_id
    and e.owner_id <> reviewer and e.verification_status = 'verified'
    and j.status = 'pending' and j.payment_status = 'unpaid' and j.submitted_at = submitted_version
  for update of j for share of e;
  if not found then raise no_data_found; end if;

  if decision = 'approved' then
    if business_host is null or business_host !~ '^[a-z0-9][a-z0-9.-]*\.[a-z][a-z0-9-]+$' then
      raise exception using errcode = '22023', message = 'Verified employer website must have a valid public host.';
    end if;

    insert into private.job_free_listing_claims as claim (business_host, job_id)
    values (business_host, result)
    on conflict on constraint job_free_listing_claims_pkey do nothing
    returning claim.job_id into free_job;

    if free_job is not null then final_status := 'published'; end if;
  end if;

  update public.jobs j set status = final_status,
    approved_at = case when decision = 'approved' then approved_time end,
    payment_status = case when free_job is not null then 'free' else j.payment_status end,
    published_at = case when free_job is not null then approved_time else j.published_at end,
    expires_at = case when free_job is not null then approved_time + interval '30 days' else j.expires_at end
  where j.id = result;

  insert into public.job_reviews (job_id, reviewer_id, decision, notes) values (result, reviewer, decision, notes);
  insert into public.audit_log (actor_id, action, entity_id) values (reviewer, 'job_review_' || decision, result);
  if free_job is not null then
    insert into public.audit_log (actor_id, action, entity_id) values (reviewer, 'job_free_listing_published', result);
  end if;
  return final_status;
end;
$$;

create function public.review_job_submission(job_id uuid, submitted_version timestamptz, decision text, notes text)
returns text language sql security invoker set search_path = ''
as $$ select private.review_job_submission(job_id, submitted_version, decision, notes) $$;

revoke all on function private.review_job_submission(uuid,timestamptz,text,text),
  public.review_job_submission(uuid,timestamptz,text,text) from public, anon, authenticated;
grant execute on function private.review_job_submission(uuid,timestamptz,text,text),
  public.review_job_submission(uuid,timestamptz,text,text) to authenticated;
