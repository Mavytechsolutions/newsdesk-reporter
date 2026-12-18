ALTER TABLE "articles" ADD COLUMN "scope" text DEFAULT 'LOCAL' NOT NULL;--> statement-breakpoint
UPDATE "articles" SET "scope" = 'NATIONAL' WHERE "category_id" IN (SELECT "id" FROM "categories" WHERE "slug" = 'national');--> statement-breakpoint
UPDATE "articles" SET "scope" = 'INTERNATIONAL' WHERE "category_id" IN (SELECT "id" FROM "categories" WHERE "slug" = 'international');--> statement-breakpoint
UPDATE "articles" a SET "scope" = 'STATE' WHERE a."scope" = 'LOCAL' AND EXISTS (SELECT 1 FROM "article_locations" al JOIN "locations" l ON l."id" = al."location_id" WHERE al."article_id" = a."id" AND l."type" = 'STATE') AND NOT EXISTS (SELECT 1 FROM "article_locations" al JOIN "locations" l ON l."id" = al."location_id" WHERE al."article_id" = a."id" AND l."type" <> 'STATE');--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_scope_check" CHECK ("scope" IN ('LOCAL','STATE','NATIONAL','INTERNATIONAL'));
