-- CreateTable
CREATE TABLE "public"."Shp_Submission" (
    "id" SERIAL NOT NULL,
    "state" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "values" JSONB NOT NULL DEFAULT '{}',
    "saved" JSONB NOT NULL DEFAULT '{}',
    "approvals" JSONB NOT NULL DEFAULT '{}',
    "mdaDone" JSONB NOT NULL DEFAULT '{}',
    "rows" JSONB NOT NULL DEFAULT '{}',
    "seq" INTEGER NOT NULL DEFAULT 0,
    "history" JSONB NOT NULL DEFAULT '[]',
    "submittedAt" TIMESTAMP(3),
    "submittedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shp_Submission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Shp_Submission_state_year_key" ON "public"."Shp_Submission"("state", "year");
