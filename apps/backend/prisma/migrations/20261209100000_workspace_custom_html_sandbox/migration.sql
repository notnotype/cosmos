ALTER TABLE "WorkspaceArtifactRevision" ADD COLUMN "renderMode" TEXT NOT NULL DEFAULT 'report';
ALTER TABLE "WorkspaceArtifactRevision" ADD COLUMN "customPayloadJson" TEXT;
ALTER TABLE "WorkspaceArtifactRevision" ADD COLUMN "htmlEntrySha256" TEXT;
