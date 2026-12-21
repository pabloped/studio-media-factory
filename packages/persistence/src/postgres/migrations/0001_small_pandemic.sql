CREATE TABLE "content_ideas" (
	"id" text PRIMARY KEY NOT NULL,
	"persona_id" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"themes" jsonb NOT NULL,
	"source_job_id" text,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "render_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"pipeline_run_id" text NOT NULL,
	"stage" text NOT NULL,
	"status" text NOT NULL,
	"input_json" jsonb NOT NULL,
	"output_asset_id" text,
	"vendor" text,
	"model" text,
	"attempts" integer NOT NULL,
	"last_error" jsonb,
	"started_at" text,
	"finished_at" text,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
CREATE TABLE "scripts" (
	"id" text PRIMARY KEY NOT NULL,
	"idea_id" text NOT NULL,
	"persona_id" text NOT NULL,
	"version" integer NOT NULL,
	"structure" jsonb NOT NULL,
	"duration_target_sec" integer NOT NULL,
	"status" text NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text
);
--> statement-breakpoint
ALTER TABLE "content_ideas" ADD CONSTRAINT "content_ideas_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scripts" ADD CONSTRAINT "scripts_idea_id_content_ideas_id_fk" FOREIGN KEY ("idea_id") REFERENCES "public"."content_ideas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scripts" ADD CONSTRAINT "scripts_persona_id_personas_id_fk" FOREIGN KEY ("persona_id") REFERENCES "public"."personas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_ideas_persona_created_idx" ON "content_ideas" USING btree ("persona_id","created_at");--> statement-breakpoint
CREATE INDEX "render_jobs_pipeline_run_idx" ON "render_jobs" USING btree ("pipeline_run_id");--> statement-breakpoint
CREATE INDEX "render_jobs_status_stage_idx" ON "render_jobs" USING btree ("status","stage");--> statement-breakpoint
CREATE INDEX "scripts_idea_idx" ON "scripts" USING btree ("idea_id");--> statement-breakpoint
CREATE INDEX "scripts_persona_created_idx" ON "scripts" USING btree ("persona_id","created_at");