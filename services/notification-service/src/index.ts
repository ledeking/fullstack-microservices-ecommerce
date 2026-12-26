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
  RoutingKeys,
  type DomainEvent,
  type OrderCancelledPayload,
  type OrderCreatedPayload,
  type UserRegisteredPayload,
} from "@commerce/shared";
import { migrate } from "./migrate.js";

const logger = createLogger("notification-service");
const pool = createPool("notification_db");

async function markProcessed(eventId: string) {
  const result = await pool.query(
    "INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id",
    [eventId]
  );
  return Boolean(result.rowCount);
}

async function notify(input: {
  userId?: string;
  email?: string;
  title: string;
  body: string;
  eventType: string;
}) {
  await pool.query(
    `INSERT INTO notifications (id, user_id, email, title, body, event_type)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [uuid(), input.userId ?? null, input.email ?? null, input.title, input.body, input.eventType]
  );
  logger.info("notification.sent", { title: input.title, email: input.email, userId: input.userId });
}

async function main() {
  await waitForDb(pool);
  await migrate(pool);
  const broker = await connectBroker(logger);

  await broker.subscribe(
    "notification-service",
    [
      RoutingKeys.USER_REGISTERED,
      RoutingKeys.ORDER_CREATED,
      RoutingKeys.ORDER_CONFIRMED,
      RoutingKeys.ORDER_CANCELLED,
      RoutingKeys.ORDER_FAILED,
      RoutingKeys.PAYMENT_FAILED,
    ],
    async (event: DomainEvent) => {
      const firstTime = await markProcessed(event.id);
      if (!firstTime) return;

      if (event.type === RoutingKeys.USER_REGISTERED) {
        const payload = event.payload as UserRegisteredPayload;
        await notify({
          userId: payload.userId,
          email: payload.email,
          title: "Welcome to the store",
          body: `Hi ${payload.fullName}, your account is ready.`,
          eventType: event.type,
        });
        return;
      }

      if (event.type === RoutingKeys.ORDER_CREATED) {
        const payload = event.payload as OrderCreatedPayload;
        await notify({
          userId: payload.userId,
          email: payload.email,
          title: "Order received",
          body: `We received order ${payload.orderId.slice(0, 8)} and are reserving stock.`,
          eventType: event.type,
        });
        return;
      }

      if (event.type === RoutingKeys.ORDER_CONFIRMED) {
        const payload = event.payload as { orderId: string; userId: string };
        await notify({
          userId: payload.userId,
          title: "Order confirmed",
          body: `Order ${payload.orderId.slice(0, 8)} is confirmed and paid.`,
          eventType: event.type,
        });
        return;
      }

      if (event.type === RoutingKeys.ORDER_CANCELLED || event.type === RoutingKeys.ORDER_FAILED) {
        const payload = event.payload as OrderCancelledPayload;
        await notify({
          userId: payload.userId,
          title: "Order update",
          body: `Order ${payload.orderId.slice(0, 8)} was ${event.type === RoutingKeys.ORDER_FAILED ? "unable to complete" : "cancelled"}: ${payload.reason}`,
          eventType: event.type,
        });
      }
    }
  );

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(correlationMiddleware);
  app.use(requestLogger(logger));
  app.get("/health", healthHandler("notification-service"));

  app.get(
    "/notifications",
    authenticate(true),
    asyncHandler(async (req, res) => {
      const result = await pool.query(
        "SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50",
        [req.user!.id]
      );
      res.json({
        data: result.rows.map((row) => ({
          id: row.id,
          title: row.title,
          body: row.body,
          read: row.read,
          eventType: row.event_type,
          createdAt: row.created_at,
        })),
      });
    })
  );

  app.patch(
    "/notifications/:id/read",
    authenticate(true),
    asyncHandler(async (req, res) => {
      await pool.query("UPDATE notifications SET read = TRUE WHERE id = $1 AND user_id = $2", [
        req.params.id,
        req.user!.id,
      ]);
      res.status(204).send();
    })
  );

  app.use(errorHandler(logger));
  const port = intEnv("NOTIFICATION_SERVICE_PORT", 3007);
  app.listen(port, () => logger.info("service.started", { port }));
}

main().catch((error) => {
  logger.error("service.boot_failed", { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
