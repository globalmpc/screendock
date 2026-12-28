-- AlterTable: add userId as nullable first (table has existing rows)
ALTER TABLE "Folder" ADD COLUMN "userId" TEXT;

-- Backfill existing folders with the earliest admin user
UPDATE "Folder"
SET "userId" = (
  SELECT id FROM "User"
  WHERE role = 'ADMIN'
  ORDER BY "createdAt" ASC
  LIMIT 1
)
WHERE "userId" IS NULL;

-- Enforce NOT NULL now that all rows are backfilled
ALTER TABLE "Folder" ALTER COLUMN "userId" SET NOT NULL;

-- AddForeignKey
ALTER TABLE "Folder" ADD CONSTRAINT "Folder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
