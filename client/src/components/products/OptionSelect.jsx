import './OptionSelect.css';

/** Dropdown for a product's required choice, e.g. the zodiac bag charm. */
export default function OptionSelect({ product, value, onChange, error }) {
  if (!product.optionValues?.length) return null;
  return (
    <div className="option-select">
      <label className="option-select-label" htmlFor="product-option">{product.optionLabel}</label>
      <select
        id="product-option"
        className={error ? 'has-error' : ''}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Choose one</option>
        {product.optionValues.map((v) => (
          <option key={v} value={v}>{v}</option>
        ))}
      </select>
      {error && <p className="option-select-error" role="alert">Please choose one before adding to your bag.</p>}
    </div>
  );
}
