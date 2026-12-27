ALTER TABLE "articles" ADD COLUMN "news_status" text;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "incident_at" timestamp with time zone;--> statement-breakpoint
INSERT INTO "categories" ("slug","name_en","name_te","is_virtual","sort_order") VALUES
 ('government','Government','ప్రభుత్వం',false,19),
 ('devotional','Devotional','భక్తి',false,20),
 ('cinema','Cinema','సినిమా',false,21),
 ('district','District News','జిల్లా వార్తలు',false,22)
ON CONFLICT ("slug") DO NOTHING;
