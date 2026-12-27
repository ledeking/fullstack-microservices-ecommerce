import { FormEvent, useEffect, useState } from "react";
import { api, formatMoney } from "../api/client";
import type { Category, Order, Product } from "../types";

export function AdminPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({
    sku: "",
    name: "",
    description: "",
    priceCents: 2500,
    categoryId: "",
    imageUrl: "https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=800",
  });

  async function load() {
    const [productRes, categoryRes, orderRes] = await Promise.all([
      api<{ data: Product[] }>("/products?includeInactive=true"),
      api<{ data: Category[] }>("/categories"),
      api<{ data: Order[] }>("/orders?all=true"),
    ]);
    setProducts(productRes.data);
    setCategories(categoryRes.data);
    setOrders(orderRes.data);
    if (!form.categoryId && categoryRes.data[0]) {
      setForm((current) => ({ ...current, categoryId: categoryRes.data[0].id }));
    }
  }

  useEffect(() => {
    load().catch((err) => setMessage(err.message));
  }, []);

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    await api("/products", { method: "POST", body: JSON.stringify({ ...form, active: true, currency: "USD" }) });
    setMessage("Product created");
    await load();
  }

  return (
    <div className="page">
      <h1>Admin</h1>
      {message && <p className="muted">{message}</p>}

      <section className="panel">
        <h2>New product</h2>
        <form className="admin-form" onSubmit={onCreate}>
          <input placeholder="SKU" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} required />
          <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <input
            placeholder="Description"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            required
          />
          <input
            type="number"
            value={form.priceCents}
            onChange={(e) => setForm({ ...form, priceCents: Number(e.target.value) })}
          />
          <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <button>Create</button>
        </form>
      </section>

      <section className="panel">
        <h2>Catalog</h2>
        <div className="stack">
          {products.map((product) => (
            <div key={product.id} className="row-card">
              <div>
                <strong>{product.name}</strong>
                <p className="muted">
                  {product.sku} · {formatMoney(product.priceCents)} · {product.active ? "active" : "inactive"}
                </p>
              </div>
              <button
                className="ghost"
                onClick={async () => {
                  await api(`/inventory/${product.id}/adjust`, {
                    method: "POST",
                    body: JSON.stringify({ quantity: 5 }),
                  });
                  setMessage(`Added 5 units to ${product.name}`);
                }}
              >
                +5 stock
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Orders</h2>
        <div className="stack">
          {orders.map((order) => (
            <div key={order.id} className="row-card">
              <span>#{order.id.slice(0, 8)}</span>
              <span className={`status ${order.status}`}>{order.status}</span>
              <span>{formatMoney(order.totalCents)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
