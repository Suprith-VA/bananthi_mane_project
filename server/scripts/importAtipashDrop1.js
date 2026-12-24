/**
 * Add the Neocoon by Atipash products to the database in DATABASE_URL.
 *
 *   node scripts/importAtipashDrop1.js             → show what would change
 *   node scripts/importAtipashDrop1.js --apply     → write it
 *   --image-base=/uploads/atipash                  → use local photos instead of Cloudinary
 *
 * Products are matched by SKU, so it is safe to run again: text, price and photos are
 * refreshed, but stock and active/inactive are never touched on existing products.
 */
import 'dotenv/config';
import prisma from '../config/prisma.js';
import { BRAND, PRODUCTS } from '../data/atipashDrop1.js';

const apply = process.argv.includes('--apply');
const imageBase =
  process.argv.find((a) => a.startsWith('--image-base='))?.split('=')[1] ||
  `https://res.cloudinary.com/${process.env.CLOUDINARY_CLOUD_NAME}/image/upload/bananthi-mane/atipash`;

async function main() {
  console.log(`Database: ${new URL(process.env.DATABASE_URL).hostname}`);
  console.log(`Photos:   ${imageBase}\n`);

  const now = Date.now();
  for (const [i, p] of PRODUCTS.entries()) {
    const existing = await prisma.product.findUnique({ where: { sku: p.sku }, include: { variants: true } });
    console.log(`${existing ? 'update' : 'create'}  ${p.sku}  ${p.category} – ${p.title}  ₹${p.price}`);
    if (!apply) continue;

    const images = p.photos.map((f) => `${imageBase}/${f}`);
    const data = {
      title: p.title,
      name: p.title,
      slug: p.slug,
      category: p.category,
      price: p.price,
      description: p.description,
      images,
      image: images[0],
      brand: BRAND,
      priceInclusive: true,
      highlight: p.highlight,
      optionLabel: p.optionLabel,
      optionValues: p.optionValues,
      infoSections: p.infoSections,
    };

    if (existing) {
      await prisma.product.update({ where: { id: existing.id }, data });
      await prisma.productVariant.updateMany({
        where: { productId: existing.id, unitLabel: p.size },
        data: { price: p.price },
      });
    } else {
      await prisma.product.create({
        data: {
          ...data,
          sku: p.sku,
          stockQuantity: 1,
          createdAt: new Date(now - i * 1000), // newest first on the site = stock sheet order
          variants: { create: [{ unitLabel: p.size, price: p.price, stockQuantity: 1 }] },
        },
      });
    }
  }
  console.log(apply ? `\nDone: ${PRODUCTS.length} products.` : '\nDry run. Add --apply to write.');
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
