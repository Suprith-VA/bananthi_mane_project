// tests/api/partner.test.js
// Partner-brand products: all-inclusive prices, required options, one-of-a-kind stock.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { get, post, put, del, superAdminToken, uniqueEmail, withGst } from "./setup.js";

const SIZE = "0-3 Months";
let token;
let partner;
let standard;
const productIds = [];
const orderIds = [];

const newProduct = async (overrides) => {
  const { status, body } = await post(
    "/api/products",
    {
      title: `Partner Test ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      image: "/images/test.png",
      category: "General",
      ...overrides,
    },
    token,
  );
  expect(status).toBe(201);
  productIds.push(body._id);
  return body;
};

const line = (p, extra = {}) => ({
  product: p._id,
  name: p.name,
  unitLabel: p.variants[0].unitLabel,
  price: p.variants[0].price,
  quantity: 1,
  ...extra,
});

const order = async (items, totalPrice) => {
  const res = await post("/api/orders", {
    items,
    totalPrice,
    shippingAddress: { name: "Tester", address: "1 Test St", city: "Bengaluru", state: "KA", pincode: "560001", phone: "9000000001" },
    guestName: "Auto Tester",
    guestEmail: uniqueEmail("partner"),
    guestPhone: "9000000001",
  });
  if (res.status === 201) orderIds.push(res.body._id);
  return res;
};

const setStock = (p, stockQuantity) =>
  put(`/api/products/${p._id}`, { variants: [{ unitLabel: SIZE, price: p.variants[0].price, stockQuantity }] }, token);

beforeAll(async () => {
  token = await superAdminToken();
  partner = await newProduct({
    brand: "Test Brand",
    sku: `TST-${Date.now()}`,
    priceInclusive: true,
    highlight: "Only one exists",
    optionLabel: "Zodiac Charm",
    optionValues: ["Leo", "Virgo"],
    infoSections: [{ title: "Care", content: "Dry Clean Only" }],
    variants: [{ unitLabel: SIZE, price: 5600, stockQuantity: 1 }],
  });
  standard = await newProduct({ variants: [{ unitLabel: "500 ML", price: 350, stockQuantity: 50 }] });
});

afterAll(async () => {
  for (const id of orderIds) await del(`/api/orders/${id}`, token);
  for (const id of productIds) await del(`/api/products/${id}`, token);
});

describe("Partner products", () => {
  it("returns the partner fields", async () => {
    const { body } = await get(`/api/products/${partner.slug}`);
    expect(body).toMatchObject({
      brand: "Test Brand",
      priceInclusive: true,
      highlight: "Only one exists",
      optionLabel: "Zodiac Charm",
      optionValues: ["Leo", "Virgo"],
      infoSections: [{ title: "Care", content: "Dry Clean Only" }],
    });
  });

  it("lists own products before partner products", async () => {
    const { body } = await get("/api/products");
    const firstPartner = body.findIndex((p) => p.brand);
    expect(firstPartner).toBeGreaterThan(0);
    expect(body.slice(firstPartner).every((p) => p.brand)).toBe(true);
  });

  it("keeps the product URL when a save does not change the title", async () => {
    const custom = await newProduct({ slug: `custom-${Date.now()}`, price: 100 });
    const { body } = await put(`/api/products/${custom._id}`, { title: custom.title, description: "Edited" }, token);
    expect(body.description).toBe("Edited");
    expect(body.slug).toBe(custom.slug);
  });

  it("rejects an order without the required option, or with an unknown one", async () => {
    for (const extra of [{}, { optionValue: "Ophiuchus" }]) {
      const { status, body } = await order([line(partner, extra)], 5600);
      expect(status).toBe(400);
      expect(body.message).toMatch(/choose an option/i);
    }
  });

  it("rejects a total that adds GST and shipping on top of an inclusive price", async () => {
    const { status, body } = await order([line(partner, { optionValue: "Leo" })], withGst(5600));
    expect(status).toBe(400);
    expect(body.message).toMatch(/price mismatch/i);
  });

  it("charges GST and shipping only on the standard part of a mixed cart", async () => {
    const { status, body } = await order(
      [line(partner, { optionValue: "Leo" }), line(standard)],
      5600 + withGst(350),
    );
    expect(status).toBe(201);
    expect(body).toMatchObject({ subtotalPrice: 5950, gstAmount: 17.5, shippingCharge: 150, totalPrice: 6117.5 });
    await del(`/api/orders/${body._id}`, token);
  });

  it("sells to only one of several customers ordering at the same moment", async () => {
    await setStock(partner, 1);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => order([line(partner, { optionValue: "Virgo" })], 5600)),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 400 && /insufficient stock/i.test(r.body.message))).toHaveLength(5);

    const won = results.find((r) => r.status === 201).body;
    expect(won).toMatchObject({ gstAmount: 0, shippingCharge: 0, totalPrice: 5600 });
    expect(won.items[0]).toMatchObject({ brand: "Test Brand", sku: partner.sku, selectedOption: "Zodiac Charm: Virgo" });

    const { body } = await get(`/api/products/${partner._id}`);
    expect(body.stockQuantity).toBe(0);
  });

  it("stops a sold-out piece before payment", async () => {
    await setStock(partner, 0);
    const { status, body } = await post("/api/payments/create-order", {
      amount: 5600,
      items: [line(partner, { optionValue: "Leo" })],
    });
    expect(status).toBe(400);
    expect(body.message).toMatch(/insufficient stock/i);
  });
});
