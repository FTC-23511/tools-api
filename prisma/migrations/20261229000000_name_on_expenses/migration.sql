-- What was bought, for spending on something that isn't a library part. goBILDA
-- and REV screws are listed on the Screws page only, so they have no part to name.
ALTER TABLE "ExpenseEntry" ADD COLUMN "name" TEXT;
