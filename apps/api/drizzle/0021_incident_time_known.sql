ALTER TABLE "articles" ADD COLUMN "incident_time_known" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- a time typed by the reporter is the one far from when the story was written; the rest were the form's "now"
UPDATE "articles" SET "incident_time_known" = true WHERE "incident_at" IS NOT NULL AND abs(extract(epoch from ("created_at" - "incident_at"))) > 1800;
