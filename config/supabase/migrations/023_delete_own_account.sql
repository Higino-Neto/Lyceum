-- A person can delete their own account and everything in it, from the app.
-- Files in storage (avatars, device-sync) are removed first by the client, through the Storage API.
-- p_check only confirms that the function exists and the session is fresh; nothing is deleted.
CREATE OR REPLACE FUNCTION public.delete_own_account(p_check boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  -- The app signs in again with the password right before this call.
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id = (auth.jwt() ->> 'session_id')::uuid
      AND s.user_id = v_user
      AND s.created_at > now() - interval '15 minutes'
  ) THEN
    RAISE EXCEPTION 'Sign in again to delete the account';
  END IF;
  IF p_check THEN
    RETURN;
  END IF;

  DELETE FROM public.readings WHERE user_id = v_user;
  -- Older readings of other people may point at a book this person created: it stays, without an owner.
  UPDATE public.books b SET user_id = NULL
  WHERE b.user_id = v_user AND EXISTS (SELECT 1 FROM public.readings r WHERE r.book_id = b.id);
  DELETE FROM public.books WHERE user_id = v_user;
  -- Profile, friends, requests, streaks and backups go with the user (ON DELETE CASCADE).
  DELETE FROM auth.users WHERE id = v_user;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_own_account(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_own_account(boolean) TO authenticated;
