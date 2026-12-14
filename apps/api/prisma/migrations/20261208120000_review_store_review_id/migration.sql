-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "storeReviewId" TEXT;

-- backfill:start
UPDATE "Review" r SET "storeReviewId" = rr."storeReviewId"
FROM "ReviewReply" rr
WHERE rr."reviewId" = r."id" AND rr."storeReviewId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "ReviewReply" o
    WHERE o."appId" = rr."appId" AND o."storeReviewId" = rr."storeReviewId"
      AND o."reviewId" <> rr."reviewId");
-- backfill:end

-- CreateIndex
CREATE UNIQUE INDEX "Review_appId_storeReviewId_key" ON "Review"("appId", "storeReviewId");
