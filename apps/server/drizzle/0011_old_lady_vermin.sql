CREATE TABLE "script_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"source" text NOT NULL,
	"edit" jsonb,
	"edit_revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "script_versions_project_number" UNIQUE("project_id","number")
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "active_version_id" uuid;--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "version_id" uuid;--> statement-breakpoint
ALTER TABLE "script_versions" ADD CONSTRAINT "script_versions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "script_versions_project_idx" ON "script_versions" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_active_version_id_script_versions_id_fk" FOREIGN KEY ("active_version_id") REFERENCES "public"."script_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scenes" ADD CONSTRAINT "scenes_version_id_script_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."script_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Every project that already has scenes gets one version holding them, and it becomes the active one.
INSERT INTO "script_versions" ("project_id", "number", "label", "source")
SELECT p."id", 1, '', CASE WHEN p."pipeline" = 'clips' THEN 'clip_plan' ELSE 'script' END
FROM "projects" p
WHERE EXISTS (SELECT 1 FROM "scenes" s WHERE s."project_id" = p."id");--> statement-breakpoint
UPDATE "scenes" s SET "version_id" = v."id" FROM "script_versions" v WHERE v."project_id" = s."project_id" AND v."number" = 1;--> statement-breakpoint
UPDATE "projects" p SET "active_version_id" = v."id" FROM "script_versions" v WHERE v."project_id" = p."id" AND v."number" = 1;--> statement-breakpoint
ALTER TABLE "scenes" ALTER COLUMN "version_id" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "scenes_version_idx" ON "scenes" USING btree ("version_id");