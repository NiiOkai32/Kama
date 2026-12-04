# Kama Paystack setup

Kama charges the GHS equivalent of US$2.99 for one month of Duet hosting. Customers confirm the exact GHS total, then pay on Paystack by card or Ghana mobile money. Renewals are manual. An invited partner joins for free.

Keep the free trial enabled until steps 1–5 are complete. This package contains public deployment code. Enter secrets only in the service that needs them.

## Deploy in Supabase

1. Open the [Kama SQL Editor](https://supabase.com/dashboard/project/eqvzzfivcujfwdfdvodm/sql/new). Paste and run the **entire** [payment migration](01-payments.sql). It expects the Kama 2.0 Duet setup that provides `duet_settings`. A successful run returns the `duet_payments` table name.
2. Grant the personal account the exemption before switching off the free trial. Replace `OWNER_USER_UID` with the UID from Supabase Authentication → Users, then run this SQL. The result should show the owner's UID and `infinity`.

   ```sql
   insert into public.duet_memberships (user_id, access_until, billing_provider, billing_reference)
   select id, 'infinity'::timestamptz, 'owner', 'kama-owner'
   from auth.users where id = 'OWNER_USER_UID'::uuid
   on conflict (user_id) do update set
     access_until = excluded.access_until, billing_provider = excluded.billing_provider,
     billing_reference = excluded.billing_reference, updated_at = now()
   returning user_id, access_until;
   ```

3. In [Edge Functions](https://supabase.com/dashboard/project/eqvzzfivcujfwdfdvodm/functions), update the existing function named **duet**. Replace its `index.ts` with the full [Duet function bundle](duet.ts) and deploy. Create a second function named **paystack-duet-webhook** and paste the full [webhook bundle](paystack-duet-webhook.ts) as its `index.ts`. Turn off gateway **Verify JWT** for both. The Duet code validates users with Supabase Auth, and the webhook checks Paystack's signature.
4. In [Edge Function Secrets](https://supabase.com/dashboard/project/eqvzzfivcujfwdfdvodm/functions/secrets), save your live Paystack secret as `PAYSTACK_SECRET_KEY`. Keep the live key in Supabase.
5. In Paystack **Settings → API Keys & Webhooks**, set the **Live Webhook URL** to:

   ```text
   https://eqvzzfivcujfwdfdvodm.supabase.co/functions/v1/paystack-duet-webhook
   ```

   If another service already uses the live webhook, have that service forward Kama payment events with the original request body and Paystack signature. Confirm card and Ghana mobile money are enabled for the merchant.

## Turn on purchases

Run the entire [checkout switch SQL](02-enable-checkout.sql) in the Kama SQL Editor. Confirm it returns `paystack_checkout_enabled = true`. Then run this SQL to close free hosting for new ordinary accounts:

```sql
update public.duet_settings set free_trial_enabled = false where singleton
returning free_trial_enabled;
```

Reopen Kama and sign in again. Your exempt account should see **Start your private room**, while an ordinary account should see **Buy one month**. That account can inspect the exact price in the Paystack checkout before authorizing payment. Use **Check payment** after a payment if hosting access has not appeared.

To pause sales, run `update public.duet_settings set paystack_checkout_enabled = false where singleton;` in the SQL Editor. To reopen free hosting during a pause, set `free_trial_enabled` to `true` separately. Existing payments can still reconcile while sales are paused. Refunds and disputes are handled in the Paystack dashboard, with any entitlement change made by the Kama administrator.

## Check checkout configuration

After deploying the `duet` bundle, open the [checkout readiness check](https://eqvzzfivcujfwdfdvodm.supabase.co/functions/v1/duet?check=checkout). It reports the deployed function's readiness and returns `switch_source: "database"` for the current bundle. This check does not display the key or contact Paystack.

| Result | What to check |
| --- | --- |
| `ready` | The server sees the checkout switch and a live-format secret. Reopen Kama and test with a regular account. |
| `switch_off` or `switch_missing` | Run the [checkout switch SQL](02-enable-checkout.sql) and check for `paystack_checkout_enabled = true`. |
| `settings_unavailable` | Check that the database setup SQL ran in the Kama project. |
| `key_missing` | Add the live secret as `PAYSTACK_SECRET_KEY`. |
| `test_key` or `invalid_key` | Use the Paystack live **secret** key starting with `sk_live_`. |
| HTTP 405 | Deploy the current `duet` bundle containing this check. |
| HTTP 401 | Check the gateway **Verify JWT** setting on the `duet` function. |
