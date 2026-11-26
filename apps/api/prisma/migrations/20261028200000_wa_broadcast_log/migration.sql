-- CreateTable
CREATE TABLE "wa_broadcast_jobs" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "delayMinSec" INTEGER NOT NULL,
    "delayMaxSec" INTEGER NOT NULL,
    "hasImage" BOOLEAN NOT NULL DEFAULT false,
    "hasButton" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "wa_broadcast_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wa_broadcast_sends" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "preview" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_broadcast_sends_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "wa_broadcast_jobs_startedAt_idx" ON "wa_broadcast_jobs"("startedAt");

-- CreateIndex
CREATE INDEX "wa_broadcast_sends_to_status_idx" ON "wa_broadcast_sends"("to", "status");

-- CreateIndex
CREATE INDEX "wa_broadcast_sends_jobId_idx" ON "wa_broadcast_sends"("jobId");

-- CreateIndex
CREATE INDEX "wa_broadcast_sends_createdAt_idx" ON "wa_broadcast_sends"("createdAt");

-- AddForeignKey
ALTER TABLE "wa_broadcast_sends" ADD CONSTRAINT "wa_broadcast_sends_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "wa_broadcast_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
