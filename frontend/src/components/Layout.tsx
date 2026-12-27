import { Link, NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";

export function Layout() {
  const { user, logout } = useAuth();
  const { cart } = useCart();
  const count = cart?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;

  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand">
          Microservices Ecommerce
        </Link>
        <nav>
          <NavLink to="/">Shop</NavLink>
          {user && <NavLink to="/orders">Orders</NavLink>}
          {user && <NavLink to="/notifications">Inbox</NavLink>}
          {user?.role === "admin" && <NavLink to="/admin">Admin</NavLink>}
        </nav>
        <div className="topbar-actions">
          <NavLink to="/cart" className="cart-link">
            Cart {count > 0 ? `(${count})` : ""}
          </NavLink>
          {user ? (
            <>
              <span className="muted">{user.fullName}</span>
              <button className="ghost" onClick={logout}>
                Sign out
              </button>
            </>
          ) : (
            <NavLink to="/login">Sign in</NavLink>
          )}
        </div>
      </header>
      <main>
        <Outlet />
      </main>
      <footer className="footer">Distributed commerce demo · API gateway · event-driven checkout</footer>
    </div>
  );
}
