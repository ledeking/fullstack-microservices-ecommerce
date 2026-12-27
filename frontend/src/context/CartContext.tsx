import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../api/client";
import type { Cart } from "../types";
import { useAuth } from "./AuthContext";

interface CartState {
  cart: Cart | null;
  refresh: () => Promise<void>;
  addItem: (productId: string, quantity?: number) => Promise<void>;
  updateItem: (productId: string, quantity: number) => Promise<void>;
  removeItem: (productId: string) => Promise<void>;
}

const CartContext = createContext<CartState | undefined>(undefined);

export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [cart, setCart] = useState<Cart | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setCart(null);
      return;
    }
    const next = await api<Cart>("/cart");
    setCart(next);
  }, [user]);

  useEffect(() => {
    refresh().catch(() => setCart(null));
  }, [refresh]);

  const value = useMemo<CartState>(
    () => ({
      cart,
      refresh,
      async addItem(productId, quantity = 1) {
        const next = await api<Cart>("/cart/items", {
          method: "POST",
          body: JSON.stringify({ productId, quantity }),
        });
        setCart(next);
      },
      async updateItem(productId, quantity) {
        const next = await api<Cart>(`/cart/items/${productId}`, {
          method: "PATCH",
          body: JSON.stringify({ quantity }),
        });
        setCart(next);
      },
      async removeItem(productId) {
        const next = await api<Cart>(`/cart/items/${productId}`, { method: "DELETE" });
        setCart(next);
      },
    }),
    [cart, refresh]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
