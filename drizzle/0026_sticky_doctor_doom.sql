ALTER TABLE "user_progression" ADD COLUMN "show_arena_stats" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_progression" ADD COLUMN "show_launchpad_history" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_progression" ADD COLUMN "show_activity_history" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "show_arena_stats";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "show_launchpad_history";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "show_activity_history";