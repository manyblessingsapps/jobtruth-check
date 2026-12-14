create table private.employer_review_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table private.employer_review_admins enable row level security;
revoke all on private.employer_review_admins from public, anon, authenticated;

create function private.can_review_employers()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.employer_review_admins
    where user_id = (select auth.uid())
  );
$$;

create function private.pending_employer_verifications()
returns table (
  request_id uuid,
  company_name text,
  website text,
  contact_email text,
  evidence text,
  submitted_at timestamptz
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not private.can_review_employers() then
    raise insufficient_privilege;
  end if;

  return query
  select v.id, e.company_name, e.website, v.contact_email, v.evidence, v.created_at
  from public.employers e
  cross join lateral (
    select ev.id, ev.contact_email, ev.evidence, ev.created_at
    from public.employer_verification ev
    where ev.employer_id = e.id
    order by ev.created_at desc, ev.id desc
    limit 1
  ) v
  where e.verification_status = 'pending'
    and e.owner_id <> (select auth.uid())
  order by v.created_at, v.id
  limit 50;
end;
$$;

create function private.decide_employer_verification(request_id uuid, decision text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  reviewer uuid := auth.uid();
  reviewed_employer uuid;
begin
  if not private.can_review_employers() then
    raise insufficient_privilege;
  end if;
  if decision is null or decision not in ('verified', 'rejected') then
    raise invalid_parameter_value;
  end if;

  update public.employers e
  set verification_status = decision
  from public.employer_verification submitted
  where submitted.id = request_id
    and e.id = submitted.employer_id
    and e.verification_status = 'pending'
    and e.owner_id <> reviewer
    and request_id = (
      select v.id from public.employer_verification v
      where v.employer_id = e.id
      order by v.created_at desc, v.id desc
      limit 1
    )
  returning e.id into reviewed_employer;

  if not found then
    raise no_data_found;
  end if;

  insert into public.audit_log (actor_id, action, entity_id)
  values (reviewer, 'employer_verification_' || decision, reviewed_employer);
end;
$$;

create function public.can_review_employers()
returns boolean
language sql stable security invoker
set search_path = ''
as $$ select private.can_review_employers() $$;

create function public.pending_employer_verifications()
returns table (
  request_id uuid,
  company_name text,
  website text,
  contact_email text,
  evidence text,
  submitted_at timestamptz
)
language sql stable security invoker
set search_path = ''
as $$ select * from private.pending_employer_verifications() $$;

create function public.decide_employer_verification(request_id uuid, decision text)
returns void
language sql security invoker
set search_path = ''
as $$ select private.decide_employer_verification(request_id, decision) $$;

revoke all on function private.can_review_employers(),
  private.pending_employer_verifications(), private.decide_employer_verification(uuid, text),
  public.can_review_employers(), public.pending_employer_verifications(),
  public.decide_employer_verification(uuid, text)
from public, anon, authenticated;

grant execute on function private.can_review_employers(),
  private.pending_employer_verifications(), private.decide_employer_verification(uuid, text),
  public.can_review_employers(), public.pending_employer_verifications(),
  public.decide_employer_verification(uuid, text)
to authenticated;
