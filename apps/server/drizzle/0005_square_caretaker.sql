ALTER TABLE "jobs" ADD COLUMN "quote_usd" double precision;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "alert_dismissed" boolean DEFAULT false NOT NULL;