import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, formatMoney } from "../api/client";
import type { Category, Product } from "../types";

export function HomePage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ data: Category[] }>("/categories")
      .then((res) => setCategories(res.data))
      .catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (category) params.set("category", category);
    api<{ data: Product[] }>(`/products?${params.toString()}`)
      .then((res) => setProducts(res.data))
      .catch((err) => setError(err.message));
  }, [q, category]);

  return (
    <div className="page">
      <section className="hero">
        <p className="eyebrow">Seasonal edit</p>
        <h1>Goods with a quieter kind of presence.</h1>
        <p>Browse the catalog, reserve stock at checkout, and follow each order as services coordinate in the background.</p>
      </section>

      <div className="toolbar">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products" />
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {categories.map((item) => (
            <option key={item.id} value={item.slug}>
              {item.name}
            </option>
          ))}
        </select>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="grid">
        {products.map((product) => (
          <Link key={product.id} to={`/products/${product.id}`} className="card">
            <img src={product.imageUrl} alt={product.name} />
            <div>
              <p className="eyebrow">{product.categoryName}</p>
              <h3>{product.name}</h3>
              <p>{formatMoney(product.priceCents, product.currency)}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
