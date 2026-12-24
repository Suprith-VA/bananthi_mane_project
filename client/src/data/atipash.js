// Neocoon by Atipash collections. `category` must match Product.category in the database.
export const ATIPASH_BRAND = 'Neocoon by Atipash';

export const ATIPASH_COLLECTIONS = [
  { category: 'The Cocoon Collective', subtitle: 'Newborn Ethnic. Simplified. Redefined' },
  { category: 'The Kanmani Quilt', subtitle: 'Newborn Ethnic. Simplified. Redefined' },
  { category: 'The Kanmani Caddy', subtitle: 'Baby Essentials. Simplified. Redefined' },
];

export const collectionUrl = (category) => `/products?category=${encodeURIComponent(category)}`;
