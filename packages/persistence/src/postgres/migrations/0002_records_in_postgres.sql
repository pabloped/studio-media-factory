CREATE TABLE "analytics_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"post_id" text NOT NULL,
	"captured_at" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"raw" jsonb NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"action" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"detail" jsonb NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "compliance_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"asset_id" text NOT NULL,
	"check_type" text NOT NULL,
	"result" text NOT NULL,
	"detail" jsonb NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "cost_records" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"persona_id" text,
	"pipeline_run_id" text,
	"asset_id" text,
	"capability" text NOT NULL,
	"vendor" text NOT NULL,
	"model" text NOT NULL,
	"input_units" double precision NOT NULL,
	"output_units" double precision NOT NULL,
	"unit_type" text NOT NULL,
	"cost_usd" double precision NOT NULL,
	"latency_ms" integer NOT NULL,
	"error_class" text,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "experiment_variants" (
	"id" text PRIMARY KEY NOT NULL,
	"experiment_id" text NOT NULL,
	"label" text NOT NULL,
	"config" jsonb NOT NULL,
	"traffic_weight" double precision NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "experiments" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"name" text NOT NULL,
	"hypothesis" text NOT NULL,
	"dimension" text NOT NULL,
	"status" text NOT NULL,
	"started_at" text,
	"ended_at" text,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "model_calls" (
	"seq" bigserial NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"persona_id" text,
	"pipeline_run_id" text,
	"capability" text NOT NULL,
	"vendor" text NOT NULL,
	"model" text,
	"method" text NOT NULL,
	"input" jsonb,
	"output" jsonb,
	"telemetry" jsonb,
	"latency_ms" integer NOT NULL,
	"error" jsonb,
	"prompt_template_id" text,
	"prompt_version" text,
	"prompt_hash" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "optimization_proposals" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"persona_id" text NOT NULL,
	"template_name" text NOT NULL,
	"rationale" text NOT NULL,
	"proposed_changes" jsonb NOT NULL,
	"status" text NOT NULL,
	"evidence_post_ids" jsonb NOT NULL,
	"score" double precision NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "persona_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"persona_id" text NOT NULL,
	"version" integer NOT NULL,
	"visual_identity_id" text NOT NULL,
	"voice_profile_id" text NOT NULL,
	"tone_spec" jsonb NOT NULL,
	"prompt_defaults" jsonb NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "prompt_templates" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"description" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "prompt_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"template_id" text NOT NULL,
	"version" text NOT NULL,
	"status" text NOT NULL,
	"system_prompt" text,
	"user_template" text NOT NULL,
	"variable_schema" jsonb NOT NULL,
	"output_schema" jsonb,
	"test_cases" jsonb NOT NULL,
	"hash" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "published_posts" (
	"id" text PRIMARY KEY NOT NULL,
	"schedule_id" text NOT NULL,
	"platform" text NOT NULL,
	"platform_post_id" text NOT NULL,
	"published_at" text NOT NULL,
	"permalink" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "publishing_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"persona_id" text NOT NULL,
	"platform" text NOT NULL,
	"account_handle" text NOT NULL,
	"credential_ref" text NOT NULL,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "publishing_schedules" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"asset_id" text NOT NULL,
	"caption" text NOT NULL,
	"hashtags" jsonb NOT NULL,
	"scheduled_for" text NOT NULL,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "review_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"asset_id" text NOT NULL,
	"stage" text NOT NULL,
	"status" text NOT NULL,
	"assigned_to" text,
	"decision_at" text,
	"reviewer_note" text,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "vendor_credentials" (
	"id" text PRIMARY KEY NOT NULL,
	"vendor_provider_id" text NOT NULL,
	"secret_locator" text NOT NULL,
	"label" text NOT NULL,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "vendor_providers" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text,
	"capability" text NOT NULL,
	"name" text NOT NULL,
	"config" jsonb NOT NULL,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_post_id_published_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."published_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_checks" ADD CONSTRAINT "compliance_checks_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_records" ADD CONSTRAINT "cost_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiment_variants" ADD CONSTRAINT "experiment_variants_experiment_id_experiments_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."experiments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_calls" ADD CONSTRAINT "model_calls_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "optimization_proposals" ADD CONSTRAINT "optimization_proposals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "optimization_proposals" ADD CONSTRAINT "optimization_proposals_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "persona_versions" ADD CONSTRAINT "persona_versions_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_templates" ADD CONSTRAINT "prompt_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_versions" ADD CONSTRAINT "prompt_versions_template_id_prompt_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."prompt_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "published_posts" ADD CONSTRAINT "published_posts_schedule_id_publishing_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."publishing_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publishing_accounts" ADD CONSTRAINT "publishing_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publishing_accounts" ADD CONSTRAINT "publishing_accounts_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publishing_schedules" ADD CONSTRAINT "publishing_schedules_account_id_publishing_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."publishing_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publishing_schedules" ADD CONSTRAINT "publishing_schedules_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_tasks" ADD CONSTRAINT "review_tasks_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_credentials" ADD CONSTRAINT "vendor_credentials_vendor_provider_id_vendor_providers_id_fk" FOREIGN KEY ("vendor_provider_id") REFERENCES "public"."vendor_providers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_providers" ADD CONSTRAINT "vendor_providers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analytics_snapshots_post_idx" ON "analytics_snapshots" USING btree ("post_id","captured_at");--> statement-breakpoint
CREATE INDEX "audit_log_tenant_seq_idx" ON "audit_log" USING btree ("tenant_id","seq");--> statement-breakpoint
CREATE INDEX "audit_log_subject_idx" ON "audit_log" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "compliance_checks_asset_idx" ON "compliance_checks" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "cost_records_tenant_created_idx" ON "cost_records" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "cost_records_persona_created_idx" ON "cost_records" USING btree ("persona_id","created_at");--> statement-breakpoint
CREATE INDEX "cost_records_asset_idx" ON "cost_records" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "cost_records_pipeline_run_idx" ON "cost_records" USING btree ("pipeline_run_id");--> statement-breakpoint
CREATE INDEX "experiment_variants_experiment_idx" ON "experiment_variants" USING btree ("experiment_id");--> statement-breakpoint
CREATE INDEX "experiments_tenant_idx" ON "experiments" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "model_calls_tenant_seq_idx" ON "model_calls" USING btree ("tenant_id","seq");--> statement-breakpoint
CREATE INDEX "model_calls_pipeline_run_idx" ON "model_calls" USING btree ("pipeline_run_id","seq");--> statement-breakpoint
CREATE INDEX "optimization_proposals_persona_idx" ON "optimization_proposals" USING btree ("persona_id","created_at");--> statement-breakpoint
CREATE INDEX "persona_versions_persona_idx" ON "persona_versions" USING btree ("persona_id","version");--> statement-breakpoint
CREATE INDEX "prompt_templates_name_idx" ON "prompt_templates" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_templates_shared_name_ux" ON "prompt_templates" USING btree ("name") WHERE "prompt_templates"."tenant_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_templates_tenant_name_ux" ON "prompt_templates" USING btree ("tenant_id","name") WHERE "prompt_templates"."tenant_id" is not null;--> statement-breakpoint
CREATE INDEX "prompt_versions_template_idx" ON "prompt_versions" USING btree ("template_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_versions_template_version_ux" ON "prompt_versions" USING btree ("template_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_versions_active_ux" ON "prompt_versions" USING btree ("template_id") WHERE "prompt_versions"."status" = 'active';--> statement-breakpoint
CREATE INDEX "published_posts_schedule_idx" ON "published_posts" USING btree ("schedule_id");--> statement-breakpoint
CREATE INDEX "published_posts_platform_idx" ON "published_posts" USING btree ("platform","platform_post_id");--> statement-breakpoint
CREATE INDEX "publishing_accounts_tenant_idx" ON "publishing_accounts" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "publishing_accounts_persona_idx" ON "publishing_accounts" USING btree ("persona_id");--> statement-breakpoint
CREATE INDEX "publishing_schedules_account_idx" ON "publishing_schedules" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "publishing_schedules_due_idx" ON "publishing_schedules" USING btree ("status","scheduled_for");--> statement-breakpoint
CREATE INDEX "review_tasks_asset_idx" ON "review_tasks" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "review_tasks_status_idx" ON "review_tasks" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "vendor_credentials_provider_idx" ON "vendor_credentials" USING btree ("vendor_provider_id");--> statement-breakpoint
CREATE INDEX "vendor_providers_tenant_idx" ON "vendor_providers" USING btree ("tenant_id");