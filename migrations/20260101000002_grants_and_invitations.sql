-- Spike: the portable parts of old migrations 0002 and 0006.
-- Amplify already gives anon/authenticated no privileges on new tables, so
-- these revokes are defence in depth. "FOR ROLE postgres" is dropped: the
-- migration role is amplify_admin and cannot alter another role's defaults.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;--> statement-breakpoint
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
REVOKE EXECUTE ON FUNCTION public.activate_course_invitations() FROM PUBLIC, anon, authenticated;--> statement-breakpoint
DROP TRIGGER IF EXISTS on_public_user_email_set ON public.users;--> statement-breakpoint
CREATE TRIGGER on_public_user_email_set
  AFTER INSERT OR UPDATE OF email ON public.users
  FOR EACH ROW
  WHEN (NEW.email IS NOT NULL)
  EXECUTE FUNCTION public.activate_course_invitations();
