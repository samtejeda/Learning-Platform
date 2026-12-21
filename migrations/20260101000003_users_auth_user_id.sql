-- Spike: map Amplify's Better Auth user (auth."user".id, a text id) to our
-- public.users row (uuid id, role). Keeps every existing FK to users.id intact.
ALTER TABLE public.users ADD COLUMN auth_user_id text UNIQUE;
