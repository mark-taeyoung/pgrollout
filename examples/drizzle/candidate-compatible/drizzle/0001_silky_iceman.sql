ALTER TABLE "users" ADD COLUMN "display_name" text;
--> statement-breakpoint
UPDATE "users" SET "display_name" = "full_name" WHERE "display_name" IS NULL;