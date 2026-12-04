begin;
do $$ begin if to_regclass('public.duet_settings') is null then raise exception 'Run the Kama 2.0 Duet setup SQL first.'; end if; end; $$;
-- Each Paystack reference can grant one month of Duet hosting once.
create table public.duet_payments (
  reference text primary key check (reference ~ '^kama-[0-9a-f]{32}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'GHS' check (currency = 'GHS'),
  created_at timestamptz not null default now(),
  quote_expires_at timestamptz not null,
  started_at timestamptz,
  checkout_url text,
  paid_at timestamptz,
  paystack_id text unique check (paystack_id ~ '^[0-9]{1,20}$')
);
create index duet_payments_user_recent on public.duet_payments(user_id, created_at desc);
alter table public.duet_payments enable row level security;
revoke all on public.duet_payments from public, anon, authenticated;
grant select, insert, update on public.duet_payments to service_role;

create function public.duet_payment_quote(
  p_user uuid, p_reference text, p_email_hash text, p_amount integer, p_expires_at timestamptz
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  payment public.duet_payments%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 4902));
  if (select free_trial_enabled from public.duet_settings where singleton)
     or exists (select 1 from public.duet_memberships where user_id=p_user and access_until>now()) then
    raise exception 'This account already has Duet hosting access.' using errcode='42501';
  end if;
  if p_expires_at<=now() or p_expires_at>now()+interval '15 minutes' then
    raise exception 'Invalid checkout expiry.' using errcode='22023';
  end if;
  select * into payment from public.duet_payments
    where user_id=p_user and email_hash=p_email_hash and paid_at is null
      and (quote_expires_at>now() or (checkout_url is not null and started_at>now()-interval '30 minutes'))
    order by created_at desc limit 1;
  if found then return to_jsonb(payment); end if;
  if (select count(*) from public.duet_payments where user_id=p_user and created_at>now()-interval '1 hour')>=8 then
    raise exception 'Too many checkout attempts. Try again later.' using errcode='54000';
  end if;
  insert into public.duet_payments(reference,user_id,email_hash,amount_minor,quote_expires_at)
    values(p_reference,p_user,p_email_hash,p_amount,p_expires_at) returning * into payment;
  return to_jsonb(payment);
end;
$$;
revoke all on function public.duet_payment_quote(uuid,text,text,integer,timestamptz) from public, anon, authenticated;
grant execute on function public.duet_payment_quote(uuid,text,text,integer,timestamptz) to service_role;

create function public.duet_payment_complete(
  p_reference text, p_amount integer, p_currency text, p_paystack_id text, p_email_hash text
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  payment public.duet_payments%rowtype;
begin
  select * into payment from public.duet_payments where reference=p_reference for update;
  if not found then return false; end if;
  if payment.started_at is null or payment.amount_minor is distinct from p_amount
     or payment.currency is distinct from p_currency or payment.email_hash is distinct from p_email_hash
     or p_paystack_id is null then
    raise exception 'Payment verification mismatch.' using errcode='22023';
  end if;
  if payment.paid_at is not null then
    if payment.paystack_id is distinct from p_paystack_id then
      raise exception 'Payment verification mismatch.' using errcode='22023';
    end if;
    return true;
  end if;
  update public.duet_payments set paid_at=now(),paystack_id=p_paystack_id where reference=p_reference;
  insert into public.duet_memberships as membership (user_id,access_until,billing_provider,billing_reference)
    values(payment.user_id,now()+interval '1 month','paystack',p_reference)
    on conflict (user_id) do update set
      access_until=greatest(membership.access_until,now())+interval '1 month',
      billing_provider='paystack',billing_reference=p_reference,updated_at=now()
    where membership.billing_provider<>'owner';
  return true;
end;
$$;
revoke all on function public.duet_payment_complete(text,integer,text,text,text) from public, anon, authenticated;
grant execute on function public.duet_payment_complete(text,integer,text,text,text) to service_role;

commit;

select to_regclass('public.duet_payments') as payments_table;
