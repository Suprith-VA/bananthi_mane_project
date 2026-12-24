import { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';

const CartContext = createContext(null);

/* ── Storage helpers ──────────────────────────────────────────
   Guest  → localStorage key: bananthi_cart_guest
   User   → localStorage key: bananthi_cart_<userId>
   ──────────────────────────────────────────────────────────── */
function storageKey(userId) {
  return userId ? `bananthi_cart_${userId}` : 'bananthi_cart_guest';
}

function loadCart(userId) {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (raw) return JSON.parse(raw);
  } catch { /* corrupt data — start fresh */ }
  return {};
}

function saveCart(userId, cart) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(cart));
  } catch { /* quota exceeded — silent */ }
}

/*
  Cart shape:
  {
    [cartKey]: {
      productId, variantId, name, unitLabel, price, quantity, image,
      optionLabel, optionValue,   // e.g. zodiac charm (partner products)
      priceInclusive,             // price already covers GST + shipping
      maxQuantity                 // stock when added; null = no limit known
    }
  }

  cartKey = `${productId}_${variantId}` when variant exists,
            or `${productId}_base` when no variants,
            plus `_${optionValue}` when an option was chosen.
*/
function cartKey({ productId, variantId, optionValue }) {
  return `${productId}_${variantId || 'base'}${optionValue ? `_${optionValue}` : ''}`;
}

/* Returns the next cart. Never goes above the available stock: for a one-of-a-kind
   piece, adding it again with another option swaps the option instead. */
function withItemAdded(cart, item) {
  const key = cartKey(item);
  const max = item.maxQuantity ?? Infinity;
  const sameStock = ([k, i]) =>
    k !== key && i.productId === item.productId && i.variantId === (item.variantId || null);

  let next = cart;
  if (max === 1) next = Object.fromEntries(Object.entries(cart).filter((e) => !sameStock(e)));
  const inOtherLines = Object.entries(next).filter(sameStock).reduce((n, [, i]) => n + i.quantity, 0);
  const current = next[key]?.quantity ?? 0;

  return {
    ...next,
    [key]: {
      productId: item.productId,
      variantId: item.variantId || null,
      name: item.name,
      unitLabel: item.unitLabel || null,
      price: item.price,
      image: item.image || null,
      optionLabel: item.optionLabel || null,
      optionValue: item.optionValue || null,
      priceInclusive: item.priceInclusive || false,
      maxQuantity: item.maxQuantity ?? null,
      quantity: Math.max(1, Math.min(current + 1, max - inOtherLines)),
    },
  };
}

export function CartProvider({ children }) {
  const { userInfo } = useAuth();
  const userId = userInfo?._id || userInfo?.id || null;
  const prevUserRef = useRef(userId);

  const [cart, setCart] = useState(() => loadCart(userId));
  const [isOpen, setIsOpen] = useState(false);
  const [cartToast, setCartToast] = useState(null); // { name, unitLabel, image }
  const toastTimerRef = useRef(null);

  /* When auth state changes (login / logout / switch user),
     reload that identity's cart from localStorage */
  useEffect(() => {
    if (prevUserRef.current !== userId) {
      prevUserRef.current = userId;
      setCart(loadCart(userId));
    }
  }, [userId]);

  /* Persist cart to localStorage whenever it changes */
  useEffect(() => {
    saveCart(userId, cart);
  }, [cart, userId]);

  const addToCart = useCallback((item) => {
    setCart(prev => withItemAdded(prev, item));
    // Show add-to-cart toast
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setCartToast({ name: item.name, unitLabel: item.unitLabel || null, image: item.image || null });
    toastTimerRef.current = setTimeout(() => setCartToast(null), 2800);
  }, []);

  const removeOne = useCallback((key) => {
    setCart(prev => {
      const entry = prev[key];
      if (!entry) return prev;
      if (entry.quantity <= 1) {
        const { [key]: _, ...rest } = prev;
        return rest;
      }
      return { ...prev, [key]: { ...entry, quantity: entry.quantity - 1 } };
    });
  }, []);

  const removeAll = useCallback((key) => {
    setCart(prev => {
      const { [key]: _, ...rest } = prev;
      return rest;
    });
  }, []);

  const clearCart = useCallback(() => {
    setCart({});
  }, []);

  const totalItems = Object.values(cart).reduce((sum, i) => sum + i.quantity, 0);
  const totalPrice = Object.values(cart).reduce((sum, i) => sum + i.price * i.quantity, 0);

  return (
    <CartContext.Provider value={{
      cart, addToCart, removeOne, removeAll, clearCart,
      totalItems, totalPrice,
      isOpen, setIsOpen,
      cartToast, dismissCartToast: () => setCartToast(null),
    }}>
      {children}
    </CartContext.Provider>
  );
}

export const useCart = () => useContext(CartContext);
