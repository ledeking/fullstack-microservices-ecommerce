import dotenv from "dotenv";
import { resolve } from "node:path";
dotenv.config({ path: resolve(process.cwd(), "../../.env") });
dotenv.config();
import express from "express";
import cors from "cors";
import { v4 as uuid } from "uuid";
import { z } from "zod";
import {
  asyncHandler,
  authenticate,
  connectBroker,
  correlationMiddleware,
  createLogger,
  createPool,
  errorHandler,
  healthHandler,
  intEnv,
  optionalEnv,
  requestLogger,
  requireRole,
  serviceFetch,
  validateBody,
  waitForDb,
  NotFoundError,
  ValidationError,
  ForbiddenError,
  RoutingKeys,
  type DomainEvent,
  type InventoryReservationFailedPayload,
  type InventoryReservedPayload,
  type PaymentResultPayload,
} from "@commerce/shared";
import { migrate } from "./migrate.js";

const logger = createLogger("order-service");
const pool = createPool("order_db");
const cartUrl = optionalEnv("CART_SERVICE_URL", "http://localhost:3004");
const internalToken = optionalEnv("INTERNAL_SERVICE_TOKEN", "internal-dev-token");

const checkoutSchema = z.object({
  paymentMethod: z.string().min(4),
  shippingName: z.string().min(2),
  shippingAddress: z.string().min(8),
});

interface CartResponse {
  items: Array<{
    productId: string;
    sku: string;
    name: string;
    quantity: number;
    unitPriceCents: number;
    active: boolean;
  }>;
  totalCents: number;
  currency: string;
}

function mapOrder(row: Record<string, unknown>, items: Record<string, unknown>[] = []) {
  return {
    id: row.id,
    userId: row.user_id,
    email: row.email,
    status: row.status,
    totalCents: row.total_cents,
    currency: row.currency,
    paymentMethod: row.payment_method,
    shippingName: row.shipping_name,
    shippingAddress: row.shipping_address,
    failureReason: row.failure_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    items: items.map((item) => ({
      id: item.id,
      productId: item.product_id,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unitPriceCents: item.unit_price_cents,
    })),
  };
}

async function getOrder(orderId: string) {
  const order = await pool.query("SELECT * FROM orders WHERE id = $1", [orderId]);
  if (!order.rowCount) return null;
  const items = await pool.query("SELECT * FROM order_items WHERE order_id = $1", [orderId]);
  return mapOrder(order.rows[0], items.rows);
}

async function markProcessed(eventId: string) {
  const result = await pool.query(
    "INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id",
    [eventId]
  );
  return Boolean(result.rowCount);
}

async function updateStatus(orderId: string, status: string, failureReason?: string) {
  await pool.query(
    `UPDATE orders SET status = $2, failure_reason = COALESCE($3, failure_reason), updated_at = NOW()
     WHERE id = $1`,
    [orderId, status, failureReason ?? null]
  );
}

