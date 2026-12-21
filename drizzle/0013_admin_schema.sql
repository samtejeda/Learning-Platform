CREATE TABLE "admin_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"target_user_id" uuid,
	"action" text NOT NULL,
	"from_value" text,
	"to_value" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_audit_log_action_check" CHECK ("admin_audit_log"."action" in ('role_changed', 'account_suspended', 'account_reactivated')),
	CONSTRAINT "admin_audit_log_from_value_check" CHECK ("admin_audit_log"."from_value" is null or "admin_audit_log"."from_value" ~ '^[a-z0-9_]{1,32}$'),
	CONSTRAINT "admin_audit_log_to_value_check" CHECK ("admin_audit_log"."to_value" is null or "admin_audit_log"."to_value" ~ '^[a-z0-9_]{1,32}$')
);
--> statement-breakpoint
ALTER TABLE "admin_audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "organization_settings" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"organization_name" text NOT NULL,
	"stripe_enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "organization_settings_singleton" CHECK ("organization_settings"."id"),
	CONSTRAINT "organization_settings_name_check" CHECK (char_length(btrim("organization_settings"."organization_name")) between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "organization_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "status_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "status_changed_by" uuid;--> statement-breakpoint
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_audit_log_created_idx" ON "admin_audit_log" USING btree ("created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "admin_audit_log_target_idx" ON "admin_audit_log" USING btree ("target_user_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "admin_audit_log_actor_idx" ON "admin_audit_log" USING btree ("actor_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_status_changed_by_users_id_fk" FOREIGN KEY ("status_changed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "users_status_not_active_idx" ON "users" USING btree ("status") WHERE "users"."status" <> 'active';--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_status_check" CHECK ("users"."status" in ('active', 'suspended'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_status_changed_check" CHECK ("users"."status_changed_by" is null or "users"."status_changed_at" is not null);--> statement-breakpoint

-- Seed the single settings row (placeholder name; Sam, 2026-12-18). Idempotent.
INSERT INTO "organization_settings" ("id", "organization_name") VALUES (true, 'Learning Platform') ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint

-- In-database documentation (plain PostgreSQL COMMENTs).
COMMENT ON COLUMN "users"."status" IS 'Account status: active | suspended. NOT ENFORCED YET: a suspended account can still sign in. Enforcement is a later backend task. Admin-only data; never return it to students or professors.';--> statement-breakpoint
COMMENT ON TABLE "admin_audit_log" IS 'What an admin did to an account. ADMINS ONLY may read it, never professors or students (enforcement is a later task). Append-only by convention: insert and select only. IDs and short codes only, no emails, names or free text. Retention undecided; no purge job.';--> statement-breakpoint
COMMENT ON TABLE "organization_settings" IS 'Exactly one row (id must be true). Update it, never delete it. stripe_enabled is a switch only; nothing reads it yet.';
