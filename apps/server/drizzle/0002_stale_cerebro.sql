CREATE TABLE "paid_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idempotency_key" text NOT NULL,
	"capability" text NOT NULL,
	"project_id" uuid,
	"job_id" uuid,
	"provider" text,
	"model" text,
	"estimated_usd" double precision DEFAULT 0 NOT NULL,
	"actual_usd" double precision,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "paid_requests_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "paid_requests" ADD CONSTRAINT "paid_requests_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paid_requests" ADD CONSTRAINT "paid_requests_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "paid_requests_project_idx" ON "paid_requests" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "paid_requests_status_idx" ON "paid_requests" USING btree ("status");