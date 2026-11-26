-- CreateTable
CREATE TABLE "wa_messages" (
    "id" TEXT NOT NULL,
    "waId" TEXT,
    "direction" TEXT NOT NULL,
    "contact" TEXT NOT NULL,
    "contactName" TEXT,
    "fromNumber" TEXT,
    "toNumber" TEXT,
    "type" TEXT NOT NULL DEFAULT 'text',
    "body" TEXT,
    "status" TEXT,
    "raw" JSONB NOT NULL DEFAULT '{}',
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wa_messages_waId_key" ON "wa_messages"("waId");

-- CreateIndex
CREATE INDEX "wa_messages_contact_timestamp_idx" ON "wa_messages"("contact", "timestamp");
