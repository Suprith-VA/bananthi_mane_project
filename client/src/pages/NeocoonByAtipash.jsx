import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ATIPASH_BRAND, ATIPASH_COLLECTIONS, collectionUrl } from '../data/atipash';
import SEOHead from '../components/seo/SEOHead';
import OptimizedImage from '../components/common/OptimizedImage';
import ProductCard from '../components/products/ProductCard';
import './StaticPage.css';
import './Products.css';
import './NeocoonByAtipash.css';

const STORY_PHOTO_SKU = '1.0NEO012';

export default function NeocoonByAtipash() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/products')
      .then(r => r.json())
      .then(data => setProducts(Array.isArray(data) ? data.filter(p => p.brand === ATIPASH_BRAND) : []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const storyPhoto = products.find(p => p.sku === STORY_PHOTO_SKU)?.images?.[4];

  return (
    <main className="about-page page-enter">
      <SEOHead
        title={ATIPASH_BRAND}
        description="Handcrafted newborn cocoons, quilts and baby caddies in pure silk and mul cotton. Neocoon by Atipash, now at Bananthi Mane. Taxes and pan India shipping included."
        canonical="/neocoon-by-atipash"
        ogImage={storyPhoto}
      />

      <section className="about-hero">
        <div className="about-hero-inner">
          <p className="about-eyebrow">{ATIPASH_BRAND}</p>
          <h1>Celebration without Compromise</h1>
          <p className="about-hero-body">
            No more choosing between celebration and ease.<br />
            No more restless babies or anxious mothers.
          </p>
        </div>
      </section>

      <section className="atipash-story">
        {storyPhoto && (
          <OptimizedImage
            src={storyPhoto}
            alt="A Neocoon newborn cocoon in pure silk"
            className="atipash-story-photo"
            sizes="(max-width: 768px) 100vw, 480px"
          />
        )}
        <div className="atipash-story-text">
          <span className="about-section-chip">Our Story</span>
          <p>We’ve all been there!</p>
          <p>
            Struggling to dress a newborn in traditional attire, chasing festive perfection at the cost
            of their comfort. Out of that moment of guilt &amp; longing, the idea of Neocoon was born.
          </p>
          <p>
            Designed to mimic womb-like comfort, our Newborn cocoons &amp; Quilts are handcrafted with
            utmost care &amp; precision using hypoallergenic materials like Pure silk and Mul cotton.
            With our No.Junk.Promise, every detail is intentional.
          </p>
          <p>
            Founded by Shruthi Manjunath, <strong>Neocoon</strong> by Atipash is an ode to tradition,
            reimagined with the effortless practicality of our favorite <strong>Bomber Jacket</strong>.
            Years of her journey through fabrics, textures &amp; craftsmanship has always been anchored
            by the joy of creation &amp; the desire to make every piece meaningful.
          </p>
          <p>
            Join us in this journey of reimagining tradition with comfort &amp; celebrate new beginnings
            the <strong>Neocoon</strong> way!
          </p>
        </div>
      </section>

      {loading && <div className="products-loading">Loading products…</div>}

      {ATIPASH_COLLECTIONS.map(c => {
        const items = products.filter(p => p.category === c.category);
        if (items.length === 0) return null;
        return (
          <section key={c.category} className="atipash-collection">
            <h2><Link to={collectionUrl(c.category)}>{c.category}</Link></h2>
            <p>{c.subtitle}</p>
            <div className="product-grid">
              {items.map(p => <ProductCard key={p._id} product={p} />)}
            </div>
          </section>
        );
      })}
    </main>
  );
}
