export const EXCHANGE = "commerce.events";

export const RoutingKeys = {
  USER_REGISTERED: "user.registered",
  PRODUCT_CREATED: "product.created",
  PRODUCT_UPDATED: "product.updated",
  PRODUCT_DELETED: "product.deleted",
  INVENTORY_RESERVED: "inventory.reserved",
  INVENTORY_RESERVATION_FAILED: "inventory.reservation_failed",
  INVENTORY_RELEASED: "inventory.released",
  INVENTORY_COMMITTED: "inventory.committed",
  ORDER_CREATED: "order.created",
  ORDER_CONFIRMED: "order.confirmed",
  ORDER_CANCELLED: "order.cancelled",
  ORDER_FAILED: "order.failed",
  PAYMENT_SUCCEEDED: "payment.succeeded",
  PAYMENT_FAILED: "payment.failed",
  CART_CHECKED_OUT: "cart.checked_out",
} as const;

export type RoutingKey = (typeof RoutingKeys)[keyof typeof RoutingKeys];

export interface DomainEvent<T = unknown> {
  id: string;
  type: RoutingKey;
  occurredAt: string;
  correlationId: string;
  payload: T;
}

export interface UserRegisteredPayload {
  userId: string;
  email: string;
  fullName: string;
}

export interface ProductChangedPayload {
  productId: string;
  sku: string;
  name: string;
  priceCents: number;
  active: boolean;
}

export interface OrderItemPayload {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
}

export interface OrderCreatedPayload {
  orderId: string;
  userId: string;
  email: string;
  items: OrderItemPayload[];
  totalCents: number;
  currency: string;
  paymentMethod?: string;
}

export interface InventoryReservedPayload {
  orderId: string;
  reservationIds: string[];
}

export interface InventoryReservationFailedPayload {
  orderId: string;
  reason: string;
}

export interface PaymentResultPayload {
  orderId: string;
  paymentId: string;
  amountCents: number;
  reason?: string;
}

export interface OrderCancelledPayload {
  orderId: string;
  userId: string;
  reason: string;
}
