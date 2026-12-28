-- CreateEnum
CREATE TYPE "ViewerKind" AS ENUM ('COMPANY', 'NON_COMPANY', 'ANONYMOUS');

-- CreateEnum
CREATE TYPE "AccessLogPath" AS ENUM ('SHARE', 'OWNER', 'HLS');

-- CreateTable
CREATE TABLE "ViewerAccessLog" (
    "id" TEXT NOT NULL,
    "videoId" TEXT NOT NULL,
    "visibility" "Visibility" NOT NULL,
    "viewerKind" "ViewerKind" NOT NULL,
    "userId" TEXT,
    "emailDomain" TEXT,
    "path" "AccessLogPath" NOT NULL,
    "outcome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ViewerAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ViewerAccessLog_videoId_createdAt_idx" ON "ViewerAccessLog"("videoId", "createdAt");

-- CreateIndex
CREATE INDEX "ViewerAccessLog_visibility_outcome_viewerKind_createdAt_idx" ON "ViewerAccessLog"("visibility", "outcome", "viewerKind", "createdAt");
