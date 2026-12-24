// tests/api/paymentVerification.test.js
// ─────────────────────────────────────────────────────────────────────────────
// What happens after a customer pays, with a stand-in for Razorpay.
//
// Unlike the other files, this one runs the payment code inside the test so that it can
// force cases the real Razorpay cannot produce on demand (underpaid, refunded, offline…).
// It writes straight to the database, so it only runs when DATABASE_URL is a local one:
//
//   DATABASE_URL=postgresql://localhost:5432/<db> npx vitest run tests/api/paymentVerification.test.js
// ─────────────────────────────────────────────────────────────────────────────
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import crypto from "crypto";
import { createRequire } from "module";
import request from "supertest";

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

const { razorpay, emails } = vi.hoisted(() => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_standin";
  process.env.RAZORPAY_KEY_SECRET = "standin_secret";
  return {
    razorpay: {
      api: { rq: { defaults: {} } },
      orders: { create: vi.fn() },
      payments: { fetch: vi.fn(), capture: vi.fn() },
    },
    emails: { alert: vi.fn(async () => {}), confirmed: vi.fn(async () => {}) },
  };
});
vi.mock("../../server/node_modules/razorpay/dist/razorpay.js", () => ({ default: function Razorpay() { return razorpay; } }));
vi.mock("../../server/services/emailService.js", () => ({
  sendPaidOrderFailedEmail: emails.alert,
  sendOrderConfirmationEmail: emails.confirmed,
  sendCustomerOrderConfirmationEmail: vi.fn(async () => {}),
  sendLowStockAlertEmail: vi.fn(async () => {}),
  sendOrderStatusChangeEmail: vi.fn(async () => {}),
  sendCustomerShippingUpdateEmail: vi.fn(async () => {}),
}));

