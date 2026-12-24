import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ATIPASH_BRAND, ATIPASH_COLLECTIONS, collectionUrl } from '../../data/atipash';
import OptimizedImage from '../common/OptimizedImage';
import './BestsellerSection.css';
import './AtipashSection.css';

/** Partner collections on the home page. Hidden while no Atipash products are live. */
export default function AtipashSection() {
  const navigate = useNavigate();
  const [products, setProducts] = useState([]);

  useEffect(() => {
    fetch('/api/products')
      .then(r => r.json())
      .then(data => setProducts(Array.isArray(data) ? data.filter(p => p.brand === ATIPASH_BRAND) : []))
      .catch(() => {});
  }, []);

  const collections = ATIPASH_COLLECTIONS
    .map(c => ({ ...c, image: products.find(p => p.category === c.category)?.image }))
    .filter(c => c.image);

  if (collections.length === 0) return null;

  return (
    <div className="bestsellers-section atipash-section">
      <h2>{ATIPASH_BRAND}</h2>
      <div className="atipash-intro">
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
      </div>
      <div className="bestseller-grid">
        {collections.map(c => {
          const open = () => navigate(collectionUrl(c.category));
          return (
            <div key={c.category} className="bestseller-card">
              <OptimizedImage
                src={c.image}
                alt={`${c.category} by ${ATIPASH_BRAND}`}
                sizes="(max-width: 600px) 100vw, (max-width: 900px) 50vw, 33vw"
                onClick={open}
              />
              <h3 onClick={open}>{c.category}</h3>
              <p>{c.subtitle}</p>
              <button className="btn" onClick={open}>View Collection</button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
