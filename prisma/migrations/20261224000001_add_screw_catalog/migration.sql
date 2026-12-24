-- CreateTable
CREATE TABLE "ScrewEntry" (
    "id" TEXT NOT NULL,
    "thread" TEXT,
    "threadPitchMm" DECIMAL(4,2),
    "headType" TEXT,
    "lengthMm" DECIMAL(8,2),
    "material" TEXT,
    "finish" TEXT,
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "productUrl" TEXT,
    "quantity" INTEGER,
    "orderQuantity" INTEGER NOT NULL DEFAULT 1,
    "packSize" INTEGER,
    "quantityDoubts" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "confirmedByUser" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "teamId" TEXT NOT NULL,
    "receiptId" TEXT,
    "lineItemId" TEXT,

    CONSTRAINT "ScrewEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ScrewEntry_lineItemId_key" ON "ScrewEntry"("lineItemId");

-- CreateIndex
CREATE INDEX "ScrewEntry_teamId_thread_lengthMm_idx" ON "ScrewEntry"("teamId", "thread", "lengthMm");

-- CreateIndex
CREATE INDEX "ScrewEntry_receiptId_idx" ON "ScrewEntry"("receiptId");

-- AddForeignKey
ALTER TABLE "ScrewEntry" ADD CONSTRAINT "ScrewEntry_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScrewEntry" ADD CONSTRAINT "ScrewEntry_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "Receipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScrewEntry" ADD CONSTRAINT "ScrewEntry_lineItemId_fkey" FOREIGN KEY ("lineItemId") REFERENCES "ReceiptLineItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Supabase exposes public tables through its Data API. RLS with no policies
-- denies that entirely; Prisma connects as a role that bypasses it (SETUP.md 2.5).
ALTER TABLE "ScrewEntry" ENABLE ROW LEVEL SECURITY;
