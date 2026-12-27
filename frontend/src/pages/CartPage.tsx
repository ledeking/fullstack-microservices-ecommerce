import { Link } from "react-router-dom";
import { formatMoney } from "../api/client";
import { useCart } from "../context/CartContext";

export function CartPage() {
  const { cart, updateItem, removeItem } = useCart();

  if (!cart) return <div className="page">Loading cart…</div>;

  return (
    <div className="page">
      <h1>Cart</h1>
      {!cart.items.length && <p>Your cart is empty.</p>}
      <div className="stack">
        {cart.items.map((item) => (
          <div key={item.productId} className="row-card">
            <div>
              <strong>{item.name}</strong>
              <p className="muted">{formatMoney(item.unitPriceCents)}</p>
            </div>
            <input
              type="number"
              min={1}
              value={item.quantity}
              onChange={(e) => updateItem(item.productId, Number(e.target.value))}
            />
            <span>{formatMoney(item.lineTotalCents)}</span>
            <button className="ghost" onClick={() => removeItem(item.productId)}>
              Remove
            </button>
          </div>
        ))}
      </div>
      {cart.items.length > 0 && (
        <div className="checkout-bar">
          <strong>Total {formatMoney(cart.totalCents, cart.currency)}</strong>
          <Link className="button" to="/checkout">
            Checkout
          </Link>
        </div>
      )}
    </div>
  );
}
