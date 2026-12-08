CREATE TABLE "style_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_seed" boolean DEFAULT false NOT NULL,
	"owner_id" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "content_type_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "visual_style_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "tone_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "caption_style_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "music_mood_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "content_inputs" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "scenes" ADD COLUMN "beat" text;--> statement-breakpoint
ALTER TABLE "style_options" ADD CONSTRAINT "style_options_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "style_options_kind_idx" ON "style_options" USING btree ("kind");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_content_type_id_style_options_id_fk" FOREIGN KEY ("content_type_id") REFERENCES "public"."style_options"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_visual_style_id_style_options_id_fk" FOREIGN KEY ("visual_style_id") REFERENCES "public"."style_options"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_tone_id_style_options_id_fk" FOREIGN KEY ("tone_id") REFERENCES "public"."style_options"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_caption_style_id_style_options_id_fk" FOREIGN KEY ("caption_style_id") REFERENCES "public"."style_options"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_music_mood_id_style_options_id_fk" FOREIGN KEY ("music_mood_id") REFERENCES "public"."style_options"("id") ON DELETE set null ON UPDATE no action;