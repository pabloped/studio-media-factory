CREATE TABLE "assets" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"persona_id" text NOT NULL,
	"pipeline_run_id" text NOT NULL,
	"type" text NOT NULL,
	"stage" text NOT NULL,
	"status" text NOT NULL,
	"storage_path" text NOT NULL,
	"mime_type" text NOT NULL,
	"sha256" text,
	"size_bytes" integer,
	"source" jsonb NOT NULL,
	"metadata" jsonb NOT NULL,
	"deterministic_key" text,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "personas" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"handle" text NOT NULL,
	"display_name" text NOT NULL,
	"niche" jsonb NOT NULL,
	"status" text NOT NULL,
	"active_version_id" text,
	"review_policy" jsonb NOT NULL,
	"vendor_policy" jsonb NOT NULL,
	"fictional_disclosure" text,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visual_identities" (
	"id" text PRIMARY KEY NOT NULL,
	"persona_id" text NOT NULL,
	"reference_asset_ids" jsonb NOT NULL,
	"reference_roles" jsonb,
	"descriptors" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"persona_id" text NOT NULL,
	"vendor" text NOT NULL,
	"vendor_voice_id" text NOT NULL,
	"settings" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personas" ADD CONSTRAINT "personas_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visual_identities" ADD CONSTRAINT "visual_identities_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_profiles" ADD CONSTRAINT "voice_profiles_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assets_tenant_persona_idx" ON "assets" USING btree ("tenant_id","persona_id");--> statement-breakpoint
CREATE INDEX "assets_pipeline_run_idx" ON "assets" USING btree ("pipeline_run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_deterministic_key_ux" ON "assets" USING btree ("tenant_id","deterministic_key") WHERE "assets"."deterministic_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "personas_tenant_handle_ux" ON "personas" USING btree ("tenant_id","handle");--> statement-breakpoint
CREATE INDEX "personas_tenant_idx" ON "personas" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tenants_name_ux" ON "tenants" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "visual_identities_persona_ux" ON "visual_identities" USING btree ("persona_id");--> statement-breakpoint
CREATE UNIQUE INDEX "voice_profiles_persona_ux" ON "voice_profiles" USING btree ("persona_id");