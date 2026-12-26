import dotenv from "dotenv";
import { resolve } from "node:path";
dotenv.config({ path: resolve(process.cwd(), "../../.env") });
dotenv.config();
import express from "express";
import cors from "cors";
import { v4 as uuid } from "uuid";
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
  requestLogger,
  waitForDb,
  NotFoundError,
  RoutingKeys,
  type DomainEvent,
  type InventoryReservedPayload,
  type OrderCreatedPayload,
} from "@commerce/shared";
import { migrate } from "./migrate.js";

const logger = createLogger("payment-service");
const pool = createPool("payment_db");

function mockCharge(method: string): { ok: boolean; ref?: string; reason?: string } {
  const digits = method.replace(/\D/g, "");
  if (digits.endsWith("0000")) {
    return { ok: false, reason: "Card declined by issuer" };
  }
  return { ok: true, ref: `pay_${uuid().slice(0, 8)}` };
}

async function markProcessed(eventId: string) {
  const result = await pool.query(
    "INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id",
    [eventId]
  );
  return Boolean(result.rowCount);
}

async function waitForSnapshot(orderId: string, attempts = 25) {
  for (let i = 0; i < attempts; i += 1) {
    const snapshot = await pool.query("SELECT * FROM order_snapshots WHERE order_id = $1", [orderId]);
    if (snapshot.rowCount) return snapshot.rows[0];
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return null;
}

async function main() {
  await waitForDb(pool);
  await migrate(pool);
  const broker = await connectBroker(logger);

  await broker.subscribe(
    "payment-service",
    [RoutingKeys.ORDER_CREATED, RoutingKeys.INVENTORY_RESERVED, RoutingKeys.ORDER_CANCELLED],
    async (event: DomainEvent) => {
      if (event.type === RoutingKeys.INVENTORY_RESERVED) {
        const payload = event.payload as InventoryReservedPayload;
        const order = await waitForSnapshot(payload.orderId);
        if (!order) {
          throw new Error(`Missing order snapshot for ${payload.orderId}`);
        }
      }

      const firstTime = await markProcessed(event.id);
      if (!firstTime) return;

      if (event.type === RoutingKeys.ORDER_CREATED) {
        const order = event.payload as OrderCreatedPayload & { paymentMethod?: string };
        await pool.query(
          `INSERT INTO order_snapshots (order_id, user_id, email, total_cents, currency, payment_method)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (order_id) DO NOTHING`,
          [order.orderId, order.userId, order.email, order.totalCents, order.currency, order.paymentMethod ?? "card_4242"]
        );
        return;
      }

      if (event.type === RoutingKeys.ORDER_CANCELLED) {
        await pool.query("DELETE FROM order_snapshots WHERE order_id = $1", [
          (event.payload as { orderId: string }).orderId,
        ]);
        return;
      }

      if (event.type === RoutingKeys.INVENTORY_RESERVED) {
        const payload = event.payload as InventoryReservedPayload;
        const order = await waitForSnapshot(payload.orderId);
        if (!order) {
          throw new Error(`Missing order snapshot for ${payload.orderId}`);
        }
        const paymentId = uuid();
        const method = order.payment_method as string;
        const charge = mockCharge(method);

        await pool.query(
          `INSERT INTO payments (id, order_id, amount_cents, currency, method, status, provider_ref, failure_reason)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (order_id) DO NOTHING`,
          [
            paymentId,
            order.order_id,
            order.total_cents,
            order.currency,
            method,
            charge.ok ? "succeeded" : "failed",
            charge.ref ?? null,
            charge.reason ?? null,
          ]
        );

        if (charge.ok) {
          await broker.publish(
            RoutingKeys.PAYMENT_SUCCEEDED,
            { orderId: order.order_id, paymentId, amountCents: order.total_cents },
            event.correlationId
          );
        } else {
          await broker.publish(
            RoutingKeys.PAYMENT_FAILED,
            { orderId: order.order_id, paymentId, amountCents: order.total_cents, reason: charge.reason },
            event.correlationId
          );
        }
      }
    }
  );

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(correlationMiddleware);
  app.use(requestLogger(logger));
  app.get("/health", healthHandler("payment-service"));

  app.get(
    "/payments/order/:orderId",
    authenticate(true),
    asyncHandler(async (req, res) => {
      const result = await pool.query("SELECT * FROM payments WHERE order_id = $1", [req.params.orderId]);
      if (!result.rowCount) throw new NotFoundError("Payment not found");
      const row = result.rows[0];
      res.json({
        id: row.id,
        orderId: row.order_id,
        amountCents: row.amount_cents,
        currency: row.currency,
        method: row.method,
        status: row.status,
        providerRef: row.provider_ref,
        failureReason: row.failure_reason,
        createdAt: row.created_at,
      });
    })
  );

  app.use(errorHandler(logger));
  const port = intEnv("PAYMENT_SERVICE_PORT", 3006);
  app.listen(port, () => logger.info("service.started", { port }));
}

main().catch((error) => {
  logger.error("service.boot_failed", { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
