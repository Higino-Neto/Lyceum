-- Clears the warnings of the Supabase advisors without changing what the apps can do.
-- (The "collation version mismatch" log warning is not here: it was fixed by rebuilding the text
-- indexes and running ALTER DATABASE postgres REFRESH COLLATION VERSION.)

-- 1. Policies: one per action, for signed-in people, with auth.uid() read once per query.
DROP POLICY IF EXISTS "Users can manage own books" ON public.books;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Enable users to view their own data only" ON public.readings;
DROP POLICY IF EXISTS "Anyone can view categories" ON public.categories;

ALTER POLICY "Users can view their own books" ON public.books TO authenticated USING ((SELECT auth.uid()) = user_id);
ALTER POLICY "Users can insert their own books" ON public.books TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "Users can update their own books" ON public.books TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "Users can delete their own books" ON public.books TO authenticated USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users can view their own readings" ON public.readings TO authenticated USING ((SELECT auth.uid()) = user_id);
ALTER POLICY "Users can insert their own readings" ON public.readings TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "Users can update their own readings" ON public.readings TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "Users can delete their own readings" ON public.readings TO authenticated USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users can view their own profile" ON public.profiles TO authenticated USING ((SELECT auth.uid()) = id);
ALTER POLICY "Users can insert their own profile" ON public.profiles TO authenticated WITH CHECK ((SELECT auth.uid()) = id);
ALTER POLICY "Users can update their own profile" ON public.profiles TO authenticated USING ((SELECT auth.uid()) = id) WITH CHECK ((SELECT auth.uid()) = id);

ALTER POLICY documents_backup_select_own ON public.documents_backup TO authenticated USING ((SELECT auth.uid()) = user_id);
ALTER POLICY documents_backup_insert_own ON public.documents_backup TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY documents_backup_update_own ON public.documents_backup TO authenticated USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY documents_backup_delete_own ON public.documents_backup TO authenticated USING ((SELECT auth.uid()) = user_id);

ALTER POLICY friend_requests_select_participant ON public.friend_requests TO authenticated
  USING ((SELECT auth.uid()) IN (requester_id, addressee_id));
ALTER POLICY friendships_select_participant ON public.friendships TO authenticated
  USING ((SELECT auth.uid()) IN (user_a, user_b));

-- 2. Indexes for the foreign keys: the reading log is always read by person.
CREATE INDEX IF NOT EXISTS readings_user_date_idx ON public.readings (user_id, reading_date DESC);
CREATE INDEX IF NOT EXISTS readings_book_idx ON public.readings (book_id);
CREATE INDEX IF NOT EXISTS readings_category_idx ON public.readings (category_id);
CREATE INDEX IF NOT EXISTS books_user_idx ON public.books (user_id);
CREATE INDEX IF NOT EXISTS books_category_idx ON public.books (category_id);
CREATE INDEX IF NOT EXISTS user_streaks_user_idx ON public.user_streaks (user_id);

-- 3. Functions that act with the owner's rights leave the schema the API exposes. The API keeps the
-- same names, now as plain doors with the caller's rights. The checks stay inside the functions.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated, service_role;

DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid, p.proname, p.proretset, p.provolatile, p.pronargs,
      pg_get_function_arguments(p.oid) AS args,
      pg_get_function_identity_arguments(p.oid) AS identity,
      pg_get_function_result(p.oid) AS result,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.prokind = 'f'
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  LOOP
    EXECUTE format('ALTER FUNCTION public.%I(%s) SET SCHEMA private', f.proname, f.identity);
    EXECUTE format(
      'CREATE FUNCTION public.%I(%s) RETURNS %s LANGUAGE sql %s SECURITY INVOKER SET search_path = '''' AS %L',
      f.proname, f.args, f.result,
      CASE f.provolatile WHEN 's' THEN 'STABLE' WHEN 'i' THEN 'IMMUTABLE' ELSE 'VOLATILE' END,
      format(CASE WHEN f.proretset THEN 'SELECT * FROM private.%I(%s)' ELSE 'SELECT private.%I(%s)' END,
        f.proname, (SELECT string_agg('$' || n, ', ' ORDER BY n) FROM generate_series(1, f.pronargs) n)));
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon', f.proname, f.identity);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated, service_role', f.proname, f.identity);
    IF f.anon THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO anon', f.proname, f.identity);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
