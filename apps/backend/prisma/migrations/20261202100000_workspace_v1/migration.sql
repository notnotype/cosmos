-- Additive migration: Workspace v1 (persistent topic workspaces, input bindings, synthesis revisions, generation requests, and interaction state).
CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "activeRunId" TEXT,
    "activeStartedAt" DATETIME,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    FOREIGN KEY ("activeRunId") REFERENCES "WorkflowRun" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "Workspace_activeRunId_idx" ON "Workspace"("activeRunId");
CREATE INDEX "Workspace_deletedAt_updatedAt_idx" ON "Workspace"("deletedAt", "updatedAt");

CREATE TABLE "WorkspaceInputBinding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "isPrimaryAnchor" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WorkspaceInputBinding_workspaceId_targetType_targetId_key" ON "WorkspaceInputBinding"("workspaceId", "targetType", "targetId");
CREATE INDEX "WorkspaceInputBinding_workspaceId_position_idx" ON "WorkspaceInputBinding"("workspaceId", "position");
CREATE INDEX "WorkspaceInputBinding_targetType_targetId_idx" ON "WorkspaceInputBinding"("targetType", "targetId");

CREATE TABLE "WorkspaceArtifactRevision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "headline" TEXT NOT NULL,
    "sectionsJson" TEXT NOT NULL,
    "inputJson" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "producer" TEXT NOT NULL,
    "producerVersion" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "usageJson" TEXT,
    "costJson" TEXT,
    "workflowRunId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WorkspaceArtifactRevision_workflowRunId_key" ON "WorkspaceArtifactRevision"("workflowRunId");
CREATE UNIQUE INDEX "WorkspaceArtifactRevision_workspaceId_revision_key" ON "WorkspaceArtifactRevision"("workspaceId", "revision");
CREATE INDEX "WorkspaceArtifactRevision_workspaceId_createdAt_idx" ON "WorkspaceArtifactRevision"("workspaceId", "createdAt");

CREATE TABLE "WorkspaceGenerationRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "workflowRunId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WorkspaceGenerationRequest_idempotencyKey_key" ON "WorkspaceGenerationRequest"("idempotencyKey");
CREATE UNIQUE INDEX "WorkspaceGenerationRequest_workflowRunId_key" ON "WorkspaceGenerationRequest"("workflowRunId");
CREATE INDEX "WorkspaceGenerationRequest_workspaceId_idx" ON "WorkspaceGenerationRequest"("workspaceId");

CREATE TABLE "WorkspaceInteractionState" (
    "workspaceId" TEXT NOT NULL PRIMARY KEY,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "stateJson" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
