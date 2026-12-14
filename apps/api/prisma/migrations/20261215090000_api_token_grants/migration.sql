-- AlterTable
ALTER TABLE "ApiToken" ADD COLUMN     "grants" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "ReviewReply" ADD COLUMN     "postedByTokenId" TEXT;

-- AddForeignKey
ALTER TABLE "ReviewReply" ADD CONSTRAINT "ReviewReply_postedByTokenId_fkey" FOREIGN KEY ("postedByTokenId") REFERENCES "ApiToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;
