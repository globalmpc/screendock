-- AlterTable
ALTER TABLE "Video" ADD COLUMN     "idempotencyBodyHash" TEXT,
ADD COLUMN     "idempotencyKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Video_userId_idempotencyKey_key" ON "Video"("userId", "idempotencyKey");
