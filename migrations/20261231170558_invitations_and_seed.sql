-- The hand-written SQL that Drizzle can't model, carried over from drizzle/0006
-- (the trigger half) and drizzle/0013 (the settings row and comments).
--
-- NOT carried over, because Supabase-only (the app must do each job instead):
--   0002  anon/authenticated revokes: no grants are made at all here
--   0003  handle_new_auth_user    -> insert public.users on first sign-in,
--                                    only once the email is VERIFIED
--         sync_auth_user_contact  -> copy a changed, verified email
--         sync_user_role_claim    -> no role claim; read users.role
--   0006, 0007  storage.buckets   -> S3 (storage task)

-- Invitation -> enrollment activation.
--
-- !! SECURITY: this trigger enrolls invited students the moment a public.users
-- row appears with their email, or an existing row's email changes to it. It
-- trusts that email completely. So the app may insert a users row, or change
-- its email, ONLY after the address is VERIFIED; otherwise anyone can sign up
-- with an invited student's address and get their courses. The alternative is
-- for this trigger to check a verified flag. The auth task must settle this
-- before the auth swap. Never trust an unverified email.
CREATE OR REPLACE FUNCTION public.activate_course_invitations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.email IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.enrollments (student_id, course_id)
  SELECT NEW.id, i.course_id
  FROM public.course_invitations i
  WHERE i.email = lower(NEW.email)
    AND i.accepted_at IS NULL
  ON CONFLICT (student_id, course_id) DO NOTHING;

  UPDATE public.course_invitations
  SET accepted_at = now()
  WHERE email = lower(NEW.email)
    AND accepted_at IS NULL;

  RETURN NEW;
END;
$$;--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION public.activate_course_invitations() FROM PUBLIC;--> statement-breakpoint

DROP TRIGGER IF EXISTS on_public_user_email_set ON public.users;--> statement-breakpoint

CREATE TRIGGER on_public_user_email_set
  AFTER INSERT OR UPDATE OF email ON public.users
  FOR EACH ROW
  WHEN (NEW.email IS NOT NULL)
  EXECUTE FUNCTION public.activate_course_invitations();--> statement-breakpoint

COMMENT ON FUNCTION public.activate_course_invitations() IS 'Enrolls invited students when a users row gets their email. The app must only write VERIFIED emails to users.';--> statement-breakpoint

-- Seed the single settings row (placeholder name; Sam, 2026-12-18). Idempotent.
INSERT INTO "organization_settings" ("id", "organization_name") VALUES (true, 'Learning Platform') ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint

-- In-database documentation (plain PostgreSQL COMMENTs).
COMMENT ON COLUMN "users"."status" IS 'Account status: active | suspended. NOT ENFORCED YET: a suspended account can still sign in. Enforcement is a later backend task. Admin-only data; never return it to students or professors.';--> statement-breakpoint
COMMENT ON TABLE "admin_audit_log" IS 'What an admin did to an account. ADMINS ONLY may read it, never professors or students (enforcement is a later task). Append-only by convention: insert and select only. IDs and short codes only, no emails, names or free text. Retention undecided; no purge job.';--> statement-breakpoint
COMMENT ON TABLE "organization_settings" IS 'Exactly one row (id must be true). Update it, never delete it. stripe_enabled is a switch only; nothing reads it yet.';
