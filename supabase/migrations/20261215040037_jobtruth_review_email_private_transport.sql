create extension if not exists http with schema extensions;

-- Keep authorization headers out of the pg_net request queue.
alter table private.jobtruth_review_email drop column request_id;

create or replace function private.send_jobtruth_review_emails()
returns void language plpgsql security definer set search_path = '' as $$
declare
  from_address text;
  api_key text;
  item private.jobtruth_review_email;
  response_status integer;
begin
  -- The scheduled job and a manual run must not dispatch the same records.
  if not pg_try_advisory_xact_lock(705011459) then return; end if;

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
  perform set_config('http.curlopt_timeout_ms', '10000', true);

  for item in
    select * from private.jobtruth_review_email q
    where q.accepted_at is null and q.failed_at is null and q.next_attempt_at <= now()
    order by q.next_attempt_at, q.id
    limit 2
  loop
    item.from_address := coalesce(item.from_address, from_address);
    response_status := null;
    begin
      select response.status into response_status
      from extensions.http((
        'POST', 'https://api.resend.com/emails',
        array[
          extensions.http_header('Authorization', 'Bearer ' || api_key),
          extensions.http_header('Idempotency-Key', 'jobtruth-review/' || item.id::text)
        ],
        'application/json',
        jsonb_build_object(
          'from', item.from_address,
          'to', jsonb_build_array('remotecareerblueprint@outlook.com'),
          'subject', 'JobTruth review needed: ' || item.kind,
          'text', 'A ' || item.kind ||
            ' entered the JobTruth review queue. Sign in to JobTruth, open Employer Center, and use JobTruth Admin to review it.' ||
            E'\n\nhttps://jobtruth.sbuy2.com/'
        )::text
      )::extensions.http_request) response;
    exception when others then
      -- Retry transport failures without writing request headers or provider response text.
      response_status := null;
    end;

    update private.jobtruth_review_email q
    set from_address = item.from_address,
        accepted_at = case when response_status between 200 and 299 then now() end,
        failed_at = case when response_status between 400 and 499
          and response_status not in (408, 409, 429) then now() end,
        last_http_status = response_status,
        first_attempt_at = coalesce(q.first_attempt_at, now()),
        attempts = q.attempts + 1,
        next_attempt_at = now() + make_interval(mins => least(60, 2 ^ least(q.attempts, 6))::integer)
    where q.id = item.id;
  end loop;
end;
$$;
