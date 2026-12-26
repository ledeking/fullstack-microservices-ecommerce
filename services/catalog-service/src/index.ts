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
  createRedis,
  errorHandler,
  healthHandler,
  intEnv,
  requestLogger,
  requireRole,
  validateBody,
  waitForDb,
  NotFoundError,
  RoutingKeys,
} from "@commerce/shared";
import { migrate } from "./migrate.js";
import { SEED_CATEGORIES, SEED_PRODUCTS } from "./seed.js";

const logger = createLogger("catalog-service");
const pool = createPool("catalog_db");
const redis = createRedis();
const CACHE_KEY = "catalog:products:active";

const productSchema = z.object({
  sku: z.string().min(2),
  name: z.string().min(2),
  description: z.string().min(4),
  priceCents: z.number().int().positive(),
  currency: z.string().default("USD"),
  categoryId: z.string().uuid(),
  imageUrl: z.string().url().optional(),
  active: z.boolean().optional(),
});

function mapProduct(row: Record<string, unknown>) {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    description: row.description,
    priceCents: row.price_cents,
    currency: row.currency,
    categoryId: row.category_id,
    categoryName: row.category_name,
    imageUrl: row.image_url,
    active: row.active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function seed() {
  for (const category of SEED_CATEGORIES) {
    await pool.query(
      `INSERT INTO categories (id, slug, name) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO NOTHING`,
      [category.id, category.slug, category.name]
    );
  }
  for (const product of SEED_PRODUCTS) {
    await pool.query(
      `INSERT INTO products (id, sku, name, description, price_cents, category_id, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [
        product.id,
        product.sku,
        product.name,
        product.description,
        product.priceCents,
        product.categoryId,
        product.imageUrl,
      ]
    );
  }
}

async function invalidateCache() {
  await redis.del(CACHE_KEY);
}

async function main() {
  await waitForDb(pool);
  await migrate(pool);
  await seed();
  const broker = await connectBroker(logger);

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(correlationMiddleware);
  app.use(requestLogger(logger));
  app.get("/health", healthHandler("catalog-service"));

  app.get(
    "/categories",
    asyncHandler(async (_req, res) => {
      const result = await pool.query("SELECT id, slug, name FROM categories ORDER BY name");
      res.json({ data: result.rows });
    })
  );

  app.get(
    "/products",
    authenticate(false),
    asyncHandler(async (req, res) => {
      const q = String(req.query.q ?? "").trim();
      const category = String(req.query.category ?? "").trim();
      const includeInactive = req.query.includeInactive === "true" && req.user?.role === "admin";

      if (!q && !category && !includeInactive) {
        const cached = await redis.get(CACHE_KEY);
        if (cached) {
          res.json(JSON.parse(cached));
          return;
        }
      }

      const clauses: string[] = [];
      const params: unknown[] = [];
      if (!includeInactive) clauses.push("p.active = TRUE");
      if (q) {
        params.push(`%${q}%`);
        clauses.push(`(p.name ILIKE $${params.length} OR p.description ILIKE $${params.length})`);
      }
      if (category) {
        params.push(category);
        clauses.push(`c.slug = $${params.length}`);
      }

      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const result = await pool.query(
        `SELECT p.*, c.name AS category_name
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         ${where}
         ORDER BY p.created_at DESC`,
        params
      );
      const payload = { data: result.rows.map(mapProduct) };
      if (!q && !category && !includeInactive) {
        await redis.set(CACHE_KEY, JSON.stringify(payload), "EX", 60);
      }
      res.json(payload);
    })
  );

  app.get(
    "/products/:id",
    asyncHandler(async (req, res) => {
      const result = await pool.query(
        `SELECT p.*, c.name AS category_name
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.id = $1`,
        [req.params.id]
      );
      if (!result.rowCount) throw new NotFoundError("Product not found");
      res.json(mapProduct(result.rows[0]));
    })
  );

  app.post(
    "/products",
    authenticate(true),
    requireRole("admin"),
    validateBody(productSchema),
    asyncHandler(async (req, res) => {
      const id = uuid();
      const body = req.body;
      await pool.query(
        `INSERT INTO products (id, sku, name, description, price_cents, currency, category_id, image_url, active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          id,
          body.sku,
          body.name,
          body.description,
          body.priceCents,
          body.currency ?? "USD",
          body.categoryId,
          body.imageUrl ?? null,
          body.active ?? true,
        ]
      );
      await invalidateCache();
      await broker.publish(
        RoutingKeys.PRODUCT_CREATED,
        { productId: id, sku: body.sku, name: body.name, priceCents: body.priceCents, active: body.active ?? true },
        req.correlationId
      );
      const created = await pool.query("SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = $1", [id]);
      res.status(201).json(mapProduct(created.rows[0]));
    })
  );

  app.put(
    "/products/:id",
    authenticate(true),
    requireRole("admin"),
    validateBody(productSchema),
    asyncHandler(async (req, res) => {
      const body = req.body;
      const result = await pool.query(
        `UPDATE products
         SET sku=$2, name=$3, description=$4, price_cents=$5, currency=$6, category_id=$7, image_url=$8, active=$9, updated_at=NOW()
         WHERE id=$1
         RETURNING *`,
        [
          req.params.id,
          body.sku,
          body.name,
          body.description,
          body.priceCents,
          body.currency ?? "USD",
          body.categoryId,
          body.imageUrl ?? null,
          body.active ?? true,
        ]
      );
      if (!result.rowCount) throw new NotFoundError("Product not found");
      await invalidateCache();
      await broker.publish(
        RoutingKeys.PRODUCT_UPDATED,
        { productId: req.params.id, sku: body.sku, name: body.name, priceCents: body.priceCents, active: body.active ?? true },
        req.correlationId
      );
      res.json(mapProduct(result.rows[0]));
    })
  );

  app.delete(
    "/products/:id",
    authenticate(true),
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const result = await pool.query(
        "UPDATE products SET active = FALSE, updated_at = NOW() WHERE id = $1 RETURNING *",
        [req.params.id]
      );
      if (!result.rowCount) throw new NotFoundError("Product not found");
      await invalidateCache();
      const row = result.rows[0];
      await broker.publish(
        RoutingKeys.PRODUCT_DELETED,
        { productId: row.id, sku: row.sku, name: row.name, priceCents: row.price_cents, active: false },
        req.correlationId
      );
      res.status(204).send();
    })
  );

  app.use(errorHandler(logger));
  const port = intEnv("CATALOG_SERVICE_PORT", 3002);
  app.listen(port, () => logger.info("service.started", { port }));
}

main().catch((error) => {
  logger.error("service.boot_failed", { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
