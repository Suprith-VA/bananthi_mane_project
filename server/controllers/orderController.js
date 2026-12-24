import prisma from '../config/prisma.js';
import { serializeOrder } from '../utils/serializers.js';
import { isValidUUID, fulfillmentToStatus } from '../utils/helpers.js';
import { sendOrderConfirmationEmail, sendOrderStatusChangeEmail, sendLowStockAlertEmail, sendCustomerOrderConfirmationEmail, sendCustomerShippingUpdateEmail } from '../services/emailService.js';

const GST_RATE = 0.05;
const SHIPPING_PREPAID = 100;
const SHIPPING_COD = 150;

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Check a cart and price it. Only the product id, size, quantity and chosen option are
 * taken from the browser. Names, prices and stock always come from the database.
 *
 * Returns { problem } with a customer-facing message when the cart cannot be ordered,
 * otherwise { lines, subtotal, gstAmount, shippingCharge, totalPrice }.
 * `lines` are ready to be saved as order items.
 */
export async function priceCart(items, paymentMethod) {
  if (!Array.isArray(items) || items.length === 0) return { problem: 'No order items' };

  const ids = [...new Set(items.map((i) => i?.product).filter((id) => typeof id === 'string'))];
  const products = await prisma.product.findMany({
    where: { id: { in: ids }, isActive: true },
    include: { variants: true },
  });
  const byId = new Map(products.map((p) => [p.id, p]));

  const lines = [];
  const wanted = new Map(); // product + size → quantity across the whole cart
  let standard = 0;
  let inclusive = 0; // partner products whose price already covers GST and shipping

  for (const item of items) {
    const product = byId.get(item?.product);
    const variant = product?.variants.find((v) => v.unitLabel === item.unitLabel);
    if (!product || (product.variants.length > 0 && !variant)) {
      return { problem: `"${item?.name || 'An item'}" is no longer available. Please remove it from your bag.` };
    }

    const name = product.brand ? `${product.category} – ${product.name}` : product.name;
    const unitLabel = variant?.unitLabel || null;
    const quantity = item.quantity ?? item.qty ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1) {
      return { problem: `Please choose a valid quantity for "${name}".` };
    }

    if (product.optionValues.length && !product.optionValues.includes(item.optionValue)) {
      return { problem: `Please choose an option for "${name}" (${product.optionLabel}).` };
    }

    const key = `${product.id}|${unitLabel}`;
    wanted.set(key, (wanted.get(key) || 0) + quantity);
    const available = (variant || product).stockQuantity;
    if (available < wanted.get(key)) {
      return {
        problem: `Insufficient stock for "${name}${unitLabel ? ` (${unitLabel})` : ''}". Available: ${available}, requested: ${wanted.get(key)}`,
      };
    }

    const { price } = variant || product;
    if (product.priceInclusive) inclusive += price * quantity;
    else standard += price * quantity;

    lines.push({
      productId: product.id,
      name,
      unitLabel,
      price,
      quantity,
      image: product.images[0] || product.image,
      brand: product.brand || null,
      sku: product.sku,
      selectedOption: product.optionValues.length ? `${product.optionLabel}: ${item.optionValue}` : null,
    });
  }

  // GST and shipping apply only to the standard part of the cart
  standard = round2(standard);
  inclusive = round2(inclusive);
  const subtotal = round2(standard + inclusive);
  const gstAmount = round2(standard * GST_RATE);
  const shippingCharge = standard > 0 ? (paymentMethod === 'COD' ? SHIPPING_COD : SHIPPING_PREPAID) : 0;
  return { lines, subtotal, gstAmount, shippingCharge, totalPrice: round2(subtotal + gstAmount + shippingCharge) };
}

async function syncProductStock(tx, productId) {
  const agg = await tx.productVariant.aggregate({
    where: { productId },
    _sum: { stockQuantity: true },
    _count: true,
  });
  if (agg._count > 0) {
    await tx.product.update({
      where: { id: productId },
      data: { stockQuantity: agg._sum.stockQuantity ?? 0 },
    });
  }
}

