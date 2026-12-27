import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, formatMoney } from "../api/client";
import type { Order } from "../types";

export function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ data: Order[] }>("/orders")
      .then((res) => setOrders(res.data))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <div className="page">
      <h1>Orders</h1>
      {error && <p className="error">{error}</p>}
      <div className="stack">
        {orders.map((order) => (
          <Link key={order.id} to={`/orders/${order.id}`} className="row-card">
            <div>
              <strong>#{order.id.slice(0, 8)}</strong>
              <p className="muted">{new Date(order.createdAt).toLocaleString()}</p>
            </div>
            <span className={`status ${order.status}`}>{order.status}</span>
            <span>{formatMoney(order.totalCents, order.currency)}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
