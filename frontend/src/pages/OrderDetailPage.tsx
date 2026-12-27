import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api, formatMoney } from "../api/client";
import type { Order } from "../types";

export function OrderDetailPage() {
  const { id } = useParams();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");

  async function load() {
    if (!id) return;
    const next = await api<Order>(`/orders/${id}`);
    setOrder(next);
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
    const timer = setInterval(() => {
      load().catch(() => undefined);
    }, 2000);
    return () => clearInterval(timer);
  }, [id]);

  if (!order) return <div className="page">{error || "Loading order…"}</div>;

  return (
    <div className="page narrow">
      <p className="eyebrow">Order #{order.id.slice(0, 8)}</p>
      <h1 className={`status ${order.status}`}>{order.status}</h1>
      {order.failureReason && <p className="error">{order.failureReason}</p>}
      <p>
        {order.shippingName}
        <br />
        {order.shippingAddress}
      </p>
      <div className="stack">
        {order.items.map((item) => (
          <div key={item.productId} className="row-card">
            <span>
              {item.name} × {item.quantity}
            </span>
            <span>{formatMoney(item.unitPriceCents * item.quantity)}</span>
          </div>
        ))}
      </div>
      <p>
        <strong>Total {formatMoney(order.totalCents, order.currency)}</strong>
      </p>
      {["pending", "awaiting_payment"].includes(order.status) && (
        <button
          className="ghost"
          onClick={async () => {
            const next = await api<Order>(`/orders/${order.id}/cancel`, { method: "POST" });
            setOrder(next);
          }}
        >
          Cancel order
        </button>
      )}
    </div>
  );
}
