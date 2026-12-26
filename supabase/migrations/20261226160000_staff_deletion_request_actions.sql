-- Staff can cancel a deletion request. Completing a request still goes
-- through the admin-remove-user function, which deletes the account.

GRANT UPDATE ON public.deletion_requests TO authenticated;

DROP POLICY IF EXISTS "deletion_requests_staff_update" ON public.deletion_requests;
CREATE POLICY "deletion_requests_staff_update"
  ON public.deletion_requests FOR UPDATE
  TO authenticated
  USING (is_staff())
  WITH CHECK (is_staff());
