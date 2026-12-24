import Razorpay from 'razorpay';
import crypto from 'crypto';

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// The library waits forever by default, which would leave a paying customer stuck
razorpay.api.rq.defaults.timeout = 10_000;

const RETRY_DELAYS_MS = [500, 1500];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const toPaise = (rupees) => Math.round(rupees * 100);

export const createOrder = (amountPaise) =>
  razorpay.orders.create({
    amount: amountPaise,
    currency: 'INR',
    receipt: `receipt_${Date.now()}`,
    payment_capture: 1,
  });

/** True when Razorpay itself issued this order + payment pair. Says nothing about the amount. */
export function isValidSignature(orderId, paymentId, signature) {
  if (![orderId, paymentId, signature].every((v) => typeof v === 'string' && v)) return false;
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest();
  const received = Buffer.from(signature, 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

/** Ask Razorpay for the payment. The customer has already paid, so retry before giving up. */
export async function fetchPayment(paymentId) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await razorpay.payments.fetch(paymentId);
    } catch (error) {
      if (attempt >= RETRY_DELAYS_MS.length) throw error;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
}

/**
 * Make sure the money is collected. Razorpay normally captures on its own, but a payment
 * can still be "authorized" for a moment, and uncaptured money goes back to the customer.
 */
export async function ensureCaptured(payment) {
  if (payment.status === 'captured') return payment;
  try {
    return await razorpay.payments.capture(payment.id, payment.amount, payment.currency);
  } catch {
    // Most likely Razorpay captured it first, so look again
    const latest = await fetchPayment(payment.id);
    if (latest.status !== 'captured') throw new Error(`Payment is ${latest.status}, not captured`);
    return latest;
  }
}
