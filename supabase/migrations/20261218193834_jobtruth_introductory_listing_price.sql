-- JobTruth introductory promotion: $19 for additional approved 30-day listings.
-- Existing checkout attempts retain their original amount; the first free listing is unchanged.
CREATE OR REPLACE FUNCTION public.begin_live_job_checkout(job_id uuid, owner_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
  values (job.id, 1900)
  on conflict on constraint job_checkout_attempts_pkey do nothing;
  select * into strict attempt from private.job_checkout_attempts a where a.job_id = job.id;
  return jsonb_build_object('attempt_id', attempt.attempt_id, 'amount_cents', attempt.amount_cents,
    'expires_at', floor(extract(epoch from attempt.created_at + interval '2 hours'))::bigint);
end;
$function$;
