/**
 * Upload the web-sized Atipash photos to Cloudinary.
 *
 *   node scripts/uploadAtipashImages.js            → list what would be uploaded
 *   node scripts/uploadAtipashImages.js --apply    → upload
 *
 * Photos are read from server/uploads/atipash (not in git). Each one gets a fixed
 * public ID, so running this again replaces photos instead of duplicating them.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v2 as cloudinary } from 'cloudinary';
import { PRODUCTS } from '../data/atipashDrop1.js';

const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../uploads/atipash');
const photos = [...new Set(PRODUCTS.flatMap((p) => p.photos))];
const missing = photos.filter((f) => !fs.existsSync(path.join(SOURCE, f)));
if (missing.length) {
  console.error(`Missing ${missing.length} photo(s) in ${SOURCE}:\n  ${missing.join('\n  ')}`);
  process.exit(1);
}

console.log(`Cloudinary account: ${process.env.CLOUDINARY_CLOUD_NAME}`);
console.log(`${photos.length} photos → bananthi-mane/atipash/`);
if (!process.argv.includes('--apply')) {
  console.log('Dry run. Add --apply to upload.');
  process.exit(0);
}

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const AT_ONCE = 8;
let done = 0;
for (let i = 0; i < photos.length; i += AT_ONCE) {
  await Promise.all(photos.slice(i, i + AT_ONCE).map(async (file) => {
    const { secure_url: url } = await cloudinary.uploader.upload(path.join(SOURCE, file), {
      public_id: `bananthi-mane/atipash/${file.replace(/\.jpg$/, '')}`,
      overwrite: true,
      invalidate: true,
    });
    console.log(`${++done}/${photos.length}  ${url}`);
  }));
}
