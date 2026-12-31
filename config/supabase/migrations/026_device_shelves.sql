-- The books each device of an account has, and asking one of them for a book.
--
-- A device writes the list of its books only while its person lets it; the list
-- goes away with the device. Asking for a book is a transfer like the others,
-- made by who wants it: `asked` until the device that has the book sends it.

CREATE TABLE IF NOT EXISTS public.device_shelves (
  user_id uuid NOT NULL DEFAULT auth.uid(),
  device_id uuid NOT NULL,
  -- Changes when the list does: nobody reads again a list it already has.
  tag text NOT NULL CHECK (length(tag) BETWEEN 1 AND 64),
  -- [{ key, title, author, format, size, pages, modified }]
  books jsonb NOT NULL CHECK (octet_length(books::text) <= 2000000),
  book_count integer GENERATED ALWAYS AS (jsonb_array_length(books)) STORED,
  PRIMARY KEY (user_id, device_id),
  FOREIGN KEY (user_id, device_id) REFERENCES public.devices (user_id, id) ON DELETE CASCADE
);
ALTER TABLE public.device_shelves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own rows" ON public.device_shelves;
CREATE POLICY "own rows" ON public.device_shelves FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
REVOKE ALL ON public.device_shelves FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.device_shelves TO authenticated;
GRANT INSERT (device_id, tag, books), UPDATE (tag, books) ON public.device_shelves TO authenticated;

-- One call to write the list of a device, or to take it away with a null one.
CREATE OR REPLACE FUNCTION public.share_device_shelf(p_id uuid, p_tag text, p_books jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF p_books IS NULL OR jsonb_typeof(p_books) <> 'array' THEN
    DELETE FROM public.device_shelves s WHERE s.user_id = (SELECT auth.uid()) AND s.device_id = p_id;
  ELSE
    INSERT INTO public.device_shelves (device_id, tag, books) VALUES (p_id, p_tag, p_books)
    ON CONFLICT (user_id, device_id) DO UPDATE SET tag = excluded.tag, books = excluded.books;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.share_device_shelf(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.share_device_shelf(uuid, text, jsonb) TO authenticated;

-- Who asks knows neither the hash of the file nor, for sure, its size.
ALTER TABLE public.device_transfers ADD COLUMN IF NOT EXISTS source text CHECK (length(source) BETWEEN 1 AND 1000);
ALTER TABLE public.device_transfers ALTER COLUMN sha256 DROP NOT NULL;
ALTER TABLE public.device_transfers DROP CONSTRAINT IF EXISTS device_transfers_state_check;
ALTER TABLE public.device_transfers ADD CONSTRAINT device_transfers_state_check
  CHECK (state IN ('asked', 'uploading', 'ready', 'received', 'failed'));
ALTER TABLE public.device_transfers DROP CONSTRAINT IF EXISTS device_transfers_asked_check;
ALTER TABLE public.device_transfers ADD CONSTRAINT device_transfers_asked_check
  CHECK ((state <> 'asked' OR source IS NOT NULL) AND (state NOT IN ('uploading', 'ready', 'received') OR sha256 IS NOT NULL));
GRANT INSERT (state, source) ON public.device_transfers TO authenticated;
GRANT UPDATE (sha256, size, file_name) ON public.device_transfers TO authenticated;

-- What is only asked for takes no room; it does when its file is on the way.
CREATE OR REPLACE FUNCTION public.check_transfer_queue()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.state NOT IN ('asked', 'uploading') THEN
    RAISE EXCEPTION 'INVALID_STATE';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.state NOT IN ('uploading', 'ready')
      OR (OLD.state IN ('uploading', 'ready') AND NEW.size <= OLD.size)) THEN
    RETURN NEW;
  END IF;
  -- Two sends at once must not both see the room that only one of them has.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 25));
  IF NEW.state = 'asked' THEN
    IF (SELECT count(*) FROM public.device_transfers t WHERE t.user_id = NEW.user_id AND t.state = 'asked') >= 500 THEN
      RAISE EXCEPTION 'QUEUE_FULL';
    END IF;
    RETURN NEW;
  END IF;
  IF (SELECT coalesce(sum(t.size), 0) FROM public.device_transfers t
      WHERE t.user_id = NEW.user_id AND t.id <> NEW.id AND t.state IN ('uploading', 'ready') AND t.expires_at > now()) + NEW.size > 209715200 THEN
    RAISE EXCEPTION 'QUEUE_FULL';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_transfer_queue() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS check_transfer_queue ON public.device_transfers;
CREATE TRIGGER check_transfer_queue BEFORE INSERT OR UPDATE OF state, size ON public.device_transfers
  FOR EACH ROW EXECUTE FUNCTION public.check_transfer_queue();

-- As in 025, and says how many books each device shares.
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
        'connected', d.last_seen > now() - interval '2 minutes', 'shelf_count', s.book_count, 'shelf_tag', s.tag
      ) ORDER BY d.created_at, d.id), '[]') FROM public.devices d
      LEFT JOIN public.device_shelves s ON s.user_id = d.user_id AND s.device_id = d.id WHERE d.user_id = v_user),
    'transfers', (SELECT coalesce(jsonb_agg(to_jsonb(t) - 'user_id' ORDER BY t.created_at, t.id), '[]')
      FROM public.device_transfers t WHERE t.user_id = v_user)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.device_hello(uuid, text, text, text, text, text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.device_hello(uuid, text, text, text, text, text[], boolean) TO authenticated;
