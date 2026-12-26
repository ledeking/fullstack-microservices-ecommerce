import dotenv from "dotenv";
import { resolve } from "node:path";
dotenv.config({ path: resolve(process.cwd(), "../../.env") });
dotenv.config();
import express from "express";
import cors from "cors";
import { z } from "zod";
import {
  asyncHandler,
  authenticate,
  correlationMiddleware,
  createLogger,
  createPool,
  errorHandler,
  healthHandler,
  intEnv,
  optionalEnv,
  requestLogger,
  requireInternalToken,
  serviceFetch,
  validateBody,
  waitForDb,
  NotFoundError,
  ValidationError,
} from "@commerce/shared";
import { migrate } from "./migrate.js";

const logger = createLogger("cart-service");
const pool = createPool("cart_db");
const catalogUrl = optionalEnv("CATALOG_SERVICE_URL", "http://localhost:3002");

const itemSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.number().int().positive(),
});

const updateSchema = z.object({
  quantity: z.number().int().positive(),
});

interface CatalogProduct {
  id: string;
  sku: string;
  name: string;
  priceCents: number;
  currency: string;
  imageUrl?: string;
  active: boolean;
}

async function ensureCart(userId: string) {
  await pool.query(
    `INSERT INTO carts (user_id) VALUES ($1)
     ON CONFLICT (user_id) DO UPDATE SET updated_at = NOW()`,
    [userId]
  );
}

async function loadCart(userId: string) {
  await ensureCart(userId);
  const items = await pool.query(
    "SELECT product_id, quantity FROM cart_items WHERE user_id = $1 ORDER BY product_id",
    [userId]
  );

  const detailed = [];
  for (const item of items.rows) {
    try {
      const product = await serviceFetch<CatalogProduct>(
        { baseUrl: catalogUrl },
        `/products/${item.product_id}`
      );
      detailed.push({
        productId: product.id,
        sku: product.sku,
        name: product.name,
        imageUrl: product.imageUrl,
        unitPriceCents: product.priceCents,
        currency: product.currency,
        quantity: item.quantity,
        lineTotalCents: product.priceCents * item.quantity,
        active: product.active,
      });
    } catch {
      detailed.push({
        productId: item.product_id,
        sku: "UNKNOWN",
        name: "Unavailable product",
        quantity: item.quantity,
        unitPriceCents: 0,
        currency: "USD",
        lineTotalCents: 0,
        active: false,
      });
    }
  }

  const totalCents = detailed.reduce((sum, item) => sum + item.lineTotalCents, 0);
  return { userId, items: detailed, totalCents, currency: "USD" };
}

async function main() {
  await waitForDb(pool);
  await migrate(pool);

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(correlationMiddleware);
  app.use(requestLogger(logger));
  app.get("/health", healthHandler("cart-service"));

  app.get(
    "/cart",
    authenticate(true),
    asyncHandler(async (req, res) => {
      res.json(await loadCart(req.user!.id));
    })
  );

  app.get(
    "/internal/cart/:userId",
    requireInternalToken(),
    asyncHandler(async (req, res) => {
      res.json(await loadCart(req.params.userId));
    })
  );

  app.post(
    "/cart/items",
    authenticate(true),
    validateBody(itemSchema),
    asyncHandler(async (req, res) => {
      const { productId, quantity } = req.body;
      const product = await serviceFetch<CatalogProduct>({ baseUrl: catalogUrl }, `/products/${productId}`);
      if (!product.active) throw new ValidationError("Product is not available");

      await ensureCart(req.user!.id);
      await pool.query(
        `INSERT INTO cart_items (user_id, product_id, quantity)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, product_id)
         DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
        [req.user!.id, productId, quantity]
      );
      res.status(201).json(await loadCart(req.user!.id));
    })
  );

  app.patch(
    "/cart/items/:productId",
    authenticate(true),
    validateBody(updateSchema),
    asyncHandler(async (req, res) => {
      const result = await pool.query(
        "UPDATE cart_items SET quantity = $3 WHERE user_id = $1 AND product_id = $2",
        [req.user!.id, req.params.productId, req.body.quantity]
      );
      if (!result.rowCount) throw new NotFoundError("Cart item not found");
      res.json(await loadCart(req.user!.id));
    })
  );

  app.delete(
    "/cart/items/:productId",
    authenticate(true),
    asyncHandler(async (req, res) => {
      await pool.query("DELETE FROM cart_items WHERE user_id = $1 AND product_id = $2", [
        req.user!.id,
        req.params.productId,
      ]);
      res.json(await loadCart(req.user!.id));
    })
  );

  app.delete(
    "/cart",
    authenticate(true),
    asyncHandler(async (req, res) => {
      await pool.query("DELETE FROM cart_items WHERE user_id = $1", [req.user!.id]);
      res.json(await loadCart(req.user!.id));
    })
  );

  app.delete(
    "/internal/cart/:userId",
    requireInternalToken(),
    asyncHandler(async (req, res) => {
      await pool.query("DELETE FROM cart_items WHERE user_id = $1", [req.params.userId]);
      res.status(204).send();
    })
  );

  app.use(errorHandler(logger));
  const port = intEnv("CART_SERVICE_PORT", 3004);
  app.listen(port, () => logger.info("service.started", { port }));
}

main().catch((error) => {
  logger.error("service.boot_failed", { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