describe.skipIf(!isLocal)("Payment verification", () => {
  const run = `payver-${Date.now()}`;
  const guest = { guestName: "Pay Tester", guestEmail: `${run}@autotest.bananthi.local`, guestPhone: "9000000001", shippingAddress: { name: "Pay Tester" } };
  let prisma, app, oil, cocoon, hidden;
  let n = 0;

  // ── Helpers ────────────────────────────────────────────────────────────────
  const line = (p, extra = {}) => ({ product: p.id, name: p.name, unitLabel: p.variants[0].unitLabel, price: p.variants[0].price, quantity: 1, ...extra });
  const cocoonLine = (extra) => line(cocoon, { optionValue: "Leo", ...extra });

  /** A payment that Razorpay knows about. Amounts are in paise. */
  const newPayment = (amount, extra = {}) => {
    n += 1;
    const payment = { id: `pay_${run}_${n}`, order_id: `order_${run}_${n}`, amount, currency: "INR", status: "captured", amount_refunded: 0, ...extra };
    razorpay.payments.fetch.mockImplementation(async (id) => {
      if (id !== payment.id) throw { statusCode: 400 };
      return { ...payment };
    });
    return payment;
  };
  const sign = (orderId, paymentId) => crypto.createHmac("sha256", "standin_secret").update(`${orderId}|${paymentId}`).digest("hex");
  const verify = (payment, items, overrides = {}) =>
    request(app).post("/api/payments/verify").send({
      razorpay_order_id: payment.order_id,
      razorpay_payment_id: payment.id,
      razorpay_signature: sign(payment.order_id, payment.id),
      orderData: { ...guest, items, totalPrice: payment.amount / 100 },
      ...overrides,
    });
  const cod = (items, totalPrice, extra = {}) => request(app).post("/api/orders").send({ ...guest, items, totalPrice, ...extra });
  const ordersFor = (payment) => prisma.order.count({ where: { razorpayPaymentId: payment.id } });
  const orderCount = () => prisma.order.count({ where: { guestEmail: guest.guestEmail } });
  const stock = async (p) => (await prisma.productVariant.findFirst({ where: { productId: p.id } })).stockQuantity;

  const expectRefused = async (res, payment, status, message) => {
    expect(res.status).toBe(status);
    expect(res.body.message).toMatch(message);
    expect(await ordersFor(payment)).toBe(0);
    expect([await stock(oil), await stock(cocoon)]).toEqual([10, 1]);
  };
  const expectAlert = (payment, amountPaid) => {
    expect(emails.alert).toHaveBeenCalledTimes(1);
    expect(emails.alert.mock.calls[0][0]).toMatchObject({ paymentId: payment.id, amountPaid });
  };

  // ── Setup ──────────────────────────────────────────────────────────────────
  beforeAll(async () => {
    prisma = (await import("../../server/config/prisma.js")).default;
    const express = createRequire(new URL("../../server/package.json", import.meta.url))("express");
    app = express();
    app.use(express.json());
    app.use("/api/payments", (await import("../../server/routes/paymentRoutes.js")).default);
    app.use("/api/orders", (await import("../../server/routes/orderRoutes.js")).default);

    const add = (key, data, variant) =>
      prisma.product.create({
        data: { title: `${key} ${run}`, name: `${key} ${run}`, slug: `${key}-${run}`.toLowerCase(), ...data, variants: { create: variant } },
        include: { variants: true },
      });
    // Base price is lower than the size price, so falling back to it would undercharge
    oil = await add("Oil", { price: 1 }, { unitLabel: "500 ML", price: 250, stockQuantity: 10 });
    hidden = await add("Hidden", { price: 250, isActive: false }, { unitLabel: "500 ML", price: 250, stockQuantity: 10 });
    cocoon = await add(
      "Cocoon",
      { price: 5600, category: "Cocoons", brand: "Test Brand", sku: run, priceInclusive: true, optionLabel: "Charm", optionValues: ["Leo", "Virgo"] },
      { unitLabel: "0-3 Months", price: 5600, stockQuantity: 1 },
    );
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    for (const [p, stockQuantity] of [[oil, 10], [cocoon, 1]]) {
      await prisma.productVariant.updateMany({ where: { productId: p.id }, data: { stockQuantity } });
      await prisma.product.update({ where: { id: p.id }, data: { stockQuantity } });
    }
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { guestEmail: guest.guestEmail } });
    await prisma.product.deleteMany({ where: { id: { in: [oil, hidden, cocoon].filter(Boolean).map((p) => p.id) } } });
    await prisma.$disconnect();
  });

  // Rs. 250 + 5% GST + Rs. 100 prepaid shipping = Rs. 362.50
  const OIL_PAID = 36250;

  // ── Paid correctly ─────────────────────────────────────────────────────────
  it("creates a paid order when the amount matches", async () => {
    const payment = newPayment(OIL_PAID);
    const res = await verify(payment, [line(oil)]);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ isPaid: true, subtotalPrice: 250, gstAmount: 12.5, shippingCharge: 100, totalPrice: 362.5 });
    expect(res.body.paymentInfo).toMatchObject({ paymentMethod: "Razorpay", paymentStatus: "Paid" });
    expect(await stock(oil)).toBe(9);
    expect(emails.confirmed).toHaveBeenCalledTimes(1);
    expect(emails.alert).not.toHaveBeenCalled();
  });

  it("prices a mixed cart of own and all-inclusive products", async () => {
    const payment = newPayment(OIL_PAID + 560000);
    const res = await verify(payment, [line(oil), cocoonLine()]);
    expect(res.status).toBe(201);
    expect(res.body.totalPrice).toBe(5962.5);
  });

  it("saves names and prices from the database, not from the browser", async () => {
    const payment = newPayment(OIL_PAID);
    const res = await verify(payment, [line(oil, { name: "Expensive Cocoon", price: 1, image: "http://evil.example/x.png" })]);
    expect(res.status).toBe(201);
    expect(res.body.items[0]).toMatchObject({ name: oil.name, price: 250 });
    expect(res.body.items[0].image).not.toContain("evil");
  });

  // ── Paid the wrong amount ──────────────────────────────────────────────────
  it.each([
    ["Rs. 1", 100, {}],
    ["one paisa less", 559999, {}],
    ["more than the total", 560100, {}],
    ["the right number in another currency", 560000, { currency: "USD" }],
  ])("refuses a Rs. 5600 order when the customer paid %s", async (_label, amount, extra) => {
    const payment = newPayment(amount, extra);
    const res = await verify(payment, [cocoonLine()], { orderData: { ...guest, items: [cocoonLine()], totalPrice: 5600 } });
    await expectRefused(res, payment, 409, /does not match the order total/i);
    expect(res.body.message).toContain(payment.id);
    expectAlert(payment, amount / 100);
  });

  // ── Not really paid ────────────────────────────────────────────────────────
  it.each([
    ["failed", { order_id: "order_mine", status: "failed" }],
    ["only started", { order_id: "order_mine", status: "created" }],
    ["fully refunded", { order_id: "order_mine", status: "refunded", amount_refunded: OIL_PAID }],
    ["partly refunded", { order_id: "order_mine", amount_refunded: 100 }],
    ["for a different Razorpay order", { order_id: "order_other" }],
  ])("refuses a payment that is %s", async (_label, extra) => {
    const payment = newPayment(OIL_PAID, extra);
    const res = await verify({ ...payment, order_id: "order_mine" }, [line(oil)]);
    await expectRefused(res, payment, 400, /not completed|has been refunded/i);
    expect(emails.alert).not.toHaveBeenCalled();
  });

  it.each([["changed", "0".repeat(64)], ["missing", undefined], ["not text", { a: 1 }], ["too short", "abcd"]])(
    "refuses a %s signature without asking Razorpay",
    async (_label, razorpay_signature) => {
      const payment = newPayment(OIL_PAID);
      const res = await verify(payment, [line(oil)], { razorpay_signature });
      await expectRefused(res, payment, 400, /invalid signature/i);
      expect(razorpay.payments.fetch).not.toHaveBeenCalled();
    },
  );

  // ── Money authorised but not collected yet ─────────────────────────────────
  it("collects an authorised payment before creating the order", async () => {
    const payment = newPayment(OIL_PAID, { status: "authorized" });
    razorpay.payments.capture.mockResolvedValue({ ...payment, status: "captured" });
    const res = await verify(payment, [line(oil)]);
    expect(res.status).toBe(201);
    expect(razorpay.payments.capture).toHaveBeenCalledWith(payment.id, OIL_PAID, "INR");
  });

  it("accepts the payment when Razorpay collected it first", async () => {
    const payment = newPayment(OIL_PAID, { status: "authorized" });
    razorpay.payments.capture.mockImplementation(async () => {
      payment.status = "captured";
      throw { statusCode: 400, error: { description: "This payment has already been captured" } };
    });
    expect((await verify(payment, [line(oil)])).status).toBe(201);
  });

  it("creates no order when the money cannot be collected", async () => {
    const payment = newPayment(OIL_PAID, { status: "authorized" });
    razorpay.payments.capture.mockRejectedValue({ statusCode: 500 });
    await expectRefused(await verify(payment, [line(oil)]), payment, 502, /could not be collected/i);
    expectAlert(payment, 362.5);
  });

  it("never collects an authorised payment of the wrong amount", async () => {
    const payment = newPayment(100, { status: "authorized" });
    await expectRefused(await verify(payment, [line(oil)]), payment, 409, /does not match/i);
    expect(razorpay.payments.capture).not.toHaveBeenCalled();
  });

  // ── Razorpay not answering ─────────────────────────────────────────────────
  it("retries when Razorpay fails for a moment", async () => {
    const payment = newPayment(OIL_PAID);
    razorpay.payments.fetch.mockRejectedValueOnce(new Error("timeout")).mockRejectedValueOnce(new Error("timeout"));
    expect((await verify(payment, [line(oil)])).status).toBe(201);
    expect(razorpay.payments.fetch).toHaveBeenCalledTimes(3);
  });

  it("creates no order, and alerts the shop, when Razorpay stays down", async () => {
    const payment = newPayment(OIL_PAID);
    razorpay.payments.fetch.mockRejectedValue(new Error("timeout"));
    const res = await verify(payment, [line(oil)]);
    await expectRefused(res, payment, 502, /do not pay again/i);
    expectAlert(payment, null);
  });

  // ── Paid, but the order cannot be completed ────────────────────────────────
  it.each([
    ["nothing in the cart", { ...guest, items: [] }, /no order items/i],
    ["no order details at all", undefined, /guest details/i],
    ["no contact details", "noGuest", /guest details/i],
    ["no charm chosen", "noCharm", /choose an option/i],
  ])("tells the customer and the shop when there is %s", async (_label, orderData, message) => {
    const payment = newPayment(560000);
    const data = { noGuest: { items: [cocoonLine()] }, noCharm: { ...guest, items: [line(cocoon)] } }[orderData] ?? orderData;
    const res = await verify(payment, [], { orderData: data });
    await expectRefused(res, payment, 409, message);
    expectAlert(payment, 5600);
  });

  // ── Same moment ────────────────────────────────────────────────────────────
  it("makes one order when the same payment is sent many times at once", async () => {
    const payment = newPayment(560000);
    const results = await Promise.all(Array.from({ length: 8 }, () => verify(payment, [cocoonLine()])));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body._id)).size).toBe(1);
    expect(await ordersFor(payment)).toBe(1);
    expect(await stock(cocoon)).toBe(0);
    expect(emails.confirmed).toHaveBeenCalledTimes(1);
    expect(emails.alert).not.toHaveBeenCalled();
  });

  it("sells the last piece to one of two customers who both paid", async () => {
    const a = newPayment(560000);
    const b = newPayment(560000);
    razorpay.payments.fetch.mockImplementation(async (id) => (id === a.id ? a : b));
    const results = await Promise.all([verify(a, [cocoonLine()]), verify(b, [cocoonLine({ optionValue: "Virgo" })])]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await ordersFor(a)) + (await ordersFor(b))).toBe(1);
    expect(await stock(cocoon)).toBe(0);
    expectAlert(results[0].status === 409 ? a : b, 5600);
  });

  // ── Before paying ──────────────────────────────────────────────────────────
  describe("create-order", () => {
    const create = (amount, items) => request(app).post("/api/payments/create-order").send({ amount, items });

    it("asks Razorpay for exactly the order total", async () => {
      razorpay.orders.create.mockResolvedValue({ id: "order_1", amount: OIL_PAID, currency: "INR" });
      expect((await create(362.5, [line(oil)])).status).toBe(200);
      expect(razorpay.orders.create.mock.calls[0][0]).toMatchObject({ amount: OIL_PAID, currency: "INR" });
    });

    it("stops before payment when the browser's total is not the real one", async () => {
      const { status, body } = await create(1, [line(oil, { price: 1 })]);
      expect(status).toBe(400);
      expect(body.message).toMatch(/has changed.*362\.50/i);
      expect(razorpay.orders.create).not.toHaveBeenCalled();
    });
  });

  // ── Cash on delivery: Rs. 250 + 5% GST + Rs. 150 = Rs. 412.50 ──────────────
  describe("cash on delivery", () => {
    it("ignores a browser that says the order is already paid", async () => {
      for (const paymentMethod of ["COD", "Razorpay"]) {
        const res = await cod([line(oil)], 412.5, { paymentInfo: { paymentMethod, paymentStatus: "Paid", razorpayOrderId: "order_fake" } });
        expect(res.status).toBe(201);
        expect(res.body.isPaid).toBe(false);
        expect(res.body.paymentInfo).toMatchObject({ paymentMethod: "COD", paymentStatus: "Pending" });
        expect(res.body.paymentInfo.razorpayOrderId ?? null).toBeNull();
      }
    });

    it.each([
      ["a product that does not exist", () => [{ name: "Cocoon", price: 1, quantity: 1 }], 151.05, /no longer available/i],
      ["a product taken off the shop", () => [line(hidden)], 412.5, /no longer available/i],
      ["a size that does not exist", () => [line(oil, { unitLabel: "1 ML" })], 151.05, /no longer available/i],
      ["no size when one is needed", () => [line(oil, { unitLabel: null })], 151.05, /no longer available/i],
      ["a negative quantity", () => [line(oil, { quantity: 3 }), line(oil, { quantity: -2 })], 412.5, /valid quantity/i],
      ["zero", () => [line(oil, { quantity: 0 })], 0, /valid quantity/i],
      ["half an item", () => [line(oil, { quantity: 0.5 })], 281.25, /valid quantity/i],
      ["a quantity sent as text", () => [line(oil, { quantity: "1" })], 412.5, /valid quantity/i],
      ["the last piece twice on two lines", () => [cocoonLine(), cocoonLine({ optionValue: "Virgo" })], 11200, /insufficient stock/i],
      ["a total that is too low", () => [line(oil)], 1, /price mismatch/i],
    ])("refuses %s", async (_label, items, total, message) => {
      const before = await orderCount();
      const res = await cod(items(), total);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(message);
      expect(await orderCount()).toBe(before);
    });
  });
});
