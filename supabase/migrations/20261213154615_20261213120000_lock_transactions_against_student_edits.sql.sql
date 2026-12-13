/*
# Lock payment transactions against student edits

## Summary
Students could previously modify or delete their own payment transaction rows
directly through the browser. This is a payment-fraud vector: a student could
change an amount or flip a status. This migration removes that ability while
keeping everything the legitimate checkout flow needs.

## Changes
1. transactions table (modified)
   - Dropped the policy "student_update_own_transactions" so students can no
     longer update their own rows. Status changes now happen ONLY through the
     Razorpay webhook, which uses the server (service_role) key.
   - Revoked UPDATE, DELETE, and TRUNCATE privileges from the anonymous and
     authenticated browser roles. SELECT (own rows) and INSERT (PENDING rows
     only, enforced by the existing insert policy) remain untouched.
2. No data is modified or deleted. No columns change. Fully reversible by
   re-creating the dropped policy and re-granting privileges.

## Security
- Money-related writes are now server-only (webhook + edge functions).
- Admin/staff update policy (is_staff) is unchanged.
*/

DROP POLICY IF EXISTS student_update_own_transactions ON public.transactions;

REVOKE UPDATE, DELETE, TRUNCATE ON public.transactions FROM anon;
REVOKE UPDATE, DELETE, TRUNCATE ON public.transactions FROM authenticated;
