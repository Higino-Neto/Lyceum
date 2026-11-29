-- Remote feature flags. A flag is on for everyone when `enabled` is true, and
-- otherwise only for the signed-in accounts listed in `allowed_emails`.
--
-- The table itself is not readable by clients (it holds e-mail addresses);
-- the app calls get_enabled_features(), which returns only the keys that are on
-- for the caller.
--
-- To release a flag to everyone:
--   UPDATE public.feature_flags SET enabled = true, updated_at = now() WHERE key = 'google_drive';

CREATE TABLE IF NOT EXISTS public.feature_flags (
  key text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  allowed_emails text[] NOT NULL DEFAULT '{}',
  description text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.feature_flags FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_enabled_features()
RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT key
  FROM public.feature_flags
  WHERE enabled
     OR lower(coalesce(auth.jwt() ->> 'email', '')) = ANY (
          SELECT lower(email) FROM unnest(allowed_emails) AS email
        );
$$;

REVOKE ALL ON FUNCTION public.get_enabled_features() FROM public;
GRANT EXECUTE ON FUNCTION public.get_enabled_features() TO anon, authenticated;

-- Both depend on Google OAuth verification (Drive's drive.readonly is a
-- restricted scope; Kindle e-mail's Google sign-in uses gmail.send).
INSERT INTO public.feature_flags (key, enabled, allowed_emails, description) VALUES
  ('google_drive', false, ARRAY['higino.dev@gmail.com'], 'Google Drive library source, downloads and backup'),
  ('kindle_email', false, ARRAY['higino.dev@gmail.com'], 'Send to Kindle by e-mail (Gmail sign-in or app password)')
ON CONFLICT (key) DO NOTHING;
