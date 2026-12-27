export interface User {
  id: string;
  email: string;
  fullName: string;
  role: "customer" | "admin";
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  categoryId: string;
  categoryName?: string;
  imageUrl?: string;
  active: boolean;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
}

export interface CartItem {
  productId: string;
  sku: string;
  name: string;
  imageUrl?: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export interface Cart {
  items: CartItem[];
  totalCents: number;
  currency: string;
}

export interface Order {
  id: string;
  status: string;
  totalCents: number;
  currency: string;
  paymentMethod: string;
  shippingName: string;
  shippingAddress: string;
  failureReason?: string;
  createdAt: string;
  items: Array<{
    productId: string;
    sku: string;
    name: string;
    quantity: number;
    unitPriceCents: number;
  }>;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}
