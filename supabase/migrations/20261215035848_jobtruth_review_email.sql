create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
revoke usage on schema net from public, anon, authenticated;
revoke all on net.http_request_queue, net._http_response from public, anon, authenticated;

create table private.jobtruth_review_email (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('employer verification request','new job listing','job listing edit')),
  created_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  attempts integer not null default 0,
  request_id bigint,
  from_address text,
  accepted_at timestamptz,
  failed_at timestamptz,
  last_http_status integer
);

alter table private.jobtruth_review_email enable row level security;
revoke all on private.jobtruth_review_email from public, anon, authenticated;
create index jobtruth_review_email_waiting_idx
  on private.jobtruth_review_email (next_attempt_at, id)
  where accepted_at is null and failed_at is null;

create function private.queue_jobtruth_review_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.jobtruth_review_email (kind) values (tg_argv[0]);
  return null;
end;
$$;
revoke all on function private.queue_jobtruth_review_email() from public, anon, authenticated;

create trigger jobtruth_email_employer_request
after insert on public.employer_verification
for each row execute function private.queue_jobtruth_review_email('employer verification request');

create trigger jobtruth_email_new_job
after insert on public.jobs
for each row when (new.status = 'pending')
execute function private.queue_jobtruth_review_email('new job listing');

create trigger jobtruth_email_resubmitted_job
after update of status on public.jobs
for each row when (old.status = 'changes_requested' and new.status = 'pending')
execute function private.queue_jobtruth_review_email('job listing edit');

create trigger jobtruth_email_job_revision
after insert on private.job_listing_revisions
for each row when (new.status = 'pending')
execute function private.queue_jobtruth_review_email('job listing edit');

create trigger jobtruth_email_resubmitted_revision
after update of status on private.job_listing_revisions
for each row when (old.status is distinct from new.status and new.status = 'pending')
execute function private.queue_jobtruth_review_email('job listing edit');

create function private.send_jobtruth_review_emails()
returns void language plpgsql security definer set search_path = '' as $$
declare
  from_address text;
  api_key text;
  item private.jobtruth_review_email;
  queued_request bigint;
begin
  -- The scheduled job and a manual run must not dispatch the same records.
  if not pg_try_advisory_xact_lock(705011459) then return; end if;

  update private.jobtruth_review_email q
  set accepted_at = case when h.status_code between 200 and 299 then now() end,
      failed_at = case when h.status_code between 400 and 499
        and h.status_code not in (408, 409, 429) then now() end,
      last_http_status = h.status_code,
      request_id = null
  from net._http_response h
  where h.id = q.request_id and q.accepted_at is null and q.failed_at is null;

  -- Stop retrying before Resend's idempotency window ends.
  update private.jobtruth_review_email q set failed_at = now()
  where q.accepted_at is null and q.failed_at is null
    and (q.first_attempt_at <= now() - interval '23 hours'
      or (q.attempts >= 10 and q.next_attempt_at <= now()));

  select nullif(btrim(decrypted_secret), '') into api_key
  from vault.decrypted_secrets where name = 'jobtruth_resend_api_key';
  select nullif(btrim(decrypted_secret), '') into from_address
  from vault.decrypted_secrets where name = 'jobtruth_review_email_from';
  if api_key is null or from_address is null then return; end if;

  for item in
    select * from private.jobtruth_review_email q
    where q.accepted_at is null and q.failed_at is null and q.next_attempt_at <= now()
    order by q.next_attempt_at, q.id
    limit 2
  loop
    item.from_address := coalesce(item.from_address, from_address);
    queued_request := net.http_post(
      url := 'https://api.resend.com/emails',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || api_key,
        'Idempotency-Key', 'jobtruth-review/' || item.id::text
      ),
      body := jsonb_build_object(
        'from', item.from_address,
        'to', jsonb_build_array('remotecareerblueprint@outlook.com'),
        'subject', 'JobTruth review needed: ' || item.kind,
        'text', 'A ' || item.kind ||
          ' entered the JobTruth review queue. Sign in to JobTruth, open Employer Center, and use JobTruth Admin to review it.' ||
          E'\n\nhttps://jobtruth.sbuy2.com/'
      ),
      timeout_milliseconds := 10000
    );
    update private.jobtruth_review_email q
    set request_id = queued_request, from_address = item.from_address,
        first_attempt_at = coalesce(q.first_attempt_at, now()),
        attempts = q.attempts + 1,
        next_attempt_at = now() + make_interval(mins => least(60, 2 ^ least(q.attempts, 6))::integer)
    where q.id = item.id;
  end loop;
end;
$$;
revoke all on function private.send_jobtruth_review_emails() from public, anon, authenticated;

select cron.schedule('jobtruth-review-email', '* * * * *', 'select private.send_jobtruth_review_emails();');
