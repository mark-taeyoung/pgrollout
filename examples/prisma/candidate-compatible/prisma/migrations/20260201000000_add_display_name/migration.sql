ALTER TABLE "users" ADD COLUMN "display_name" TEXT;
UPDATE "users" SET "display_name" = "full_name" WHERE "display_name" IS NULL;
