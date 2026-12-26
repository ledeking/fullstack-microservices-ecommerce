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
  requestLogger,
  requireInternalToken,
  requireRole,
  validateBody,
  waitForDb,
  withTransaction,
  NotFoundError,
  ValidationError,
  RoutingKeys,
  type DomainEvent,
  type OrderCreatedPayload,
  type OrderCancelledPayload,
  type PaymentResultPayload,
  type ProductChangedPayload,
} from "@commerce/shared";
import { migrate } from "./migrate.js";

const logger = createLogger("inventory-service");
const pool = createPool("inventory_db");

const SEED_STOCK = [
  "11111111-1111-1111-1111-111111111101",
  "11111111-1111-1111-1111-111111111102",
  "11111111-1111-1111-1111-111111111103",
  "11111111-1111-1111-1111-111111111104",
  "11111111-1111-1111-1111-111111111105",
  "11111111-1111-1111-1111-111111111106",
];

const adjustSchema = z.object({
  quantity: z.number().int(),
});

async function markProcessed(eventId: string) {
  const result = await pool.query(
    "INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id",
    [eventId]
  );
  return Boolean(result.rowCount);
}

async function seed() {
  for (const productId of SEED_STOCK) {
    await pool.query(
      `INSERT INTO stock (product_id, quantity, reserved) VALUES ($1, 25, 0)
       ON CONFLICT (product_id) DO NOTHING`,
      [productId]
    );
  }
}

async function reserveForOrder(payload: OrderCreatedPayload) {
  return withTransaction(pool, async (client) => {
    const reservationIds: string[] = [];
    for (const item of payload.items) {
      const stock = await client.query(
        "SELECT quantity, reserved FROM stock WHERE product_id = $1 FOR UPDATE",
        [item.productId]
      );
      if (!stock.rowCount) {
        throw new Error(`No inventory record for product ${item.productId}`);
      }
      const available = stock.rows[0].quantity - stock.rows[0].reserved;
      if (available < item.quantity) {
        throw new Error(`Insufficient stock for ${item.name}`);
      }
      await client.query(
        "UPDATE stock SET reserved = reserved + $2, updated_at = NOW() WHERE product_id = $1",
        [item.productId, item.quantity]
      );
      const reservationId = uuid();
      await client.query(
        `INSERT INTO reservations (id, order_id, product_id, quantity, status)
         VALUES ($1, $2, $3, $4, 'held')`,
        [reservationId, payload.orderId, item.productId, item.quantity]
      );
      reservationIds.push(reservationId);
    }
    return reservationIds;
  });
}

async function releaseOrder(orderId: string) {
  await withTransaction(pool, async (client) => {
    const held = await client.query(
      "SELECT id, product_id, quantity FROM reservations WHERE order_id = $1 AND status = 'held' FOR UPDATE",
      [orderId]
    );
    for (const row of held.rows) {
      await client.query(
        "UPDATE stock SET reserved = GREATEST(reserved - $2, 0), updated_at = NOW() WHERE product_id = $1",
        [row.product_id, row.quantity]
      );
      await client.query("UPDATE reservations SET status = 'released' WHERE id = $1", [row.id]);
    }
  });
}

async function commitOrder(orderId: string) {
  await withTransaction(pool, async (client) => {
    const held = await client.query(
      "SELECT id, product_id, quantity FROM reservations WHERE order_id = $1 AND status = 'held' FOR UPDATE",
      [orderId]
    );
    for (const row of held.rows) {
      await client.query(
        `UPDATE stock
         SET quantity = quantity - $2, reserved = GREATEST(reserved - $2, 0), updated_at = NOW()
         WHERE product_id = $1`,
        [row.product_id, row.quantity]
      );
      await client.query("UPDATE reservations SET status = 'committed' WHERE id = $1", [row.id]);
    }
  });
}

