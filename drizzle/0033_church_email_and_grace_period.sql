ALTER TABLE "members" DROP CONSTRAINT "members_email1_unique";--> statement-breakpoint
ALTER TABLE "churches" ADD COLUMN "past_due_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_church_email1_unique" UNIQUE("church_id","email1");--> statement-breakpoint
UPDATE "churches" SET "past_due_since" = now() WHERE "subscription_status" = 'past_due';
