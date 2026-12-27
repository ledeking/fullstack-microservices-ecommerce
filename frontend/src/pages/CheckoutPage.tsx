import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, formatMoney } from "../api/client";
import { useCart } from "../context/CartContext";
import type { Order } from "../types";

export function CheckoutPage() {
  const { cart, refresh } = useCart();
  const navigate = useNavigate();
  const [shippingName, setShippingName] = useState("");
  const [shippingAddress, setShippingAddress] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("4242424242424242");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const order = await api<Order>("/checkout", {
        method: "POST",
        body: JSON.stringify({ shippingName, shippingAddress, paymentMethod }),
      });
      await refresh();
      navigate(`/orders/${order.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page narrow">
      <h1>Checkout</h1>
      <p className="muted">Total due {formatMoney(cart?.totalCents ?? 0)}</p>
      <form className="stack" onSubmit={onSubmit}>
        <label>
          Full name
          <input value={shippingName} onChange={(e) => setShippingName(e.target.value)} required />
        </label>
        <label>
          Shipping address
          <textarea value={shippingAddress} onChange={(e) => setShippingAddress(e.target.value)} required />
        </label>
        <label>
          Card number
          <input value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} required />
        </label>
        <p className="muted">Use a card ending in 0000 to simulate a declined payment.</p>
        {error && <p className="error">{error}</p>}
        <button disabled={submitting}>{submitting ? "Placing order…" : "Place order"}</button>
      </form>
    </div>
  );
}
