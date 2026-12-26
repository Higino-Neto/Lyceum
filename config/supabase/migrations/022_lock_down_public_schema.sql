-- Closes the public schema: every table has row level security, a person only
-- reaches their own rows, and someone who is not signed in reaches nothing but
-- the category list and the feature flags.

-- 1. Backups had no owner: anyone could read or change them, and two people
--    with the same local id overwrote each other. Old rows keep a null owner
--    (nobody can tell whose they are) and stay out of reach of the API.
ALTER TABLE public.category_backups
  ADD COLUMN IF NOT EXISTS user_id uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.document_category_backups
  ADD COLUMN IF NOT EXISTS user_id uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.category_backups DROP CONSTRAINT IF EXISTS category_backups_pkey;
ALTER TABLE public.document_category_backups DROP CONSTRAINT IF EXISTS document_category_backups_pkey;
CREATE UNIQUE INDEX IF NOT EXISTS category_backups_owner_key
  ON public.category_backups (user_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS document_category_backups_owner_key
  ON public.document_category_backups (user_id, document_id, category_id);

CREATE OR REPLACE FUNCTION public.upsert_category_backup(p_id bigint, p_name text, p_color text, p_created_at text)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  INSERT INTO public.category_backups (user_id, id, name, color, created_at)
  VALUES (auth.uid(), p_id, p_name, p_color, p_created_at)
  ON CONFLICT (user_id, id) DO UPDATE SET
    name = EXCLUDED.name,
    color = EXCLUDED.color,
    created_at = EXCLUDED.created_at;
$$;

CREATE OR REPLACE FUNCTION public.upsert_document_category_backup(p_document_id bigint, p_category_id bigint)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  INSERT INTO public.document_category_backups (user_id, document_id, category_id)
  VALUES (auth.uid(), p_document_id, p_category_id)
  ON CONFLICT (user_id, document_id, category_id) DO NOTHING;
$$;

-- 2. Row level security everywhere.
ALTER TABLE public.books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.category_backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_category_backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habit_backups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habit_completion_backups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "own rows" ON public.category_backups;
CREATE POLICY "own rows" ON public.category_backups FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
DROP POLICY IF EXISTS "own rows" ON public.document_category_backups;
CREATE POLICY "own rows" ON public.document_category_backups FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

-- 3. Policies that let one person write as another, or read every profile.
--    Friends' names and photos come from the friend functions.
DROP POLICY IF EXISTS "Enable insert for authenticated users only" ON public.readings;
DROP POLICY IF EXISTS "Enable insert for authenticated users only" ON public.profiles;
DROP POLICY IF EXISTS "Enable read access for all users" ON public.profiles;
-- Requests change only through the functions, which check who may do what.
DROP POLICY IF EXISTS friend_requests_insert_self ON public.friend_requests;
DROP POLICY IF EXISTS friend_requests_update_participant ON public.friend_requests;

-- 4. The statistics view answers with the rights of whoever asks.
ALTER VIEW public.reading_stats SET (security_invoker = true);

-- 5. Table privileges: only what the apps use.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
GRANT SELECT ON public.categories TO anon, authenticated;
GRANT SELECT ON public.reading_stats, public.friend_requests, public.friendships TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.books, public.readings, public.documents_backup,
  public.category_backups, public.document_category_backups TO authenticated;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- 6. Functions. This overload returned the readings of any user id.
ALTER FUNCTION public.get_user_readings(uuid) SECURITY INVOKER;
ALTER FUNCTION public.get_or_create_book(text, text, text, integer, text, uuid) SECURITY INVOKER;
ALTER FUNCTION public.upsert_document_backup(integer, text, text, text, bigint, integer, integer, real, real, text, text, text, text, integer, integer, real, text, text, text, text, text, text, text, text, text, text, text) SECURITY INVOKER;

DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS signature, p.proname, p.proconfig
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
  LOOP
    IF f.proconfig IS NULL THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = public', f.signature);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.signature);
    -- Triggers, helpers and the retired habit backup are not part of the API.
    IF f.proname NOT IN (
      'handle_new_user', 'handle_user_update', 'sync_profile',
      'are_friends', 'ensure_profile_nickname', 'generate_available_nickname', 'normalize_profile_nickname',
      'upsert_habit_backup', 'upsert_habit_completion_backup'
    ) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.signature);
    END IF;
  END LOOP;
END;
$$;
GRANT EXECUTE ON FUNCTION public.get_enabled_features(), public.get_categories() TO anon;

-- 7. New objects start closed: a migration has to grant what it wants open.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