// POST /api/orders — cash on delivery only. Online payments are created by /api/payments/verify.
export const createOrder = async (req, res) => {
  try {
    const {
      items,
      orderItems,
      totalPrice,
      shippingAddress,
      guestEmail,
      guestPhone,
      guestName,
    } = req.body;

    const normalizedItems = orderItems || items;
    if (!normalizedItems || normalizedItems.length === 0) {
      return res.status(400).json({ message: 'No order items' });
    }

    if (!req.user && (!guestEmail || !guestPhone || !guestName)) {
      return res.status(400).json({ message: 'Guest details are required for guest checkout' });
    }

    const { problem, lines, subtotal, gstAmount, shippingCharge, totalPrice: expectedTotal } =
      await priceCart(normalizedItems, 'COD');
    if (problem) return res.status(400).json({ message: problem });

    const submittedTotal = Math.round((totalPrice || 0) * 100) / 100;
    if (Math.abs(expectedTotal - submittedTotal) > 1) {
      return res.status(400).json({
        message: `Price mismatch — expected Rs. ${expectedTotal.toFixed(2)} but received Rs. ${submittedTotal.toFixed(2)}. Please refresh and try again.`,
      });
    }

    const order = await prisma.$transaction(async (tx) => {
      const created = await tx.order.create({
        data: {
          userId: req.user?.id || null,
          guestEmail: guestEmail?.toLowerCase().trim(),
          guestPhone: guestPhone?.trim(),
          guestName: guestName?.trim(),
          subtotalPrice: subtotal,
          gstAmount,
          shippingCharge,
          totalPrice: expectedTotal,
          shippingAddress: shippingAddress || null,
          paymentMethod: 'COD',
          paymentStatus: 'Pending',
          isPaid: false,
          status: 'pending',
          fulfillmentStatus: 'Processing',
          items: {
            create: lines,
          },
        },
        include: { items: true, user: { select: { id: true, name: true, email: true, phone: true } } },
      });

      await deductStock(tx, created.items);
      return created;
    });

    // Send order confirmation email to sales (fire-and-forget)
    sendOrderConfirmationEmail(order)
      .catch(err => console.error('[Order email error]', err.message));

    // Send order confirmation email to customer (fire-and-forget)
    sendCustomerOrderConfirmationEmail(order)
      .catch(err => console.error('[Customer order email error]', err.message));

    sendLowStockAlerts(order)
      .catch(err => console.error('[Low stock email error]', err.message));

    res.status(201).json(serializeOrder(order));
  } catch (error) {
    const code = error.message?.includes('Insufficient stock') ? 400 : 500;
    res.status(code).json({ message: error.message });
  }
};

