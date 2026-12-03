-- DropLegacyIngestJobs
DELETE FROM "Job" WHERE "kind" = 'source-ingest';

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

CREATE TABLE "new_Job" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workflowRunId" TEXT,
    "workflowKernelRevision" INTEGER,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "payloadJson" TEXT,
    "resultJson" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "leaseOwner" TEXT,
    "leaseToken" TEXT,
    "leaseExpiresAt" DATETIME,
    "dispatchAuthorizedAt" DATETIME,
    "nextAttemptAt" DATETIME,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Job_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Job" ("attempts", "createdAt", "dispatchAuthorizedAt", "errorCode", "errorMessage", "id", "idempotencyKey", "kind", "leaseExpiresAt", "leaseOwner", "leaseToken", "maxAttempts", "nextAttemptAt", "payloadJson", "resultJson", "status", "updatedAt", "workflowKernelRevision", "workflowRunId")
SELECT "attempts", "createdAt", "dispatchAuthorizedAt", "errorCode", "errorMessage", "id", "idempotencyKey", "kind", "leaseExpiresAt", "leaseOwner", "leaseToken", "maxAttempts", "nextAttemptAt", "payloadJson", "resultJson", "status", "updatedAt", "workflowKernelRevision", "workflowRunId" FROM "Job";
DROP TABLE "Job";
ALTER TABLE "new_Job" RENAME TO "Job";
CREATE UNIQUE INDEX "Job_idempotencyKey_key" ON "Job"("idempotencyKey");
CREATE INDEX "Job_status_nextAttemptAt_idx" ON "Job"("status", "nextAttemptAt");
CREATE INDEX "Job_workflowRunId_status_idx" ON "Job"("workflowRunId", "status");
CREATE INDEX "Job_workflowRunId_workflowKernelRevision_idx" ON "Job"("workflowRunId", "workflowKernelRevision");

CREATE TABLE "new_DomainEvent" (
    "sequence" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "payloadJson" TEXT NOT NULL,
    "occurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "aggregateType" TEXT,
    "aggregateId" TEXT,
    "workflowRunId" TEXT,
    "idempotencyKey" TEXT,
    CONSTRAINT "DomainEvent_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_DomainEvent" ("aggregateId", "aggregateType", "eventId", "idempotencyKey", "occurredAt", "payloadJson", "sequence", "type", "version", "workflowRunId")
SELECT "aggregateId", "aggregateType", "eventId", "idempotencyKey", "occurredAt", "payloadJson", "sequence", "type", "version", "workflowRunId" FROM "DomainEvent";
DROP TABLE "DomainEvent";
ALTER TABLE "new_DomainEvent" RENAME TO "DomainEvent";
CREATE UNIQUE INDEX "DomainEvent_eventId_key" ON "DomainEvent"("eventId");
CREATE INDEX "DomainEvent_occurredAt_idx" ON "DomainEvent"("occurredAt");
CREATE INDEX "DomainEvent_workflowRunId_occurredAt_idx" ON "DomainEvent"("workflowRunId", "occurredAt");
CREATE UNIQUE INDEX "DomainEvent_workflowRunId_idempotencyKey_key" ON "DomainEvent"("workflowRunId", "idempotencyKey");

CREATE TABLE "new_Observation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceInstanceId" TEXT NOT NULL,
    "workflowRunId" TEXT,
    "ingestCommandId" TEXT,
    "ingestResultJson" TEXT,
    "entryId" TEXT,
    "externalId" TEXT,
    "externalKey" TEXT NOT NULL,
    "externalRevision" TEXT NOT NULL DEFAULT '0',
    "eventKind" TEXT NOT NULL DEFAULT 'create',
    "sourceLocatorJson" TEXT NOT NULL,
    "discoveryContextJson" TEXT,
    "webUrl" TEXT,
    "payloadBlobKey" TEXT,
    "contentSourceBlobKey" TEXT,
    "title" TEXT,
    "contentText" TEXT,
    "contentFingerprint" TEXT,
    "contentKind" TEXT NOT NULL DEFAULT 'article',
    "publisherJson" TEXT,
    "metricsJson" TEXT,
    "publishedAtJson" TEXT,
    "updatedAtJson" TEXT,
    "sourcePublishedAt" DATETIME,
    "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Observation_sourceInstanceId_fkey" FOREIGN KEY ("sourceInstanceId") REFERENCES "SourceInstance" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Observation_workflowRunId_fkey" FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Observation_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "Entry" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Observation" ("capturedAt", "contentFingerprint", "contentKind", "contentSourceBlobKey", "contentText", "discoveryContextJson", "entryId", "eventKind", "externalId", "externalKey", "externalRevision", "id", "ingestCommandId", "ingestResultJson", "metricsJson", "payloadBlobKey", "publishedAtJson", "publisherJson", "sourceInstanceId", "sourceLocatorJson", "sourcePublishedAt", "title", "updatedAtJson", "webUrl", "workflowRunId")
SELECT "capturedAt", "contentFingerprint", "contentKind", "contentSourceBlobKey", "contentText", "discoveryContextJson", "entryId", "eventKind", "externalId", "externalKey", "externalRevision", "id", "ingestCommandId", "ingestResultJson", "metricsJson", "payloadBlobKey", "publishedAtJson", "publisherJson", "sourceInstanceId", "sourceLocatorJson", "sourcePublishedAt", "title", "updatedAtJson", "webUrl", "workflowRunId" FROM "Observation";
DROP TABLE "Observation";
ALTER TABLE "new_Observation" RENAME TO "Observation";
CREATE UNIQUE INDEX "Observation_ingestCommandId_key" ON "Observation"("ingestCommandId");
CREATE INDEX "Observation_sourceInstanceId_externalKey_capturedAt_idx" ON "Observation"("sourceInstanceId", "externalKey", "capturedAt");
CREATE INDEX "Observation_workflowRunId_capturedAt_idx" ON "Observation"("workflowRunId", "capturedAt");

-- DropTables
DROP TABLE "Step";
DROP TABLE "Run";

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
