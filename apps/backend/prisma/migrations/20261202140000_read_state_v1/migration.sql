-- AlterTable
ALTER TABLE "SavedView" ADD COLUMN "readStatus" TEXT;

-- CreateTable
CREATE TABLE "StoryReadState" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "storyId" TEXT NOT NULL,
    "lastSeenRevisionId" TEXT NOT NULL,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "StoryReadState_storyId_key" ON "StoryReadState"("storyId");

-- CreateIndex
CREATE INDEX "StoryReadState_lastSeenRevisionId_idx" ON "StoryReadState"("lastSeenRevisionId");
