-- AlterTable
ALTER TABLE "public"."User" ADD COLUMN     "assignedSections" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "invitedById" INTEGER,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastLoginAt" TIMESTAMP(3),
ADD COLUMN     "organization" TEXT;
