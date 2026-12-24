// Neocoon by Atipash — Drop 1, December 2026 (10 cocoons, 8 quilts, 8 caddies).
// Text is copied from the brand's stock sheet. Every piece is one of a kind: stock is 1.

export const BRAND = 'Neocoon by Atipash';

const ZODIAC_SIGNS = [
  'Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
  'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces',
];

const INFO_SECTIONS = [
  {
    title: 'Delivery with Care',
    content:
      'Orders are processed & delivered in 5-7 business days across India.\n\nRelax and prepare for your festivities. Your package will arrive in time, lovingly wrapped and ready!',
  },
  { title: 'All Inclusive Pricing', content: 'Taxes & pan India Shipping covered' },
  { title: 'Preserve the Luxury', content: 'Dry Clean Only' },
  {
    title: 'Return & Refund Policy',
    content:
      'Owing to the bespoke & fragile nature of our products, returns and exchanges cannot be accommodated.',
  },
];

const festive = (intro) => `${intro}

Pure Silk Outer
Mul Cotton Lining
100% Cotton Filler
No. Junk. Promise

Because your little one deserves to be festive ready without tears.

Got a specific Color or Size in mind? Let's chat! We love bringing your custom ideas to life.`;

const CADDY_DESCRIPTION = `Who said Baby essentials belong in muted muslin?

Our Limited edition pouches bring Joyful color & unmistakable Personality to your everyday parenting routine.

Keep your little one's favorite bedtime essentials like Snuggle toys, Pacifiers, Storybooks & everything you need to tuck them in as you kiss them Goodnight, right within reach.

Pure Silk Patchwork Outer
100% Cotton Lining
100% Cotton Filler
No. Junk. Promise`;

const COLLECTIONS = [
  {
    category: 'The Cocoon Collective',
    slugPrefix: 'cocoon',
    price: 5600,
    size: '0-3 Months',
    photos: 5,
    zodiacCharm: true,
    items: [
      ['1.0NEO024', 'For the Dandelion', 'Whimsical, Resilient, happily carried wherever the Breeze goes'],
      ['1.0NEO023', 'For the little Tide', 'Rhythmic, Gentle, always moving with natural Grace'],
      ['1.0NEO021', 'For the Berry Patch', 'Sweet, Vibrant, bursting with lively Energy'],
      ['1.0NEO017', 'For the Sprinkle', 'Bright, Festive & bringing instant Joy wherever they go'],
      ['1.0NEO012', 'For the social Butterfly', 'Outgoing, Expressive & loves babbling with anyone and everyone'],
      ['1.0NEO011', 'For the Golden Spirited', 'Exceptionally calm, Harmonious & bringing a sense of Peace'],
      ['1.0NEO016', 'For the little Mischief', 'Cheeky, Curious & always up to something Cute'],
      ['1.0NEO020', 'For the Doodlebug', 'Quirky, Imaginative & wonderfully Creative'],
      ['1.0NEO001', 'For the Bold one', 'High Spirited, Joyous & Fearless'],
      ['1.0NEO018', 'For the Sweet Pea', 'Tender, Sunny & effortlessly Lovable'],
    ],
  },
  {
    category: 'The Kanmani Quilt',
    slugPrefix: 'kanmani-quilt',
    price: 3600,
    size: '0-2 Years',
    photos: 4,
    zodiacCharm: true,
    items: [
      ['1.0QUI001', 'For the Wild Honey', 'Sweet, Golden & Untamed'],
      ['1.0QUI002', 'For the Neon Comet', 'Zippy, Fearless & leaving a trail of Joy everywhere they go'],
      ['1.0QUI003', 'For the Flamingo', 'Bright, Playful & standing out with effortless Charm'],
      ['1.0QUI004', 'For the little Poet', 'Soulful, Observant & full of rhythmic Wonder'],
      ['1.0QUI005', 'For the Pearl', 'Rare, Luminous & holding a Radiant charm'],
      ['1.0QUI006', 'For the Forest Sprite', 'Enchanting, Quick-footed & full of natural Wonder'],
      ['1.0QUI007', 'For the Disco Kid', 'Groovy, Expressive & ready to dance through every moment'],
      ['1.0QUI008', 'For the Fireside', 'Cozy, Serene, radiating pure Comfort & Warmth'],
    ],
  },
  {
    category: 'The Kanmani Caddy',
    slugPrefix: 'kanmani-caddy',
    price: 1200,
    size: 'One Size',
    photos: 4,
    zodiacCharm: false,
    items: ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'].map((n, i) => [
      `1.0CAD00${i + 1}`, `Edition ${n}`, null,
    ]),
  },
];

const toSlug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** "1.0NEO024" → "neo024", the folder that holds this product's photos. */
export const photoFolder = (sku) => sku.replace('1.0', '').toLowerCase();

export const PRODUCTS = COLLECTIONS.flatMap((c) =>
  c.items.map(([sku, title, intro]) => ({
    sku,
    title,
    slug: `${c.slugPrefix}-${toSlug(title)}`,
    category: c.category,
    price: c.price,
    size: c.size,
    description: intro ? festive(intro) : CADDY_DESCRIPTION,
    highlight: 'A singular creation. Only one exists',
    optionLabel: c.zodiacCharm ? 'Complimentary Zodiac Bag Charm' : '',
    optionValues: c.zodiacCharm ? ZODIAC_SIGNS : [],
    infoSections: INFO_SECTIONS,
    photos: [
      ...Array.from({ length: c.photos }, (_, i) => `${photoFolder(sku)}/${i + 1}.jpg`),
      ...(c.zodiacCharm ? ['zodiac-charms.jpg'] : []),
    ],
  })),
);
