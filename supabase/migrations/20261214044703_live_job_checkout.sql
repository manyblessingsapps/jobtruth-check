alter table private.job_checkout_attempts add column created_at timestamptz not null default now();

create function public.begin_live_job_checkout(job_id uuid, owner_id uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  job public.jobs;
  attempt private.job_checkout_attempts;
begin
  select j.* into job from public.jobs j
  join public.employers e on e.id = j.employer_id
  where j.id = begin_live_job_checkout.job_id and e.owner_id = begin_live_job_checkout.owner_id
    and e.verification_status = 'verified'
    and j.status = 'approved' and j.approved_at is not null and j.payment_status = 'unpaid'
  for update of j;
  if not found then raise insufficient_privilege; end if;

  insert into private.job_checkout_attempts (job_id, amount_cents)
  values (job.id, 2900)
  on conflict on constraint job_checkout_attempts_pkey do nothing;
  select * into strict attempt from private.job_checkout_attempts a where a.job_id = job.id;
  return jsonb_build_object('attempt_id', attempt.attempt_id, 'amount_cents', attempt.amount_cents,
    'expires_at', floor(extract(epoch from attempt.created_at + interval '2 hours'))::bigint);
end;
$$;

create function public.finish_live_job_checkout(
  job_id uuid, attempt_id uuid, session_id text, amount_cents integer, outcome text
)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  job public.jobs;
  attempt private.job_checkout_attempts;
  published timestamptz := now();
  verified_employer boolean;
begin
  if outcome not in ('paid','failed') or outcome is null or session_id is null or session_id !~ '^cs_live_[A-Za-z0-9]+$' then
    raise invalid_parameter_value;
  end if;
  select * into job from public.jobs j where j.id = finish_live_job_checkout.job_id for update;
  if not found then return false; end if;
  if exists (select 1 from public.payments p where p.stripe_reference = session_id
      and p.job_id = job.id and p.status = outcome) then
    return true;
  end if;

  select * into attempt from private.job_checkout_attempts a
  where a.job_id = job.id and a.attempt_id = finish_live_job_checkout.attempt_id;
  if not found or attempt.amount_cents is distinct from finish_live_job_checkout.amount_cents then
    return false;
  end if;
  if job.status <> 'approved' or job.approved_at is null or job.payment_status <> 'unpaid' then
    return false;
  end if;
  -- Serialize with verification changes before deciding whether to publish this payment.
  perform 1 from public.employers e
  where e.id = job.employer_id and e.verification_status = 'verified' for share;
  verified_employer := found;

  insert into public.payments (job_id, stripe_reference, amount_cents, status)
  values (job.id, session_id, attempt.amount_cents, outcome);
  delete from private.job_checkout_attempts a where a.job_id = job.id;
  if outcome = 'paid' and verified_employer then
    update public.jobs j set status = 'published', payment_status = 'paid',
      published_at = published, expires_at = published + interval '30 days'
    where j.id = job.id;
    insert into public.audit_log (action, entity_id) values ('job_paid_listing_published', job.id);
  elsif outcome = 'paid' then
    update public.jobs j set payment_status = 'paid' where j.id = job.id;
    insert into public.audit_log (action, entity_id) values ('job_paid_listing_held', job.id);
  end if;
  return true;
end;
$$;

revoke all on function public.begin_live_job_checkout(uuid,uuid),
  public.finish_live_job_checkout(uuid,uuid,text,integer,text)
from public, anon, authenticated;
grant usage on schema private to service_role;
grant select, insert, delete on private.job_checkout_attempts to service_role;
grant execute on function public.begin_live_job_checkout(uuid,uuid),
  public.finish_live_job_checkout(uuid,uuid,text,integer,text) to service_role;
