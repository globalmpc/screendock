-- AlterTable
ALTER TABLE "User" ADD COLUMN     "googleAccessToken" TEXT,
ADD COLUMN     "googleDriveFolder" TEXT,
ADD COLUMN     "googleRefreshToken" TEXT;
