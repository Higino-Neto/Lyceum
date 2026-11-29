# Supabase migrations

Apply these files in filename order to a fresh Supabase project. They are the
history of the production database and are kept unchanged, so a few names
reflect how the schema evolved rather than what the file does today:

- `001_create_books.sql` and `001_create_get_or_create_book.sql` share a
  number; apply `001_create_books.sql` first.
- `007_debug_functions.sql`, `008_fix_function_types.sql` and
  `009_fix_all_types.sql` redefine the reading API functions. They create no
  debug-only objects that remain in production.
- `SECURITY DEFINER` functions from 004 and 006 are redefined with a fixed
  `search_path` in `013_security_hardening.sql`, `015_friend_leaderboard.sql`
  and `017_fix_ranking_functions_clean.sql`.

Every table has row-level security enabled. When adding a migration:

1. Use the next free number and a descriptive name.
2. Enable RLS on new tables and add policies scoped to `auth.uid()`.
3. Give every `SECURITY DEFINER` function `SET search_path = public`, revoke
   `EXECUTE` from `public`, and grant it only to the roles that need it.
4. Run the Supabase security advisor (Dashboard → Advisors → Security) after
   applying it.

To start a new environment from a single file instead of replaying history,
dump the production schema (`supabase db dump --schema public`) and commit it
as a new baseline.
