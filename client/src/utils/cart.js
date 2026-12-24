/* Helpers shared by every "Add to Bag" button and by the cart / checkout pages. */

export const GST_RATE = 0.05;
export const SHIPPING_PREPAID = 100;
export const SHIPPING_COD = 150;

/** The one sentence about shipping charges, used wherever the site explains them. */
export const SHIPPING_TEXT = `Shipping is ₹${SHIPPING_PREPAID} for prepaid orders and ₹${SHIPPING_COD} for cash on delivery (pan India).`;

const round2 = (n) => Math.round(n * 100) / 100;

/** True when the customer has to pick a size or an option before adding to the bag. */
export function needsChoice(product) {
  return product.variants?.length > 1 || product.optionValues?.length > 0;
}

/** Name used in the bag, orders and emails. "Edition I" alone would not say what it is. */
export function displayName(product) {
  const name = product.name || product.title;
  return product.brand ? `${product.category} – ${name}` : name;
}

export function buildCartItem(product, variant, optionValue = null) {
  return {
    productId: product._id || product.id,
    variantId: variant?._id || variant?.id || null,
    name: displayName(product),
    unitLabel: variant?.unitLabel || null,
    price: variant?.price ?? product.price,
    image: product.images?.[0] || product.image || '/images/main.png',
    optionLabel: optionValue ? product.optionLabel : null,
    optionValue,
    priceInclusive: product.priceInclusive || false,
    maxQuantity: variant?.stockQuantity ?? product.stockQuantity ?? null,
  };
}

/**
 * Must match computeTotals() on the server.
 * Items marked priceInclusive already cover GST and shipping.
 */
export function getTotals(items, paymentMethod) {
  const sum = (list) => list.reduce((total, i) => total + i.price * i.quantity, 0);
  const standard = round2(sum(items.filter((i) => !i.priceInclusive)));
  const inclusive = round2(sum(items.filter((i) => i.priceInclusive)));
  const gst = round2(standard * GST_RATE);
  const shipping = standard > 0 ? (paymentMethod === 'COD' ? SHIPPING_COD : SHIPPING_PREPAID) : 0;
  return {
    subtotal: round2(standard + inclusive),
    gst,
    shipping,
    total: round2(standard + inclusive + gst + shipping),
    hasStandard: standard > 0,
    hasInclusive: inclusive > 0,
  };
}
