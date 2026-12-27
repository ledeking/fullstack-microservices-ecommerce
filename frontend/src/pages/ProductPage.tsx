import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, formatMoney } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import type { Product } from "../types";

export function ProductPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { addItem } = useCart();
  const [product, setProduct] = useState<Product | null>(null);
  const [available, setAvailable] = useState<number | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!id) return;
    api<Product>(`/products/${id}`).then(setProduct).catch((err) => setMessage(err.message));
    api<{ available: number }>(`/inventory/${id}`)
      .then((stock) => setAvailable(stock.available))
      .catch(() => setAvailable(null));
  }, [id]);

  if (!product) return <div className="page">{message || "Loading product…"}</div>;

  return (
    <div className="page product-detail">
      <img src={product.imageUrl} alt={product.name} />
      <div>
        <p className="eyebrow">{product.categoryName}</p>
        <h1>{product.name}</h1>
        <p className="price">{formatMoney(product.priceCents, product.currency)}</p>
        <p>{product.description}</p>
        <p className="muted">{available === null ? "Stock unavailable" : `${available} available`}</p>
        <button
          onClick={async () => {
            if (!user) {
              navigate("/login");
              return;
            }
            try {
              await addItem(product.id, 1);
              setMessage("Added to cart");
            } catch (err) {
              setMessage(err instanceof Error ? err.message : "Could not add item");
            }
          }}
        >
          Add to cart
        </button>
        {message && <p className="muted">{message}</p>}
      </div>
    </div>
  );
}