async function main() {
  await waitForDb(pool);
  await migrate(pool);
  const broker = await connectBroker(logger);

  await broker.subscribe(
    "order-service",
    [
      RoutingKeys.INVENTORY_RESERVED,
      RoutingKeys.INVENTORY_RESERVATION_FAILED,
      RoutingKeys.PAYMENT_SUCCEEDED,
      RoutingKeys.PAYMENT_FAILED,
    ],
    async (event: DomainEvent) => {
      const firstTime = await markProcessed(event.id);
      if (!firstTime) return;

      if (event.type === RoutingKeys.INVENTORY_RESERVED) {
        const payload = event.payload as InventoryReservedPayload;
        await updateStatus(payload.orderId, "awaiting_payment");
        return;
      }

      if (event.type === RoutingKeys.INVENTORY_RESERVATION_FAILED) {
        const payload = event.payload as InventoryReservationFailedPayload;
        const order = await getOrder(payload.orderId);
        if (!order) return;
        await updateStatus(payload.orderId, "failed", payload.reason);
        await broker.publish(
          RoutingKeys.ORDER_FAILED,
          { orderId: payload.orderId, userId: order.userId, reason: payload.reason },
          event.correlationId
        );
        return;
      }

      if (event.type === RoutingKeys.PAYMENT_SUCCEEDED) {
        const payload = event.payload as PaymentResultPayload;
        const order = await getOrder(payload.orderId);
        if (!order) return;
        await updateStatus(payload.orderId, "confirmed");
        await broker.publish(
          RoutingKeys.ORDER_CONFIRMED,
          { orderId: payload.orderId, userId: order.userId, totalCents: order.totalCents },
          event.correlationId
        );
        return;
      }

      if (event.type === RoutingKeys.PAYMENT_FAILED) {
        const payload = event.payload as PaymentResultPayload;
        const order = await getOrder(payload.orderId);
        if (!order) return;
        await updateStatus(payload.orderId, "cancelled", payload.reason ?? "Payment failed");
        await broker.publish(
          RoutingKeys.ORDER_CANCELLED,
          { orderId: payload.orderId, userId: order.userId, reason: payload.reason ?? "Payment failed" },
          event.correlationId
        );
      }
    }
  );

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(correlationMiddleware);
  app.use(requestLogger(logger));
  app.get("/health", healthHandler("order-service"));

  app.post(
    "/checkout",
    authenticate(true),
    validateBody(checkoutSchema),
    asyncHandler(async (req, res) => {
      const cart = await serviceFetch<CartResponse>(
        { baseUrl: cartUrl, internalToken },
        `/internal/cart/${req.user!.id}`,
        { correlationId: req.correlationId }
      );

      if (!cart.items.length) throw new ValidationError("Cart is empty");
      if (cart.items.some((item) => !item.active)) {
        throw new ValidationError("Cart contains unavailable products");
      }

      const orderId = uuid();
      await pool.query(
        `INSERT INTO orders (id, user_id, email, status, total_cents, currency, payment_method, shipping_name, shipping_address)
         VALUES ($1,$2,$3,'pending',$4,$5,$6,$7,$8)`,
        [
          orderId,
          req.user!.id,
          req.user!.email,
          cart.totalCents,
          cart.currency,
          req.body.paymentMethod,
          req.body.shippingName,
          req.body.shippingAddress,
        ]
      );

      for (const item of cart.items) {
        await pool.query(
          `INSERT INTO order_items (id, order_id, product_id, sku, name, quantity, unit_price_cents)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [uuid(), orderId, item.productId, item.sku, item.name, item.quantity, item.unitPriceCents]
        );
      }

      await serviceFetch(
        { baseUrl: cartUrl, internalToken },
        `/internal/cart/${req.user!.id}`,
        { method: "DELETE", correlationId: req.correlationId }
      );

      await broker.publish(
        RoutingKeys.ORDER_CREATED,
        {
          orderId,
          userId: req.user!.id,
          email: req.user!.email,
          items: cart.items.map((item) => ({
            productId: item.productId,
            sku: item.sku,
            name: item.name,
            quantity: item.quantity,
            unitPriceCents: item.unitPriceCents,
          })),
          totalCents: cart.totalCents,
          currency: cart.currency,
          paymentMethod: req.body.paymentMethod,
        },
        req.correlationId
      );

      res.status(201).json(await getOrder(orderId));
    })
  );

  app.get(
    "/orders",
    authenticate(true),
    asyncHandler(async (req, res) => {
      const isAdmin = req.user!.role === "admin" && req.query.all === "true";
      const result = isAdmin
        ? await pool.query("SELECT * FROM orders ORDER BY created_at DESC")
        : await pool.query("SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC", [req.user!.id]);

      const data = [];
      for (const row of result.rows) {
        const items = await pool.query("SELECT * FROM order_items WHERE order_id = $1", [row.id]);
        data.push(mapOrder(row, items.rows));
      }
      res.json({ data });
    })
  );

  app.get(
    "/orders/:id",
    authenticate(true),
    asyncHandler(async (req, res) => {
      const order = await getOrder(req.params.id);
      if (!order) throw new NotFoundError("Order not found");
      if (order.userId !== req.user!.id && req.user!.role !== "admin") {
        throw new ForbiddenError();
      }
      res.json(order);
    })
  );

  app.post(
    "/orders/:id/cancel",
    authenticate(true),
    asyncHandler(async (req, res) => {
      const order = await getOrder(req.params.id);
      if (!order) throw new NotFoundError("Order not found");
      if (order.userId !== req.user!.id && req.user!.role !== "admin") {
        throw new ForbiddenError();
      }
      if (!["pending", "awaiting_payment"].includes(order.status)) {
        throw new ValidationError("Only pending orders can be cancelled");
      }
      await updateStatus(order.id, "cancelled", "Cancelled by user");
      await broker.publish(
        RoutingKeys.ORDER_CANCELLED,
        { orderId: order.id, userId: order.userId, reason: "Cancelled by user" },
        req.correlationId
      );
      res.json(await getOrder(order.id));
    })
  );

  app.get(
    "/admin/orders",
    authenticate(true),
    requireRole("admin"),
    asyncHandler(async (_req, res) => {
      const result = await pool.query("SELECT * FROM orders ORDER BY created_at DESC");
      res.json({ data: result.rows.map((row) => mapOrder(row)) });
    })
  );

  app.use(errorHandler(logger));
  const port = intEnv("ORDER_SERVICE_PORT", 3005);
  app.listen(port, () => logger.info("service.started", { port }));
}

main().catch((error) => {
  logger.error("service.boot_failed", { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
