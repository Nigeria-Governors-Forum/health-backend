-- AlterTable
ALTER TABLE "public"."Scorecards" ADD COLUMN     "documentName" TEXT,
ADD COLUMN     "documentUrl" TEXT;

-- AlterTable
ALTER TABLE "public"."Shp_Submission" ADD COLUMN     "documents" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "public"."Shp_Document" (
    "id" SERIAL NOT NULL,
    "state" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "sectionId" TEXT,
    "pageId" TEXT,
    "fieldId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "publicId" TEXT,
    "resourceType" TEXT,
    "mimeType" TEXT,
    "bytes" INTEGER,
    "uploadedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shp_Document_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Shp_Document_state_year_sectionId_idx" ON "public"."Shp_Document"("state", "year", "sectionId");

-- CreateIndex
CREATE UNIQUE INDEX "Shp_Document_state_year_fieldId_key" ON "public"."Shp_Document"("state", "year", "fieldId");
