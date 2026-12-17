CREATE TABLE "app_active_days" (
	"day" date NOT NULL,
	"subject" text NOT NULL,
	CONSTRAINT "app_active_days_day_subject_pk" PRIMARY KEY("day","subject")
);
--> statement-breakpoint
CREATE TABLE "app_devices" (
	"subject" text PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"platform" text,
	"app_version" text,
	"language" text,
	"location_ids" uuid[],
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_devices" ADD CONSTRAINT "app_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_active_days_subject_idx" ON "app_active_days" USING btree ("subject");--> statement-breakpoint
CREATE INDEX "app_devices_first_idx" ON "app_devices" USING btree ("first_seen");--> statement-breakpoint
CREATE INDEX "app_devices_last_idx" ON "app_devices" USING btree ("last_seen");--> statement-breakpoint
CREATE INDEX "app_devices_user_idx" ON "app_devices" USING btree ("user_id");