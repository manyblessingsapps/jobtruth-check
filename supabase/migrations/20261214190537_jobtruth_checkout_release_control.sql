create table private.jobtruth_checkout_control (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
alter table private.jobtruth_checkout_control enable row level security;
revoke all on private.jobtruth_checkout_control from public, anon, authenticated;
grant select on private.jobtruth_checkout_control to service_role;

insert into private.jobtruth_checkout_control (enabled) values (false);

create function public.jobtruth_live_checkout_enabled()
returns boolean language sql stable security invoker set search_path = ''
as $$
  select coalesce((select enabled from private.jobtruth_checkout_control where singleton), false);
$$;

revoke all on function public.jobtruth_live_checkout_enabled() from public, anon, authenticated;
grant execute on function public.jobtruth_live_checkout_enabled() to service_role;
