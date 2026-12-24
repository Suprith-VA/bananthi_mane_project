import prisma from '../config/prisma.js';
import { serializeOrder } from '../utils/serializers.js';
import { sendOrderConfirmationEmail, sendCustomerOrderConfirmationEmail, sendPaidOrderFailedEmail } from '../services/emailService.js';
import { createOrder, isValidSignature, fetchPayment, ensureCaptured, toPaise } from '../services/razorpayService.js';
import { priceCart, deductStock, sendLowStockAlerts } from './orderController.js';

const ORDER_INCLUDE = {
  items: true,
  user: { select: { id: true, name: true, email: true, phone: true } },
};

// GET /api/payments/config — expose key_id (never key_secret) to the frontend
export const getPaymentConfig = (_req, res) => {
  const key = process.env.RAZORPAY_KEY_ID;
  if (!key) {
    return res.status(503).json({ message: 'Payment service is not configured' });
  }
  res.json({ key });
};

// POST /api/payments/create-order — create a Razorpay order
export const createRazorpayOrder = async (req, res) => {
  try {
    const { amount, items } = req.body;
    if (!amount || amount <= 0) {
      return res.status(400).json({ message: 'Valid amount is required' });
    }

    // Catch sold-out pieces and changed prices before the customer pays.
    // (Pages opened before this check existed send no items; /verify still checks those.)
    if (items) {
      const { problem, totalPrice } = await priceCart(items, 'Razorpay');
      if (problem) return res.status(400).json({ message: problem });
      if (toPaise(totalPrice) !== toPaise(amount)) {
        return res.status(400).json({
          message: `The price of an item in your bag has changed (new total Rs. ${totalPrice.toFixed(2)}). Please remove it and add it again.`,
        });
      }
    }

    const order = await createOrder(toPaise(amount));
    res.json({
      id: order.id,
      amount: order.amount,
      currency: order.currency,
    });
  } catch (error) {
    console.error('[Razorpay] create order error:', error);
    res.status(500).json({ message: 'Failed to create Razorpay order' });
  }
};

// POST /api/payments/verify — confirm the payment with Razorpay and create the DB order
export const verifyAndCreateOrder = async (req, res) => {
  const {
    razorpay_order_id: razorpayOrderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: signature,
    orderData,
  } = req.body;

  if (!isValidSignature(razorpayOrderId, paymentId, signature)) {
    return res.status(400).json({ message: 'Payment verification failed — invalid signature' });
  }

  let amountPaid = null; // rupees, as confirmed by Razorpay

  // Prevent duplicate orders from replayed payment callbacks
  const findExisting = (db = prisma) =>
    db.order.findFirst({ where: { razorpayPaymentId: paymentId }, include: ORDER_INCLUDE });

  // From here on the customer may have paid, so every failure tells them and alerts the shop.
  const failPaid = async (status, reason) => {
    // A second request for the same payment can see its own piece as sold out: not a failure
    const existing = await findExisting().catch(() => null);
    if (existing) return res.status(200).json(serializeOrder(existing));

    console.error(`[Razorpay] paid but not fulfilled: ${paymentId} — ${reason}`);
    sendPaidOrderFailedEmail({ paymentId, reason, amountPaid, orderData })
      .catch(err => console.error('[Razorpay → Refund alert email error]', err.message));
    return res.status(status).json({
      message: `We could not complete your order: ${reason.replace(/\.?$/, '.')} Please do not pay again. Contact us with payment ID ${paymentId} and we will sort it out or refund you.`,
    });
  };

  try {
    const existing = await findExisting();
    if (existing) return res.status(200).json(serializeOrder(existing));

    let payment;
    try {
      payment = await fetchPayment(paymentId);
    } catch (error) {
      console.error('[Razorpay] fetch payment error:', error);
      return await failPaid(502, 'Razorpay did not respond, so your payment is not confirmed yet.');
    }

    if (payment.order_id !== razorpayOrderId || !['captured', 'authorized'].includes(payment.status)) {
      return res.status(400).json({ message: 'This payment was not completed, so no order was placed.' });
    }
    if (payment.amount_refunded > 0) {
      return res.status(400).json({ message: 'This payment has been refunded, so no order was placed.' });
    }
    amountPaid = payment.amount / 100;

    const { items, shippingAddress, guestEmail, guestPhone, guestName } = orderData || {};
    if (!req.user && (!guestEmail || !guestPhone || !guestName)) {
      return await failPaid(409, 'Guest details are required for guest checkout.');
    }

    const { problem, lines, subtotal, gstAmount, shippingCharge, totalPrice } = await priceCart(items, 'Razorpay');
    if (problem) return await failPaid(409, problem);
    if (payment.currency !== 'INR' || payment.amount !== toPaise(totalPrice)) {
      return await failPaid(
        409,
        `The amount paid (${payment.currency} ${amountPaid.toFixed(2)}) does not match the order total (INR ${totalPrice.toFixed(2)}).`,
      );
    }

    try {
      await ensureCaptured(payment);
    } catch (error) {
      console.error('[Razorpay] capture error:', error);
      return await failPaid(502, 'Your payment could not be collected.');
    }

    const { order, isNew } = await prisma.$transaction(async (tx) => {
      // One payment, one order: a second request for the same payment waits here, then finds the order
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${paymentId}))`;
      const duplicate = await findExisting(tx);
      if (duplicate) return { order: duplicate, isNew: false };

      const created = await tx.order.create({
        data: {
          userId: req.user?.id || null,
          guestEmail: guestEmail?.toLowerCase().trim() || null,
          guestPhone: guestPhone?.trim() || null,
          guestName: guestName?.trim() || null,
          subtotalPrice: subtotal,
          gstAmount,
          shippingCharge,
          totalPrice,
          shippingAddress: shippingAddress || null,
          razorpayOrderId,
          razorpayPaymentId: paymentId,
          paymentMethod: 'Razorpay',
          paymentStatus: 'Paid',
          isPaid: true,
          paidAt: new Date(),
          status: 'pending',
          fulfillmentStatus: 'Processing',
          items: {
            create: lines,
          },
        },
        include: ORDER_INCLUDE,
      });

      await deductStock(tx, created.items);
      return { order: created, isNew: true };
    });
    if (!isNew) return res.status(200).json(serializeOrder(order));

    res.status(201).json(serializeOrder(order));

    // ── Email notifications (fire-and-forget) ──
    // Send order confirmation to sales team
    sendOrderConfirmationEmail(order)
      .catch(err => console.error('[Razorpay → Sales email error]', err.message));

    // Send order confirmation to customer
    sendCustomerOrderConfirmationEmail(order)
      .catch(err => console.error('[Razorpay → Customer email error]', err.message));

    sendLowStockAlerts(order)
      .catch(err => console.error('[Razorpay → Low stock email error]', err.message));
  } catch (error) {
    console.error('[Razorpay] verify error:', error);
    const soldOut = error.message?.startsWith('Insufficient stock');
    return await failPaid(soldOut ? 409 : 500, soldOut ? error.message : 'Something went wrong on our side.');
  }
};
