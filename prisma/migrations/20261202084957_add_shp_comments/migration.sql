-- CreateTable
CREATE TABLE "public"."Shp_Comment" (
    "id" SERIAL NOT NULL,
    "state" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "target" TEXT NOT NULL,
    "pageId" TEXT,
    "sectionId" TEXT,
    "label" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'comment',
    "status" TEXT NOT NULL DEFAULT 'open',
    "authorId" INTEGER,
    "authorName" TEXT NOT NULL,
    "authorRole" TEXT NOT NULL,
    "resolvedById" INTEGER,
    "resolvedBy" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shp_Comment_pkey" PRIMARY KEY ("id")
);
