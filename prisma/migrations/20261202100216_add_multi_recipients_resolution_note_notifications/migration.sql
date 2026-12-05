-- AlterTable
ALTER TABLE "public"."Shp_Comment" ADD COLUMN     "recipientRoles" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "resolutionNote" TEXT;

-- CreateTable
CREATE TABLE "public"."Shp_Notification" (
    "id" SERIAL NOT NULL,
    "recipientGroup" TEXT NOT NULL,
    "userId" INTEGER,
    "state" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "commentId" INTEGER,
    "text" TEXT NOT NULL,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Shp_Notification_pkey" PRIMARY KEY ("id")
);