async function main() {
  await waitForDb(pool);
  await migrate(pool);
  await seed();
  const broker = await connectBroker(logger);

  await broker.subscribe(
    "inventory-service",
    [
      RoutingKeys.ORDER_CREATED,
      RoutingKeys.ORDER_CANCELLED,
      RoutingKeys.ORDER_FAILED,
      RoutingKeys.PAYMENT_SUCCEEDED,
      RoutingKeys.PRODUCT_CREATED,
    ],
    async (event: DomainEvent) => {
      const firstTime = await markProcessed(event.id);
      if (!firstTime) return;

      if (event.type === RoutingKeys.PRODUCT_CREATED) {
        const payload = event.payload as ProductChangedPayload;
        await pool.query(
          `INSERT INTO stock (product_id, quantity, reserved) VALUES ($1, 0, 0)
           ON CONFLICT (product_id) DO NOTHING`,
          [payload.productId]
        );
        return;
      }

      if (event.type === RoutingKeys.ORDER_CREATED) {
        const payload = event.payload as OrderCreatedPayload;
        try {
          const reservationIds = await reserveForOrder(payload);
          await broker.publish(
            RoutingKeys.INVENTORY_RESERVED,
            { orderId: payload.orderId, reservationIds },
            event.correlationId
          );
        } catch (error) {
          await broker.publish(
            RoutingKeys.INVENTORY_RESERVATION_FAILED,
            {
              orderId: payload.orderId,
              reason: error instanceof Error ? error.message : "Reservation failed",
            },
            event.correlationId
          );
        }
        return;
      }

      if (event.type === RoutingKeys.PAYMENT_SUCCEEDED) {
        const payload = event.payload as PaymentResultPayload;
        await commitOrder(payload.orderId);
        await broker.publish(
          RoutingKeys.INVENTORY_COMMITTED,
          { orderId: payload.orderId },
          event.correlationId
        );
        return;
      }

      if (event.type === RoutingKeys.ORDER_CANCELLED || event.type === RoutingKeys.ORDER_FAILED) {
        const payload = event.payload as OrderCancelledPayload;
        await releaseOrder(payload.orderId);
        await broker.publish(
          RoutingKeys.INVENTORY_RELEASED,
          { orderId: payload.orderId },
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
  app.get("/health", healthHandler("inventory-service"));

  app.get(
    "/inventory/:productId",
    asyncHandler(async (req, res) => {
      const result = await pool.query("SELECT * FROM stock WHERE product_id = $1", [req.params.productId]);
      if (!result.rowCount) throw new NotFoundError("Inventory not found");
      const row = result.rows[0];
      res.json({
        productId: row.product_id,
        quantity: row.quantity,
        reserved: row.reserved,
        available: row.quantity - row.reserved,
        updatedAt: row.updated_at,
      });
    })
  );

  app.get(
    "/inventory",
    requireInternalToken(),
    asyncHandler(async (_req, res) => {
      const result = await pool.query("SELECT * FROM stock ORDER BY product_id");
      res.json({
        data: result.rows.map((row) => ({
          productId: row.product_id,
          quantity: row.quantity,
          reserved: row.reserved,
          available: row.quantity - row.reserved,
        })),
      });
    })
  );

  app.post(
    "/inventory/:productId/adjust",
    authenticate(true),
    requireRole("admin"),
    validateBody(adjustSchema),
    asyncHandler(async (req, res) => {
      const { quantity } = req.body;
      if (quantity === 0) throw new ValidationError("Quantity delta cannot be zero");
      const result = await pool.query(
        `INSERT INTO stock (product_id, quantity, reserved)
         VALUES ($1, GREATEST($2, 0), 0)
         ON CONFLICT (product_id)
         DO UPDATE SET quantity = GREATEST(stock.quantity + $2, stock.reserved), updated_at = NOW()
         RETURNING *`,
        [req.params.productId, quantity]
      );
      const row = result.rows[0];
      res.json({
        productId: row.product_id,
        quantity: row.quantity,
        reserved: row.reserved,
        available: row.quantity - row.reserved,
      });
    })
  );

  app.use(errorHandler(logger));
  const port = intEnv("INVENTORY_SERVICE_PORT", 3003);
  app.listen(port, () => logger.info("service.started", { port }));
}

main().catch((error) => {
  logger.error("service.boot_failed", { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
