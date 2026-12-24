-- CreateTable
CREATE TABLE "BeltEntry" (
    "id" TEXT NOT NULL,
    "pitchMm" INTEGER,
    "profile" TEXT,
    "lengthMm" DECIMAL(8,2),
    "widthMm" DECIMAL(6,2),
    "teeth" INTEGER,
    "openEnded" BOOLEAN NOT NULL DEFAULT false,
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

    CONSTRAINT "BeltEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BeltEntry_lineItemId_key" ON "BeltEntry"("lineItemId");

-- CreateIndex
CREATE INDEX "BeltEntry_teamId_pitchMm_lengthMm_idx" ON "BeltEntry"("teamId", "pitchMm", "lengthMm");

-- CreateIndex
CREATE INDEX "BeltEntry_receiptId_idx" ON "BeltEntry"("receiptId");

-- AddForeignKey
ALTER TABLE "BeltEntry" ADD CONSTRAINT "BeltEntry_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BeltEntry" ADD CONSTRAINT "BeltEntry_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "Receipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BeltEntry" ADD CONSTRAINT "BeltEntry_lineItemId_fkey" FOREIGN KEY ("lineItemId") REFERENCES "ReceiptLineItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Supabase exposes public tables through its Data API. RLS with no policies
-- denies that entirely; Prisma connects as a role that bypasses it (SETUP.md 2.5).
ALTER TABLE "BeltEntry" ENABLE ROW LEVEL SECURITY;
