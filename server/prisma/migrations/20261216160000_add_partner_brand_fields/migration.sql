-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "brand" TEXT,
ADD COLUMN     "selectedOption" TEXT,
ADD COLUMN     "sku" TEXT;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "brand" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "highlight" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "infoSections" JSONB,
ADD COLUMN     "optionLabel" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "optionValues" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "priceInclusive" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sku" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "products_sku_key" ON "products"("sku");