// GET /api/orders/mine  &  GET /api/orders/myorders
export const getMyOrders = async (req, res) => {
  try {
    const orders = await prisma.order.findMany({
      where: { userId: req.user.id },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
    });

    res.json(orders.map(serializeOrder));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// GET /api/orders/:id
export const getOrderById = async (req, res) => {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: {
        items: true,
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
    });

    if (!order) return res.status(404).json({ message: 'Order not found' });

    const isOwner = order.userId && order.userId === req.user.id;
    const hasAdminRole = req.user.role === 'admin' || req.user.role === 'super-admin';
    if (!hasAdminRole && !req.user.isAdmin && !isOwner) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    res.json(serializeOrder(order));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// GET /api/orders  (admin)
export const getAllOrders = async (req, res) => {
  try {
    const orders = await prisma.order.findMany({
      include: {
        items: true,
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(orders.map(serializeOrder));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

async function restoreStock(tx, items) {
  for (const item of items) {
    if (!item.productId) continue;
    if (item.unitLabel) {
      const variant = await tx.productVariant.findFirst({
        where: { productId: item.productId, unitLabel: item.unitLabel },
      });
      if (variant) {
        await tx.productVariant.update({
          where: { id: variant.id },
          data: { stockQuantity: { increment: item.quantity } },
        });
      }
    } else {
      await tx.product.update({
        where: { id: item.productId },
        data: { stockQuantity: { increment: item.quantity } },
      });
    }
  }
  const pids = [...new Set(items.filter(i => i.productId).map(i => i.productId))];
  for (const pid of pids) {
    await syncProductStock(tx, pid);
  }
}

/**
 * Take stock for an order. The stock check is part of the UPDATE itself, so when two
 * customers buy a one-of-a-kind piece at the same moment only one order goes through.
 */
export async function deductStock(tx, items) {
  for (const item of items) {
    if (!item.productId) continue;
    const change = {
      where: { stockQuantity: { gte: item.quantity } },
      data: { stockQuantity: { decrement: item.quantity } },
    };
    let taken;
    if (item.unitLabel) {
      const variant = await tx.productVariant.findFirst({
        where: { productId: item.productId, unitLabel: item.unitLabel },
      });
      if (!variant) continue;
      taken = await tx.productVariant.updateMany({ ...change, where: { ...change.where, id: variant.id } });
    } else {
      taken = await tx.product.updateMany({ ...change, where: { ...change.where, id: item.productId } });
    }
    if (taken.count === 0) {
      throw new Error(`Insufficient stock for "${item.name}${item.unitLabel ? ` (${item.unitLabel})` : ''}".`);
    }
  }
  const pids = [...new Set(items.filter(i => i.productId).map(i => i.productId))];
  for (const pid of pids) {
    await syncProductStock(tx, pid);
  }
}

export async function sendLowStockAlerts(order) {
  for (const item of order.items) {
    if (!item.productId || !item.unitLabel || item.brand) continue; // partner stock is not ours to reorder
    const variant = await prisma.productVariant.findFirst({
      where: { productId: item.productId, unitLabel: item.unitLabel },
    });
    if (variant && variant.stockQuantity <= 5) {
      await sendLowStockAlertEmail(item.name, item.unitLabel, variant.stockQuantity);
    }
  }
}

// PUT /api/orders/:id/status  (admin — both admin + super-admin)
export const updateOrderStatus = async (req, res) => {
  try {
    const { status, fulfillmentStatus } = req.body;
    const data = {};

    if (fulfillmentStatus) data.fulfillmentStatus = fulfillmentStatus;
    if (status) data.status = status;

    if (!status && fulfillmentStatus) {
      data.status = fulfillmentToStatus(fulfillmentStatus);
    }

    const existing = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: { items: true },
    });

    if (!existing) return res.status(404).json({ message: 'Order not found' });

    const wasCancelled = existing.fulfillmentStatus === 'Cancelled';
    const becomingCancelled = fulfillmentStatus === 'Cancelled';

    // Cancelling a non-cancelled order → restore stock
    if (becomingCancelled && !wasCancelled) {
      const order = await prisma.$transaction(async (tx) => {
        await restoreStock(tx, existing.items);
        return tx.order.update({
          where: { id: req.params.id },
          data,
          include: {
            items: true,
            user: { select: { id: true, name: true, email: true, phone: true } },
          },
        });
      });
      return res.json(serializeOrder(order));
    }

    // Reactivating a cancelled order → deduct stock again
    if (wasCancelled && !becomingCancelled) {
      const order = await prisma.$transaction(async (tx) => {
        await deductStock(tx, existing.items);
        return tx.order.update({
          where: { id: req.params.id },
          data,
          include: {
            items: true,
            user: { select: { id: true, name: true, email: true, phone: true } },
          },
        });
      });
      return res.json(serializeOrder(order));
    }

    // No stock change needed for other transitions
    const order = await prisma.order.update({
      where: { id: req.params.id },
      data,
      include: {
        items: true,
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
    });

    res.json(serializeOrder(order));

    // Send status change email (fire-and-forget)
    if (fulfillmentStatus && fulfillmentStatus !== existing.fulfillmentStatus) {
      sendOrderStatusChangeEmail(order, fulfillmentStatus)
        .catch(err => console.error('[Status change email error]', err.message));
      // Send shipping update to customer
      sendCustomerShippingUpdateEmail(order, fulfillmentStatus)
        .catch(err => console.error('[Customer shipping email error]', err.message));
    }
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'Order not found' });
    }
    res.status(400).json({ message: error.message });
  }
};

// PUT /api/orders/:id/payment  (super-admin only)
export const updateOrderPayment = async (req, res) => {
  try {
    const { paymentStatus, paymentMethod, isPaid } = req.body;
    const data = {};

    if (paymentStatus) data.paymentStatus = paymentStatus;
    if (paymentMethod) data.paymentMethod = paymentMethod;
    if (typeof isPaid === 'boolean') {
      data.isPaid = isPaid;
      data.paidAt = isPaid ? new Date() : null;
    }

    const order = await prisma.order.update({
      where: { id: req.params.id },
      data,
      include: {
        items: true,
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
    });

    res.json(serializeOrder(order));
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'Order not found' });
    }
    res.status(400).json({ message: error.message });
  }
};

// DELETE /api/orders/:id  (super-admin only — cancel order + restore stock)
export const cancelOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const order = await prisma.order.findUnique({
      where: { id },
      include: {
        items: true,
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
    });

    if (!order) return res.status(404).json({ message: 'Order not found' });

    if (order.fulfillmentStatus === 'Cancelled') {
      return res.status(400).json({ message: 'Order is already cancelled' });
    }

    await prisma.$transaction(async (tx) => {
      await restoreStock(tx, order.items);
      await tx.order.update({
        where: { id },
        data: {
          fulfillmentStatus: 'Cancelled',
          status: 'cancelled',
        },
      });
    });

    // ── Cancellation email notifications (fire-and-forget) ──
    sendOrderStatusChangeEmail(order, 'Cancelled')
      .catch(err => console.error('[Cancel → Sales email error]', err.message));
    sendCustomerShippingUpdateEmail(order, 'Cancelled')
      .catch(err => console.error('[Cancel → Customer email error]', err.message));

    res.json({ message: 'Order cancelled and stock restored' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// GET /api/orders/track/:orderId
export const trackOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { email, phone } = req.query;

    if (!isValidUUID(orderId)) {
      return res.status(400).json({ message: 'Invalid order id' });
    }

    if (!email && !phone) {
      return res.status(400).json({ message: 'Email or phone is required for tracking' });
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { user: { select: { id: true, email: true, phone: true } } },
    });

    if (!order) return res.status(404).json({ message: 'Order not found' });

    const normalizedEmail = email?.toString().toLowerCase().trim();
    const normalizedPhone = phone?.toString().trim();

    const matchesGuest =
      (normalizedEmail && order.guestEmail === normalizedEmail) ||
      (normalizedPhone && order.guestPhone === normalizedPhone);

    const matchesRegistered =
      order.user &&
      ((normalizedEmail && order.user.email?.toLowerCase() === normalizedEmail) ||
        (normalizedPhone && order.user.phone === normalizedPhone));

    if (!matchesGuest && !matchesRegistered) {
      return res.status(403).json({ message: 'Tracking details do not match this order' });
    }

    res.json({
      _id: order.id,
      id: order.id,
      createdAt: order.createdAt,
      fulfillmentStatus: order.fulfillmentStatus,
      paymentStatus: order.paymentStatus,
      awbCode: order.awbCode,
      courierName: order.courierName,
      shipmentId: order.shipmentId,
      totalPrice: order.totalPrice,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// PUT /api/orders/:id/shiprocket  (super-admin only)
export const appendShiprocketData = async (req, res) => {
  try {
    const { shiprocketOrderId, shipmentId, awbCode, courierName } = req.body;

    const order = await prisma.order.update({
      where: { id: req.params.id },
      data: {
        shiprocketOrderId,
        shipmentId,
        awbCode,
        courierName,
      },
      include: {
        items: true,
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
    });

    res.json(serializeOrder(order));
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ message: 'Order not found' });
    }
    res.status(400).json({ message: error.message });
  }
};
