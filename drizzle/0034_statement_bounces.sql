ALTER TABLE "giving_statements" ADD COLUMN "email_error" text;--> statement-breakpoint
ALTER TABLE "giving_statements" ADD COLUMN "sent_to" text;--> statement-breakpoint
ALTER TABLE "giving_statements" ADD COLUMN "resend_email_id" text;--> statement-breakpoint
CREATE INDEX "giving_statements_resend_email_id_idx" ON "giving_statements" USING btree ("resend_email_id");