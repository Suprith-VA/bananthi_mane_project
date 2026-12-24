-- Every order is charged shipping, so drop the old "free above ₹999" promise from product pages.
UPDATE "products"
SET "shippingReturns" = replace(
  "shippingReturns",
  'Free shipping on orders above ₹999.',
  'Shipping is ₹100 for prepaid orders and ₹150 for cash on delivery (pan India).'
)
WHERE "shippingReturns" LIKE '%Free shipping on orders above ₹999.%';
