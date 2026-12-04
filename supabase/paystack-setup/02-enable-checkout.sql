begin;
do $$ begin
  if to_regclass('public.duet_payments') is null then
    raise exception 'Run 01-payments.sql before enabling Paystack checkout.';
  end if;
end; $$;
-- Keep checkout off until the Kama operator enables it in the SQL Editor.
alter table public.duet_settings
  add column if not exists paystack_checkout_enabled boolean not null default false;

update public.duet_settings

set paystack_checkout_enabled = true

where singleton

returning paystack_checkout_enabled, free_trial_enabled;

commit;
