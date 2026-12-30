-- The devices of a person, and the books waiting to go from one to another.
-- The files wait in the bucket of 019, in a folder of their own:
--
--   <uid>/transfers/<transfer id>
--
-- <uid>/books/ is left alone: released desktops take and delete whatever is there.

CREATE TABLE IF NOT EXISTS public.devices (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Made by the installation. Another person signing in on it has a row of their own.
  id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  kind text NOT NULL CHECK (kind IN ('phone', 'tablet', 'computer')),
  platform text NOT NULL DEFAULT '' CHECK (length(platform) <= 40),
  app_version text NOT NULL DEFAULT '' CHECK (length(app_version) <= 40),
  -- Extensions it opens: epub, pdf…
  accepts text[] NOT NULL DEFAULT '{}' CHECK (cardinality(accepts) <= 60),
  last_seen timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS public.device_transfers (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Not a foreign key: a book already in the queue arrives even if its sender signs out.
  from_device uuid NOT NULL,
  to_device uuid NOT NULL,
  action text NOT NULL DEFAULT 'copy' CHECK (action IN ('copy', 'move')),
  title text NOT NULL CHECK (length(title) <= 500),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255 AND file_name !~ '[/\\]'),
  -- The free plan of the server takes files of up to 50 MB.
  size bigint NOT NULL CHECK (size BETWEEN 1 AND 52428800),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  state text NOT NULL DEFAULT 'uploading' CHECK (state IN ('uploading', 'ready', 'received', 'failed')),
  error text CHECK (length(error) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '14 days',
  FOREIGN KEY (user_id, to_device) REFERENCES public.devices (user_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS device_transfers_of_user ON public.device_transfers (user_id, created_at);

ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_transfers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "own rows" ON public.devices;
CREATE POLICY "own rows" ON public.devices FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
DROP POLICY IF EXISTS "own rows" ON public.device_transfers;
CREATE POLICY "own rows" ON public.device_transfers FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);

-- What the apps may write; the times are always the ones of the server.
REVOKE ALL ON public.devices, public.device_transfers FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.devices, public.device_transfers TO authenticated;
GRANT UPDATE (name) ON public.devices TO authenticated;
GRANT INSERT (id, from_device, to_device, action, title, file_name, size, sha256) ON public.device_transfers TO authenticated;
GRANT UPDATE (state, error) ON public.device_transfers TO authenticated;

-- 1 GB is shared by everybody: each person has at most 200 MB waiting.
CREATE OR REPLACE FUNCTION public.check_transfer_queue()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Two sends at once must not both see the room that only one of them has.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 25));
  IF (SELECT coalesce(sum(t.size), 0) FROM public.device_transfers t
      WHERE t.user_id = NEW.user_id AND t.state IN ('uploading', 'ready') AND t.expires_at > now()) + NEW.size > 209715200 THEN
    RAISE EXCEPTION 'QUEUE_FULL';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_transfer_queue() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS check_transfer_queue ON public.device_transfers;
CREATE TRIGGER check_transfer_queue BEFORE INSERT ON public.device_transfers
  FOR EACH ROW EXECUTE FUNCTION public.check_transfer_queue();

-- A file only enters the queue with a row waiting for it.
CREATE OR REPLACE FUNCTION public.transfer_expects_file(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.device_transfers t
    WHERE t.user_id = (SELECT auth.uid()) AND t.state = 'uploading' AND p_name = t.user_id::text || '/transfers/' || t.id::text
  );
$$;
REVOKE ALL ON FUNCTION public.transfer_expects_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_expects_file(text) TO authenticated;
DROP POLICY IF EXISTS "device_sync_transfers_need_a_row" ON storage.objects;
CREATE POLICY "device_sync_transfers_need_a_row" ON storage.objects AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id <> 'device-sync' OR (storage.foldername(name))[2] IS DISTINCT FROM 'transfers' OR public.transfer_expects_file(name));

-- One call does it all: says that this device is on, and answers with the others
-- and the queue. `p_start` is the app opening: only then is a new or forgotten
-- device put in the list. A name already there is kept: it may be a chosen one.
CREATE OR REPLACE FUNCTION public.device_hello(
  p_id uuid, p_name text, p_kind text, p_platform text, p_version text, p_accepts text[], p_start boolean DEFAULT false
)
RETURNS jsonb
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
  UPDATE public.devices d SET last_seen = now(), kind = p_kind, platform = p_platform, app_version = p_version, accepts = p_accepts
  WHERE d.user_id = v_user AND d.id = p_id;
  IF NOT FOUND AND p_start THEN
    IF (SELECT count(*) FROM public.devices d WHERE d.user_id = v_user) >= 50 THEN
      RAISE EXCEPTION 'TOO_MANY_DEVICES';
    END IF;
    INSERT INTO public.devices (user_id, id, name, kind, platform, app_version, accepts)
    VALUES (v_user, p_id, left(btrim(p_name), 60), p_kind, p_platform, p_version, p_accepts)
    ON CONFLICT (user_id, id) DO NOTHING;
  END IF;
  DELETE FROM public.device_transfers t WHERE t.user_id = v_user AND t.expires_at < now();
  RETURN jsonb_build_object(
    'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'kind', d.kind, 'accepts', d.accepts, 'last_seen', d.last_seen,
        'connected', d.last_seen > now() - interval '2 minutes'
      ) ORDER BY d.created_at, d.id), '[]') FROM public.devices d WHERE d.user_id = v_user),
    'transfers', (SELECT coalesce(jsonb_agg(to_jsonb(t) - 'user_id' ORDER BY t.created_at, t.id), '[]')
      FROM public.device_transfers t WHERE t.user_id = v_user)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.device_hello(uuid, text, text, text, text, text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.device_hello(uuid, text, text, text, text, text[], boolean) TO authenticated;
